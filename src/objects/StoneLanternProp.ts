import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Group,
  InstancedMesh, Matrix4, OctahedronGeometry, ShaderMaterial,
} from 'three';
import { createWatercolorMaterial } from './lib/angular-rock.js';
import { applyUnifiedStoneRefinement } from './IslandRockMaterial';
import { patchWatercolorForInstancing } from './ObjectLibrary';

interface ColoredPart {
  readonly geo: BufferGeometry;
  readonly color: string;
}

/** 依 00GameDevs `assembleObject` 概念將多零件合併為單一帶頂點色之非索引幾何體 */
export function mergeColoredParts(parts: readonly ColoredPart[]): { geometry: BufferGeometry; triangles: number } {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const c = new Color();
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    c.set(part.color);
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      norm.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c.r, c.g, c.b);
    }
    if (g !== part.geo) g.dispose();
    part.geo.dispose();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geometry.computeBoundingSphere();
  return { geometry, triangles: pos.length / 9 };
}

function buildLanternParts(): { stoneGeo: BufferGeometry; flameGeo: BufferGeometry; triangles: number } {
  const mkCyl = (rt: number, rb: number, h: number, seg: number, y: number, col: string): ColoredPart => {
    const g = new CylinderGeometry(rt, rb, h, seg);
    g.translate(0, y, 0);
    return { geo: g, color: col };
  };
  const parts: ColoredPart[] = [
    mkCyl(0.36, 0.42, 0.16, 8, 0.08, '#7e738c'),
    mkCyl(0.24, 0.30, 0.14, 8, 0.23, '#9a8fa6'),
    mkCyl(0.14, 0.18, 0.86, 8, 0.72, '#ada2b5'),
    mkCyl(0.28, 0.16, 0.14, 8, 1.21, '#8c8098'),
    mkCyl(0.30, 0.28, 0.08, 4, 1.32, '#b9aec0'),
    mkCyl(0.06, 0.38, 0.26, 4, 1.88, '#8d7f98'),
    mkCyl(0.02, 0.07, 0.14, 6, 2.06, '#c7b8a8'),
  ];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const post = new BoxGeometry(0.055, 0.40, 0.055);
    post.translate(Math.cos(a) * 0.19, 1.56, Math.sin(a) * 0.19);
    parts.push({ geo: post, color: '#584e63' });
  }
  const merged = mergeColoredParts(parts);
  const flame = new OctahedronGeometry(0.11, 1);
  flame.scale(0.85, 1.35, 0.85);
  flame.translate(0, 1.55, 0);
  const flameTri = flame.index ? flame.index.count / 3 : flame.getAttribute('position').count / 3;
  return { stoneGeo: merged.geometry, flameGeo: flame, triangles: merged.triangles + flameTri };
}

/** 夕陽古堡風格石燈（2 draw calls：水彩石體＋閃爍暖焰核心） */
export class InstancedStoneLanterns {
  readonly group = new Group();
  readonly trianglesPerInstance: number;
  private readonly stoneGeo: BufferGeometry;
  private readonly flameGeo: BufferGeometry;
  private readonly stoneMat = createWatercolorMaterial({ color: '#ffffff', vertexColors: true, wash: 0.55, pigment: 0.62 });
  private readonly flameMat: ShaderMaterial;
  private readonly matrices: Matrix4[] = [];
  private stoneMesh: InstancedMesh | null = null;
  private flameMesh: InstancedMesh | null = null;
  private visibleFraction = 1;
  private time = 0;

  constructor() {
    this.group.name = 'stoneLanterns';
    patchWatercolorForInstancing(this.stoneMat);
    // T10a2：石燈石體套用統一暖紫灰石材精修、青苔、fwidth 稜線與暗面暖紫灰反彈光
    applyUnifiedStoneRefinement(this.stoneMat, {
      cacheKey: 't10a2-stone-lantern',
      colorMix: 0.40,
      mossStrength: 0.65,
      grassStrength: 0.30,
      edgeWear: 0.32,
      bounceStrength: 0.34,
      rimStrength: 0.24,
    });
    const built = buildLanternParts();
    this.stoneGeo = built.stoneGeo;
    this.flameGeo = built.flameGeo;
    this.trianglesPerInstance = built.triangles;
    this.flameMat = new ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      toneMapped: false,
      vertexShader: `uniform float uTime; varying float vY; varying float vSeed;
      void main(){
        vY = clamp((position.y - 1.40) / 0.32, 0.0, 1.0);
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
        m = modelMatrix * instanceMatrix;
        #endif
        vSeed = fract(sin(dot(m[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        vec3 p = position;
        float sway = sin(uTime * 5.2 + vSeed * 25.0) * 0.015 * vY;
        p.x += sway; p.z += cos(uTime * 4.3 + vSeed * 19.0) * 0.012 * vY;
        gl_Position = projectionMatrix * viewMatrix * m * vec4(p, 1.0);
      }`,
      fragmentShader: `uniform float uTime; varying float vY; varying float vSeed;
      void main(){
        float pulse = 0.86 + 0.14 * sin(uTime * 7.5 + vSeed * 40.0);
        vec3 col = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.94, 0.68), smoothstep(0.1, 0.85, 1.0 - abs(vY - 0.35)));
        gl_FragColor = vec4(col * (1.25 * pulse), 1.0);
      }`,
    });
  }

  add(matrix: Matrix4): void { this.matrices.push(matrix.clone()); }

  build(): void {
    const n = this.matrices.length;
    const stone = new InstancedMesh(this.stoneGeo, this.stoneMat, Math.max(1, n));
    const flame = new InstancedMesh(this.flameGeo, this.flameMat, Math.max(1, n));
    stone.castShadow = false; stone.receiveShadow = true;
    flame.castShadow = false; flame.receiveShadow = false;
    for (let i = 0; i < n; i++) {
      stone.setMatrixAt(i, this.matrices[i]!);
      flame.setMatrixAt(i, this.matrices[i]!);
    }
    stone.count = n; flame.count = n;
    stone.instanceMatrix.needsUpdate = true; flame.instanceMatrix.needsUpdate = true;
    stone.computeBoundingSphere(); flame.computeBoundingSphere();
    this.stoneMesh = stone; this.flameMesh = flame;
    this.group.add(stone, flame);
    this.applyVisibleFraction(this.visibleFraction);
  }

  applyVisibleFraction(fraction: number): void {
    this.visibleFraction = Math.max(0, Math.min(1, fraction));
    const c = Math.ceil(this.matrices.length * this.visibleFraction);
    if (this.stoneMesh) this.stoneMesh.count = c;
    if (this.flameMesh) this.flameMesh.count = c;
  }

  get drawCalls(): number { return this.matrices.length > 0 && this.stoneMesh ? 2 : 0; }
  get visibleTriangles(): number { return this.trianglesPerInstance * Math.ceil(this.matrices.length * this.visibleFraction); }

  update(dt: number): void {
    this.time += Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    const u = this.flameMat.uniforms['uTime'];
    if (u) u.value = this.time;
  }

  dispose(): void {
    this.stoneGeo.dispose(); this.flameGeo.dispose();
    this.stoneMat.dispose(); this.flameMat.dispose();
    this.stoneMesh?.dispose(); this.flameMesh?.dispose();
    this.group.clear();
  }
}
