import * as THREE from 'three';
import {
  BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, Matrix4, type ShaderMaterial, Vector3,
} from 'three';
import { createVegetationMaterial } from './lib/round-tree.js';
import { patchVegetationForInstancing } from './ObjectLibrary';

function bushHash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * 依 00GameDevs `assembleVegetation` 技法建立風吹灌木（1 draw call）：
 * 彎曲木枝＋分層三葉缺口筆觸葉片＋少量飄落葉，全數於 vertex shader 隨風擺動。
 */
function buildWindBushGeometry(): { geometry: BufferGeometry; triangles: number } {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const brush: number[] = [];
  const roots: number[] = [];
  const leafM: number[] = [];

  const pushV = (
    p: readonly [number, number, number], n: readonly [number, number, number], u: readonly [number, number],
    kind: number, seed: number, shade: number, w: number, leaf: readonly [number, number, number, number] = [0, 0, 0, 0],
  ): void => {
    pos.push(p[0], p[1], p[2]);
    norm.push(n[0], n[1], n[2]);
    uv.push(u[0], u[1]);
    brush.push(kind, seed, shade, w);
    roots.push(0, 0);
    leafM.push(leaf[0], leaf[1], leaf[2], leaf[3]);
  };

  // 1) 5 根向外展開的木質枝幹（每根 4 邊 × 3 段）
  const sides = 4;
  for (let b = 0; b < 5; b++) {
    const a = b * 1.256 + 0.3;
    const reach = 0.34 + bushHash(b + 7) * 0.22;
    const h = 0.56 + bushHash(b + 19) * 0.24;
    const rings: [number, number, number][][] = [];
    for (let s = 0; s <= 3; s++) {
      const t = s / 3;
      const cx = Math.cos(a) * reach * t;
      const cy = h * t;
      const cz = Math.sin(a) * reach * t;
      const r = 0.042 * (1 - t * 0.72);
      const ring: [number, number, number][] = [];
      for (let j = 0; j < sides; j++) {
        const phi = (j / sides) * Math.PI * 2;
        ring.push([cx + Math.cos(phi) * r, cy, cz + Math.sin(phi) * r]);
      }
      rings.push(ring);
    }
    for (let s = 0; s < 3; s++) {
      const w0 = (s / 3) * (s / 3) * 0.45;
      const w1 = ((s + 1) / 3) * ((s + 1) / 3) * 0.45;
      for (let j = 0; j < sides; j++) {
        const m = (j + 1) % sides;
        const p00 = rings[s]![j]!, p01 = rings[s]![m]!, p10 = rings[s + 1]![j]!, p11 = rings[s + 1]![m]!;
        const n0: [number, number, number] = [Math.cos((j / sides) * Math.PI * 2), 0.2, Math.sin((j / sides) * Math.PI * 2)];
        pushV(p00, n0, [j / sides, s / 3], 0, 0, 0.45, w0);
        pushV(p10, n0, [j / sides, (s + 1) / 3], 0, 0, 0.45, w1);
        pushV(p01, n0, [(j + 1) / sides, s / 3], 0, 0, 0.45, w0);
        pushV(p01, n0, [(j + 1) / sides, s / 3], 0, 0, 0.45, w0);
        pushV(p10, n0, [j / sides, (s + 1) / 3], 0, 0, 0.45, w1);
        pushV(p11, n0, [(j + 1) / sides, (s + 1) / 3], 0, 0, 0.45, w1);
      }
    }
  }

  // 2) 135 片分層手繪缺口葉片（kind = 7，低矮飽滿灌木輪廓）
  const corners: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [-1, 1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < 135; i++) {
    const a = i * 2.39996;
    const z = bushHash(i + 301) * 1.65 - 0.55;
    const rr = Math.pow(bushHash(i + 701), 0.42);
    const ring = Math.sqrt(Math.max(0.05, 1 - Math.min(0.95, z * z * 0.72)));
    const cx = Math.cos(a) * ring * rr * 0.92;
    const cy = Math.max(0.14, 0.44 + z * rr * 0.46);
    const cz = Math.sin(a) * ring * rr * 0.86;
    const seed = bushHash(i + 113);
    const sz = 0.16 + bushHash(i + 503) * 0.09;
    const tilt = 0.35 + bushHash(i + 211) * 2.1;
    const az = a + seed * 1.4;
    const ux = Math.cos(az), uz = Math.sin(az);
    const vx = -Math.sin(az) * Math.sin(tilt), vy = Math.cos(tilt), vz = Math.cos(az) * Math.sin(tilt);
    const shade = Math.min(1, 0.22 + bushHash(i + 41) * 0.46 + (cy - 0.18) * 0.42);
    const weight = Math.pow(Math.min(1, cy / 0.95), 1.6) * 0.65;
    const nl = Math.hypot(cx * 0.6, 0.8 + cy * 0.4, cz * 0.6) || 1;
    const n: [number, number, number] = [(cx * 0.6) / nl, (0.8 + cy * 0.4) / nl, (cz * 0.6) / nl];
    for (const [qx, qy] of corners) {
      pushV(
        [cx + ux * qx * sz + vx * qy * sz, cy + vy * qy * sz, cz + uz * qx * sz + vz * qy * sz],
        n, [(qx + 1) * 0.5, (qy + 1) * 0.5], 7, seed, shade, weight,
      );
    }
  }

  // 3) 10 片隨風飄落的細葉（kind = 9）
  for (let i = 0; i < 10; i++) {
    const a = i * 2.39996;
    const r = 0.25 + bushHash(i + 911) * 0.45;
    const cx = Math.cos(a) * r, cy = 0.55 + bushHash(i + 971) * 0.35, cz = Math.sin(a) * r;
    const seed = bushHash(i + 883);
    const sx = 0.045 + seed * 0.02, sy = 0.07 + seed * 0.025;
    const phase = (i + bushHash(i + 1009) * 0.8) / 10;
    for (const [qx, qy] of corners) {
      pushV([cx + qx * sx, cy + qy * sy, cz], [0, 0, 1], [(qx + 1) * 0.5, (qy + 1) * 0.5], 9, seed, 0.6, 0, [cx, cy, cz, phase]);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('brushData', new BufferAttribute(new Float32Array(brush), 4));
  geometry.setAttribute('plantRoot', new BufferAttribute(new Float32Array(roots), 2));
  geometry.setAttribute('leafMotion', new BufferAttribute(new Float32Array(leafM), 4));
  geometry.computeBoundingSphere();
  return { geometry, triangles: pos.length / 9 };
}

/** 實例化風吹灌木群（1 draw call，低畫質可縮減實例數） */
export class InstancedWindBushes {
  readonly group = new Group();
  readonly trianglesPerInstance: number;
  private readonly material: ShaderMaterial;
  private readonly geometry: BufferGeometry;
  private readonly matrices: Matrix4[] = [];
  private readonly colors: Color[] = [];
  private mesh: InstancedMesh | null = null;
  private visibleFraction = 1;
  private time = 0;

  constructor(palette: readonly [string, string, string]) {
    this.group.name = 'windBushes';
    const built = buildWindBushGeometry();
    this.geometry = built.geometry;
    this.trianglesPerInstance = built.triangles;
    this.material = createVegetationMaterial(THREE, palette);
    patchVegetationForInstancing(this.material);
  }

  add(matrix: Matrix4, tint?: Color): void {
    this.matrices.push(matrix.clone());
    this.colors.push(tint ? tint.clone() : new Color(1, 1, 1));
  }

  build(): void {
    const n = this.matrices.length;
    const mesh = new InstancedMesh(this.geometry, this.material, Math.max(1, n));
    mesh.name = 'windBushes-0';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    const order: number[] = [];
    for (let i = 0; i < n; i += 2) order.push(i);
    for (let i = 1; i < n; i += 2) order.push(i);
    order.forEach((src, dst) => {
      mesh.setMatrixAt(dst, this.matrices[src]!);
      mesh.setColorAt(dst, this.colors[src]!);
    });
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    this.mesh = mesh;
    this.group.add(mesh);
    this.applyVisibleFraction(this.visibleFraction);
  }

  applyVisibleFraction(fraction: number): void {
    this.visibleFraction = Math.max(0, Math.min(1, fraction));
    if (this.mesh) this.mesh.count = Math.ceil(this.matrices.length * this.visibleFraction);
  }

  get drawCalls(): number {
    return this.mesh && this.matrices.length > 0 ? 1 : 0;
  }

  get visibleTriangles(): number {
    return this.trianglesPerInstance * Math.ceil(this.matrices.length * this.visibleFraction);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    const sunU = this.material.uniforms['uSunDir'];
    if (sunU && sunU.value instanceof Vector3) sunU.value.copy(sunDir).normalize();
    const fogColU = this.material.uniforms['uFogColor'];
    if (fogColU && fogColU.value instanceof Color) fogColU.value.set(fogColor);
    const fogDenU = this.material.uniforms['uFogDensity'];
    if (fogDenU) fogDenU.value = fogDensity;
  }

  update(dt: number): void {
    this.time += Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    const u = this.material.uniforms['uTime'];
    if (u) u.value = this.time;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh?.dispose();
    this.mesh = null;
    this.group.clear();
  }
}
