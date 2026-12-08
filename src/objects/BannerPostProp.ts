import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group,
  InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import { createWatercolorMaterial } from './lib/angular-rock.js';
import { patchWatercolorForInstancing } from './ObjectLibrary';
import { mergeColoredParts } from './StoneLanternProp';

function buildBannerGeometries(): { postGeo: BufferGeometry; clothGeo: BufferGeometry; triangles: number } {
  const base = new CylinderGeometry(0.24, 0.30, 0.24, 6);
  base.translate(0, 0.12, 0);
  const pole = new CylinderGeometry(0.048, 0.068, 3.35, 7);
  pole.translate(0, 1.72, 0);
  const spear = new CylinderGeometry(0.005, 0.072, 0.34, 4);
  spear.translate(0, 3.55, 0);
  const bar = new CylinderGeometry(0.032, 0.032, 0.96, 6);
  bar.rotateZ(Math.PI * 0.5);
  bar.translate(0, 3.06, 0.14);
  const bracket = new BoxGeometry(0.09, 0.09, 0.18);
  bracket.translate(0, 3.06, 0.07);
  const capL = new CylinderGeometry(0.048, 0.048, 0.08, 6);
  capL.rotateZ(Math.PI * 0.5);
  capL.translate(-0.50, 3.06, 0.14);
  const capR = new CylinderGeometry(0.048, 0.048, 0.08, 6);
  capR.rotateZ(Math.PI * 0.5);
  capR.translate(0.50, 3.06, 0.14);

  const merged = mergeColoredParts([
    { geo: base, color: '#7d738b' },
    { geo: pole, color: '#4d3a33' },
    { geo: spear, color: '#c8a258' },
    { geo: bar, color: '#5c463c' },
    { geo: bracket, color: '#453b4a' },
    { geo: capL, color: '#d4ab5a' },
    { geo: capR, color: '#d4ab5a' },
  ]);

  // 垂掛旗布（細分 4×10 便於 vertex shader 呈現自然風浪）
  const cloth = new PlaneGeometry(0.76, 1.85, 4, 10);
  cloth.translate(0, 2.10, 0.16);
  const clothTri = cloth.index ? cloth.index.count / 3 : cloth.getAttribute('position').count / 3;
  return { postGeo: merged.geometry, clothGeo: cloth, triangles: merged.triangles + clothTri };
}

/** 呼應主視覺的紅底金徽風飄旗柱（2 draw calls：木石旗桿＋飄動紋章布旗） */
export class InstancedBannerPosts {
  readonly group = new Group();
  readonly trianglesPerInstance: number;
  private readonly postGeo: BufferGeometry;
  private readonly clothGeo: BufferGeometry;
  private readonly postMat = createWatercolorMaterial({ color: '#ffffff', vertexColors: true, wash: 0.45, pigment: 0.6 });
  private readonly clothMat: ShaderMaterial;
  private readonly matrices: Matrix4[] = [];
  private postMesh: InstancedMesh | null = null;
  private clothMesh: InstancedMesh | null = null;
  private visibleFraction = 1;
  private time = 0;

  constructor() {
    this.group.name = 'bannerPosts';
    patchWatercolorForInstancing(this.postMat);
    const built = buildBannerGeometries();
    this.postGeo = built.postGeo;
    this.clothGeo = built.clothGeo;
    this.trianglesPerInstance = built.triangles;
    this.clothMat = new ShaderMaterial({
      side: DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new Vector3(-0.5, 0.65, -0.55).normalize() },
        uFogColor: { value: new Color('#e8a87c') },
        uFogDensity: { value: 0.0022 },
      },
      vertexShader: `uniform float uTime; varying vec2 vUv; varying vec3 vNorm; varying float vDepth;
      void main(){
        vUv = uv;
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
        m = modelMatrix * instanceMatrix;
        #endif
        float drop = 1.0 - uv.y;
        float ph = dot(m[3].xz, vec2(0.41, 0.33));
        float wave = sin(uTime * 3.1 + ph - drop * 4.4 + (uv.x - 0.5) * 2.2) * 0.11 * drop * drop;
        float flutter = sin(uTime * 6.4 + ph * 1.7 - drop * 7.5) * 0.03 * drop;
        vec3 p = position;
        p.z += wave + flutter;
        p.x += cos(uTime * 2.3 + ph - drop * 3.0) * 0.04 * drop * drop;
        vec3 n = normalize(vec3(0.0, -0.15 * drop, 1.0));
        vNorm = normalize(mat3(m) * n);
        vec4 mv = viewMatrix * m * vec4(p, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
      fragmentShader: `uniform vec3 uSunDir, uFogColor; uniform float uFogDensity;
      varying vec2 vUv; varying vec3 vNorm; varying float vDepth;
      void main(){
        float x = abs(vUv.x - 0.5) * 2.0;
        // 燕尾剪裁下擺
        float swallow = 0.16 * (1.0 - x);
        if (vUv.y < swallow) discard;
        // 深紅主布＋金邊框＋金色王室十字紋章（呼應 keyart 紅旗）
        vec3 crimson = mix(vec3(0.46, 0.08, 0.10), vec3(0.74, 0.14, 0.14), vUv.y);
        vec3 gold = vec3(0.92, 0.72, 0.28);
        float border = step(0.84, x) + step(0.93, vUv.y) + step(vUv.y, swallow + 0.045);
        float crossV = (1.0 - step(0.11, x)) * step(0.32, vUv.y) * step(vUv.y, 0.78);
        float crossH = (1.0 - step(0.42, x)) * step(0.56, vUv.y) * step(vUv.y, 0.65);
        float goldMask = clamp(border + crossV + crossH, 0.0, 1.0);
        vec3 base = mix(crimson, gold, goldMask);
        float weave = 0.94 + 0.06 * sin(vUv.x * 70.0) * sin(vUv.y * 110.0);
        float ndl = 0.55 + 0.45 * abs(dot(normalize(vNorm), normalize(uSunDir)));
        vec3 col = base * weave * ndl;
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        gl_FragColor = vec4(mix(col, uFogColor, clamp(fog, 0.0, 0.85)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    });
  }

  add(matrix: Matrix4): void { this.matrices.push(matrix.clone()); }

  build(): void {
    const n = this.matrices.length;
    const post = new InstancedMesh(this.postGeo, this.postMat, Math.max(1, n));
    const cloth = new InstancedMesh(this.clothGeo, this.clothMat, Math.max(1, n));
    post.castShadow = false; post.receiveShadow = true;
    cloth.castShadow = false; cloth.receiveShadow = true;
    for (let i = 0; i < n; i++) {
      post.setMatrixAt(i, this.matrices[i]!);
      cloth.setMatrixAt(i, this.matrices[i]!);
    }
    post.count = n; cloth.count = n;
    post.instanceMatrix.needsUpdate = true; cloth.instanceMatrix.needsUpdate = true;
    post.computeBoundingSphere(); cloth.computeBoundingSphere();
    this.postMesh = post; this.clothMesh = cloth;
    this.group.add(post, cloth);
    this.applyVisibleFraction(this.visibleFraction);
  }

  applyVisibleFraction(fraction: number): void {
    this.visibleFraction = Math.max(0, Math.min(1, fraction));
    const c = Math.ceil(this.matrices.length * this.visibleFraction);
    if (this.postMesh) this.postMesh.count = c;
    if (this.clothMesh) this.clothMesh.count = c;
  }

  get drawCalls(): number { return this.matrices.length > 0 && this.postMesh ? 2 : 0; }
  get visibleTriangles(): number { return this.trianglesPerInstance * Math.ceil(this.matrices.length * this.visibleFraction); }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    const sunU = this.clothMat.uniforms['uSunDir'];
    if (sunU && sunU.value instanceof Vector3) sunU.value.copy(sunDir).normalize();
    const fogColU = this.clothMat.uniforms['uFogColor'];
    if (fogColU && fogColU.value instanceof Color) fogColU.value.set(fogColor);
    const fogDenU = this.clothMat.uniforms['uFogDensity'];
    if (fogDenU) fogDenU.value = fogDensity;
  }

  update(dt: number): void {
    this.time += Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    const u = this.clothMat.uniforms['uTime'];
    if (u) u.value = this.time;
  }

  dispose(): void {
    this.postGeo.dispose(); this.clothGeo.dispose();
    this.postMat.dispose(); this.clothMat.dispose();
    this.postMesh?.dispose(); this.clothMesh?.dispose();
    this.group.clear();
  }
}
