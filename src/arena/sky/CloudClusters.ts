import {
  BufferGeometry, Color, DoubleSide, Euler, InstancedBufferAttribute, InstancedMesh, Matrix4,
  Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { CloudTuning } from '../tuning';
import { buildCumulusLobes, type TieredLobeSet } from './CloudClusterData';
import { createSmoothCloudGeometry } from './CloudGeometry';
import { applyCloudQualityDefines, TOON_CLOUD_FRAG, TOON_CLOUD_VERT } from './CloudShaders';
import { installSkyShaderCheckHook } from './ShaderCheck';

/** 積雲瓣體細分等級：中／高畫質 detail 3（162 頂點），低畫質 detail 2（92 頂點） */
const CLUSTER_DETAIL_FULL = 3;
const CLUSTER_DETAIL_LOW = 2;

/**
 * 3D 實體積雲叢集系統（1 draw call，完全不透明 depthWrite = true，零半透明排序與閃爍）：
 * - 承襲 meteor-strike.js toonCloud 寫法：InstancedMesh 焊接細分球＋法向脊狀雜訊位移＋
 *   不透明雜訊侵蝕 discard＋夕陽三階 fwidth 柔邊色帶與暖金逆光邊。
 * - 全部實例矩陣與種子於初始化一次寫死，畫質切換只調整 mesh.count，零每幀 CPU 重算。
 */
export class CloudClusters {
  readonly mesh: InstancedMesh;
  readonly material: ShaderMaterial;
  /** 中／高畫質細分幾何 */
  private readonly geometry: BufferGeometry;
  /** 低畫質低細分幾何（與上者共用同一組實例屬性陣列） */
  private readonly geometryLow: BufferGeometry;
  private readonly lobeSet: TieredLobeSet;
  private quality: QualityLevel = 'medium';

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.lobeSet = buildCumulusLobes(sunDir);
    const maxCount = this.lobeSet.lobes.length;
    this.geometry = createSmoothCloudGeometry(1, CLUSTER_DETAIL_FULL, 314, 0.20);
    this.geometryLow = createSmoothCloudGeometry(1, CLUSTER_DETAIL_LOW, 314, 0.20);

    const paramsData = new Float32Array(maxCount * 4);
    const metaData = new Float32Array(maxCount * 4);
    const formData = new Float32Array(maxCount * 4);
    // 兩組幾何共用同一實例屬性物件，切換畫質只換 mesh.geometry，零重複上傳
    const paramsAttr = new InstancedBufferAttribute(paramsData, 4);
    const metaAttr = new InstancedBufferAttribute(metaData, 4);
    const formAttr = new InstancedBufferAttribute(formData, 4);
    for (const g of [this.geometry, this.geometryLow]) {
      g.setAttribute('aCloudParams', paramsAttr);
      g.setAttribute('aCloudMeta', metaAttr);
      g.setAttribute('aCloudForm', formAttr);
    }

    this.material = new ShaderMaterial({
      name: 'ToonSolidCumulusClouds',
      transparent: false,
      depthWrite: true,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.65, Math.max(0.05, tuning.speed)) },
        uSunDir: { value: sunDir.clone().normalize() },
        uColorHigh: { value: new Color(tuning.colorHigh) },
        uColorLow: { value: new Color(tuning.colorLow) },
        uColorInk: { value: new Color('#241c52') },
        uColorSunRim: { value: new Color('#ffdf98') },
        uFogColor: { value: new Color('#b892d4') },
        uGlobalOpacity: { value: tuning.opacity },
      },
      vertexShader: TOON_CLOUD_VERT,
      fragmentShader: TOON_CLOUD_FRAG,
    });

    this.mesh = new InstancedMesh(this.geometry, this.material, maxCount);
    this.mesh.name = 'solidCumulusClouds';
    this.mesh.frustumCulled = false;
    // ?debug 下首次繪製後自動檢查全場著色器編譯錯誤
    installSkyShaderCheckHook(this.mesh);

    const mat4 = new Matrix4();
    const pos = new Vector3();
    const euler = new Euler();
    const quat = new Quaternion();
    const sc = new Vector3();

    for (let i = 0; i < maxCount; i++) {
      const l = this.lobeSet.lobes[i]!;
      pos.set(l.x, l.y, l.z);
      euler.set(l.rx, l.ry, l.rz);
      quat.setFromEuler(euler);
      sc.set(l.sx, l.sy, l.sz);
      mat4.compose(pos, quat, sc);
      this.mesh.setMatrixAt(i, mat4);

      const o4 = i * 4;
      paramsData[o4] = l.warmth;
      paramsData[o4 + 1] = l.erosion;
      paramsData[o4 + 2] = l.seed;
      paramsData[o4 + 3] = l.driftAmp;

      metaData[o4] = l.phase;
      metaData[o4 + 1] = l.dispAmp;
      metaData[o4 + 2] = l.tier;
      metaData[o4 + 3] = l.maxFadeDist;

      formData[o4] = l.clusterOcc;
      formData[o4 + 1] = l.heightNorm;
      formData[o4 + 2] = l.flatBottom;
      formData[o4 + 3] = l.radialPos;
    }
    this.mesh.instanceMatrix.needsUpdate = true;

    this.applyQuality('medium');
    this.applyTuning(tuning);
  }

  /**
   * 依畫質調整可見實例數、細分幾何與著色器路徑：
   * 低畫質改用低細分瓣體＋CLOUD_LOW_QUALITY（單八度雜訊），中／高畫質維持完整路徑。
   */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    const low = level === 'low';
    this.mesh.geometry = low ? this.geometryLow : this.geometry;
    applyCloudQualityDefines(this.material, low);
    this.mesh.count = this.lobeSet.counts[level];
  }

  get activeLobeCount(): number {
    return this.mesh.count;
  }

  get currentQuality(): QualityLevel {
    return this.quality;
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

  update(dt: number): void {
    const uTime = this.material.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;
  }

  dispose(): void {
    this.mesh.dispose();
    this.geometry.dispose();
    this.geometryLow.dispose();
    this.material.dispose();
  }
}
