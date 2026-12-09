import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Mesh, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { CloudTuning } from '../tuning';
import { computeSetpieceSectorClearance } from './CloudClusterData';
import { CLOUD_MIST_FRAG, CLOUD_MIST_VERT } from './CloudSoftShaders';

/** 建立合併多層近島薄霧環幾何（單一 draw call，貼合主島懸崖外緣並於瀑布／石橋扇區下壓） */
function createIslandMistGeometry(): BufferGeometry {
  const rings: readonly { rIn: number; rOut: number; y: number; dip: number; segs: number }[] = [
    { rIn: 31, rOut: 64, y: -4.6, dip: 4.0, segs: 48 },
    { rIn: 28, rOut: 78, y: -8.8, dip: 1.6, segs: 48 },
    { rIn: 36, rOut: 96, y: -12.8, dip: 0.0, segs: 48 },
  ];

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  for (const ring of rings) {
    const n = ring.segs;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // 貼合主島不規則懸崖半徑微調內緣，避免生硬正圓切線
      const cliffPerturb = Math.cos(a * 4) * 2.1 + Math.sin(a * 3 + 0.5) * 1.4;
      const ri = ring.rIn + cliffPerturb;
      const ro = ring.rOut + cliffPerturb * 0.6;
      // 瀑布與石橋扇區內將薄霧壓低至崖唇以下 ≥ 8 m，其他方位保留原本霧層高度
      const clear = computeSetpieceSectorClearance(a > Math.PI ? a - Math.PI * 2 : a);
      const yEff = ring.y - ring.dip * clear;
      positions.push(ca * ri, yEff, sa * ri);
      uvs.push(u, 0);
      positions.push(ca * ro, yEff - 1.2, sa * ro);
      uvs.push(u, 1);
    }
    for (let i = 0; i < n; i++) {
      const v0 = vertOffset + i * 2;
      const v1 = v0 + 1;
      const v2 = v0 + 2;
      const v3 = v0 + 3;
      indices.push(v0, v2, v1, v1, v2, v3);
    }
    vertOffset += (n + 1) * 2;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * 近島薄霧系統（1 draw call，低畫質關閉）：
 * 參考 ground-fog.js 的輕柔水平漂流薄霧，柔化主島懸崖、拱橋與下方雲海之間的交界過渡。
 */
export class CloudIslandMist {
  readonly group = new Group();
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  private readonly geo: BufferGeometry;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'cloudIslandMist';
    this.geo = createIslandMistGeometry();
    this.material = new ShaderMaterial({
      name: 'CloudIslandMist',
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.65, Math.max(0.05, tuning.speed)) },
        uSunDir: { value: sunDir.clone().normalize() },
        uColorHigh: { value: new Color(tuning.colorHigh) },
        uColorLow: { value: new Color(tuning.colorLow) },
        uColorSunRim: { value: new Color('#ffd2a6') },
        uFogColor: { value: new Color('#c9a4dc') },
        uGlobalOpacity: { value: tuning.opacity },
        uUltWeight: { value: 0 },
        uUltTime: { value: 0 },
      },
      vertexShader: CLOUD_MIST_VERT,
      fragmentShader: CLOUD_MIST_FRAG,
    });

    this.mesh = new Mesh(this.geo, this.material);
    this.mesh.name = 'cloudIslandMistRings';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = true;
    this.group.add(this.mesh);
    this.applyQuality('medium');
  }

  /** 低畫質關閉近島薄霧，中／高畫質啟用 */
  applyQuality(level: QualityLevel): void {
    this.mesh.visible = level !== 'low';
  }

  applyTuning(tuning: CloudTuning): void {
    const u = this.material.uniforms;
    if (u['uSpeed']) u['uSpeed'].value = Math.min(0.65, Math.max(0.05, tuning.speed));
    (u['uColorHigh']?.value as Color | undefined)?.set(tuning.colorHigh);
    (u['uColorLow']?.value as Color | undefined)?.set(tuning.colorLow);
    if (u['uGlobalOpacity']) u['uGlobalOpacity'].value = tuning.opacity;
  }

  setSunDirection(dir: Vector3): void {
    (this.material.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
  }

  setFogColor(hex: string): void {
    (this.material.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
  }

  /** 設定大招天地變色權重與真實時間（不重編譯材質） */
  setUltShift(weight: number, time: number): void {
    if (this.material.uniforms['uUltWeight']) this.material.uniforms['uUltWeight'].value = weight;
    if (this.material.uniforms['uUltTime']) this.material.uniforms['uUltTime'].value = time;
  }

  update(dt: number): void {
    const uTime = this.material.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;
  }

  dispose(): void {
    this.geo.dispose();
    this.material.dispose();
  }
}
