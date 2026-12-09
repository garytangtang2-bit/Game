import {
  BufferGeometry, Color, DoubleSide, Euler, FrontSide, Group, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { CloudTuning } from '../tuning';
import { buildCloudSeaBillows, type CloudLobeSpec } from './CloudClusterData';
import { createCloudBedGeometry, createSmoothCloudGeometry } from './CloudGeometry';
import {
  applyCloudQualityDefines, CLOUD_BED_FRAG, CLOUD_BED_VERT, TOON_CLOUD_FRAG, TOON_CLOUD_VERT,
} from './CloudShaders';
import { CLOUD_HALO_FRAG, CLOUD_HALO_VERT } from './CloudSoftShaders';

const DEFAULT_SEA_HEIGHT = -11;
/** 雲海波枕按距離分級細分：近景 detail 2（92 頂點），遠海與低畫質 detail 1（42 頂點） */
const BILLOW_DETAIL_FULL = 2;
const BILLOW_DETAIL_LOW = 1;
const NEAR_BILLOW_DIST = 185;
/** 雲海深底層極座標網格（徑向 × 環向段數）：中／高 28×48，低 16×32 */
const BED_SEGS_FULL: readonly [number, number] = [28, 48];
const BED_SEGS_LOW: readonly [number, number] = [16, 32];

interface BillowBand {
  readonly lobes: CloudLobeSpec[];
  readonly counts: Record<QualityLevel, number>;
}

function splitBillows(all: readonly CloudLobeSpec[]): { near: BillowBand; far: BillowBand } {
  const pack = (items: CloudLobeSpec[]): BillowBand => {
    const low = items.filter((l) => l.minQuality === 'low');
    const med = items.filter((l) => l.minQuality === 'medium');
    const high = items.filter((l) => l.minQuality === 'high');
    const lobes = [...low, ...med, ...high];
    return { lobes, counts: { low: low.length, medium: low.length + med.length, high: lobes.length } };
  };
  const near: CloudLobeSpec[] = [];
  const far: CloudLobeSpec[] = [];
  for (const l of all) {
    if (Math.hypot(l.x, l.z) < NEAR_BILLOW_DIST) near.push(l);
    else far.push(l);
  }
  return { near: pack(near), far: pack(far) };
}

function buildBillowBandMesh(
  lobes: readonly CloudLobeSpec[],
  geos: readonly BufferGeometry[],
  mat: ShaderMaterial,
  name: string,
): InstancedMesh {
  const maxCount = Math.max(1, lobes.length);
  const paramsData = new Float32Array(maxCount * 4);
  const metaData = new Float32Array(maxCount * 4);
  const formData = new Float32Array(maxCount * 4);
  const paramsAttr = new InstancedBufferAttribute(paramsData, 4);
  const metaAttr = new InstancedBufferAttribute(metaData, 4);
  const formAttr = new InstancedBufferAttribute(formData, 4);
  for (const g of geos) {
    g.setAttribute('aCloudParams', paramsAttr);
    g.setAttribute('aCloudMeta', metaAttr);
    g.setAttribute('aCloudForm', formAttr);
  }
  const mesh = new InstancedMesh(geos[0]!, mat, maxCount);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = true;
  const mat4 = new Matrix4();
  const pos = new Vector3();
  const euler = new Euler();
  const quat = new Quaternion();
  const sc = new Vector3();
  for (let i = 0; i < lobes.length; i++) {
    const l = lobes[i]!;
    pos.set(l.x, l.y, l.z);
    euler.set(l.rx, l.ry, l.rz);
    quat.setFromEuler(euler);
    sc.set(l.sx, l.sy, l.sz);
    mat4.compose(pos, quat, sc);
    mesh.setMatrixAt(i, mat4);
    const o4 = i * 4;
    paramsData[o4] = l.warmth; paramsData[o4 + 1] = l.erosion; paramsData[o4 + 2] = l.seed; paramsData[o4 + 3] = l.driftAmp;
    metaData[o4] = l.phase; metaData[o4 + 1] = l.dispAmp; metaData[o4 + 2] = l.tier; metaData[o4 + 3] = l.maxFadeDist;
    formData[o4] = l.clusterOcc; formData[o4 + 1] = l.heightNorm; formData[o4 + 2] = l.flatBottom; formData[o4 + 3] = l.radialPos;
  }
  mesh.count = lobes.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (lobes.length > 0) {
    mesh.computeBoundingSphere();
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 22;
  }
  return mesh;
}

/**
 * 3D 實體翻湧雲海系統（皆不透明 depthWrite = true，零半透明閃爍）：
 * 近海波枕採 detail 2、遠海波枕降為 detail 1（省 56% 三角形）並啟用包圍球視錐剔除。
 */
export class CloudSeaSurface {
  readonly group = new Group();
  readonly billowMesh: InstancedMesh;
  readonly farBillowMesh: InstancedMesh;
  readonly haloMesh: InstancedMesh;
  readonly bedMesh: Mesh;
  private readonly billowGeo: BufferGeometry;
  private readonly billowGeoLow: BufferGeometry;
  private readonly farBillowGeo: BufferGeometry;
  private readonly bedGeo: BufferGeometry;
  private readonly bedGeoLow: BufferGeometry;
  private readonly billowMat: ShaderMaterial;
  private readonly haloMat: ShaderMaterial;
  private readonly bedMat: ShaderMaterial;
  private readonly nearBand: BillowBand;
  private readonly farBand: BillowBand;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'solidCloudSea';
    const rawSet = buildCloudSeaBillows(sunDir);
    const split = splitBillows(rawSet.lobes);
    this.nearBand = split.near;
    this.farBand = split.far;

    this.billowGeo = createSmoothCloudGeometry(1, BILLOW_DETAIL_FULL, 521, 0.22);
    this.billowGeoLow = createSmoothCloudGeometry(1, BILLOW_DETAIL_LOW, 521, 0.22);
    this.farBillowGeo = createSmoothCloudGeometry(1, BILLOW_DETAIL_LOW, 521, 0.22);

    const sharedColors = {
      sunDir: sunDir.clone().normalize(),
      high: new Color(tuning.colorHigh),
      low: new Color(tuning.colorLow),
      ink: new Color('#4c3a73'),
      rim: new Color('#ffd2a6'),
      fog: new Color('#c9a4dc'),
    };

    this.billowMat = new ShaderMaterial({
      name: 'ToonCloudSeaBillows',
      transparent: false,
      depthWrite: true,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.65, Math.max(0.05, tuning.speed)) },
        uSunDir: { value: sharedColors.sunDir.clone() },
        uColorHigh: { value: sharedColors.high.clone() },
        uColorLow: { value: sharedColors.low.clone() },
        uColorInk: { value: sharedColors.ink.clone() },
        uColorSunRim: { value: sharedColors.rim.clone() },
        uFogColor: { value: sharedColors.fog.clone() },
        uGlobalOpacity: { value: tuning.opacity },
        uUltWeight: { value: 0 },
        uUltTime: { value: 0 },
      },
      vertexShader: TOON_CLOUD_VERT,
      fragmentShader: TOON_CLOUD_FRAG,
    });

    this.haloMat = new ShaderMaterial({
      name: 'CloudSeaSoftHalo',
      transparent: true,
      depthWrite: false,
      side: FrontSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.65, Math.max(0.05, tuning.speed)) },
        uShellExpand: { value: 1.09 },
        uSunDir: { value: sharedColors.sunDir.clone() },
        uColorHigh: { value: sharedColors.high.clone() },
        uColorLow: { value: sharedColors.low.clone() },
        uColorSunRim: { value: sharedColors.rim.clone() },
        uFogColor: { value: sharedColors.fog.clone() },
        uGlobalOpacity: { value: tuning.opacity },
        uUltWeight: { value: 0 },
        uUltTime: { value: 0 },
      },
      vertexShader: CLOUD_HALO_VERT,
      fragmentShader: CLOUD_HALO_FRAG,
    });

    this.billowMesh = buildBillowBandMesh(this.nearBand.lobes, [this.billowGeo, this.billowGeoLow], this.billowMat, 'cloudSeaBillowsNear');
    this.farBillowMesh = buildBillowBandMesh(this.farBand.lobes, [this.farBillowGeo], this.billowMat, 'cloudSeaBillowsFar');
    // 近海波枕半透明蓬鬆外殼：共用低細分幾何與實例矩陣，只增 1 draw call、低畫質關閉
    this.haloMesh = new InstancedMesh(this.billowGeoLow, this.haloMat, Math.max(1, this.nearBand.lobes.length));
    this.haloMesh.name = 'cloudSeaBillowsHalo';
    this.haloMesh.instanceMatrix = this.billowMesh.instanceMatrix;
    this.haloMesh.count = this.billowMesh.count;
    this.haloMesh.castShadow = false;
    this.haloMesh.receiveShadow = false;
    this.haloMesh.renderOrder = 1;
    this.haloMesh.frustumCulled = true;
    this.haloMesh.boundingSphere = this.billowMesh.boundingSphere;

    this.bedGeo = createCloudBedGeometry(560, BED_SEGS_FULL[0], BED_SEGS_FULL[1]);
    this.bedGeoLow = createCloudBedGeometry(560, BED_SEGS_LOW[0], BED_SEGS_LOW[1]);
    this.bedMat = new ShaderMaterial({
      name: 'ToonCloudSeaBed',
      transparent: false,
      depthWrite: true,
      side: FrontSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.65, Math.max(0.05, tuning.speed)) },
        uSunDir: { value: sharedColors.sunDir.clone() },
        uColorHigh: { value: sharedColors.high.clone() },
        uColorLow: { value: sharedColors.low.clone() },
        uColorInk: { value: sharedColors.ink.clone() },
        uColorSunRim: { value: sharedColors.rim.clone() },
        uFogColor: { value: sharedColors.fog.clone() },
        uGlobalOpacity: { value: tuning.opacity },
        uUltWeight: { value: 0 },
        uUltTime: { value: 0 },
      },
      vertexShader: CLOUD_BED_VERT,
      fragmentShader: CLOUD_BED_FRAG,
    });

    this.bedMesh = new Mesh(this.bedGeo, this.bedMat);
    this.bedMesh.name = 'cloudSeaBed';
    this.bedMesh.position.y = -21.5;
    this.bedMesh.castShadow = false;
    this.bedGeo.computeBoundingSphere();
    if (this.bedGeo.boundingSphere) this.bedGeo.boundingSphere.radius += 20;
    this.bedGeoLow.computeBoundingSphere();
    if (this.bedGeoLow.boundingSphere) this.bedGeoLow.boundingSphere.radius += 20;
    this.bedMesh.frustumCulled = true;

    this.group.add(this.bedMesh, this.billowMesh, this.farBillowMesh, this.haloMesh);
    this.applyQuality('medium');
    this.applyTuning(tuning);
  }

  /**
   * 畫質切換：低畫質改用低細分波枕與深底層網格，關閉半透明蓬鬆外殼並啟用 CLOUD_LOW_QUALITY；
   * 中／高畫質近海保 detail 2 並啟用柔邊半透明外殼、遠海降為 detail 1。
   */
  applyQuality(level: QualityLevel): void {
    const low = level === 'low';
    this.billowMesh.geometry = low ? this.billowGeoLow : this.billowGeo;
    this.bedMesh.geometry = low ? this.bedGeoLow : this.bedGeo;
    applyCloudQualityDefines(this.billowMat, low);
    applyCloudQualityDefines(this.bedMat, low);
    this.billowMesh.count = this.nearBand.counts[level];
    this.billowMesh.visible = this.billowMesh.count > 0;
    this.haloMesh.count = this.billowMesh.count;
    this.haloMesh.visible = !low && this.haloMesh.count > 0;
    this.farBillowMesh.count = this.farBand.counts[level];
    this.farBillowMesh.visible = this.farBillowMesh.count > 0;
  }

  applyTuning(tuning: CloudTuning): void {
    const speed = Math.min(0.65, Math.max(0.05, tuning.speed));
    this.group.position.y = tuning.height - DEFAULT_SEA_HEIGHT;
    const mats = [this.billowMat, this.haloMat, this.bedMat];
    for (const mat of mats) {
      const u = mat.uniforms;
      if (u['uSpeed']) u['uSpeed'].value = speed;
      (u['uColorHigh']?.value as Color | undefined)?.set(tuning.colorHigh);
      (u['uColorLow']?.value as Color | undefined)?.set(tuning.colorLow);
      if (u['uGlobalOpacity']) u['uGlobalOpacity'].value = tuning.opacity;
    }
  }

  setSunDirection(dir: Vector3): void {
    (this.billowMat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
    (this.haloMat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
    (this.bedMat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
  }

  setFogColor(hex: string): void {
    (this.billowMat.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
    (this.haloMat.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
    (this.bedMat.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
  }

  /** 設定大招天地變色權重與真實時間（不重編譯材質） */
  setUltShift(weight: number, time: number): void {
    for (const mat of [this.billowMat, this.haloMat, this.bedMat]) {
      if (mat.uniforms['uUltWeight']) mat.uniforms['uUltWeight'].value = weight;
      if (mat.uniforms['uUltTime']) mat.uniforms['uUltTime'].value = time;
    }
  }

  update(dt: number): void {
    const t1 = this.billowMat.uniforms['uTime'];
    if (t1) t1.value = (t1.value as number) + dt;
    const t2 = this.haloMat.uniforms['uTime'];
    if (t2) t2.value = (t2.value as number) + dt;
    const t3 = this.bedMat.uniforms['uTime'];
    if (t3) t3.value = (t3.value as number) + dt;
  }

  dispose(): void {
    this.billowMesh.dispose();
    this.farBillowMesh.dispose();
    this.haloMesh.dispose();
    this.billowGeo.dispose();
    this.billowGeoLow.dispose();
    this.farBillowGeo.dispose();
    this.bedGeo.dispose();
    this.bedGeoLow.dispose();
    this.billowMat.dispose();
    this.haloMat.dispose();
    this.bedMat.dispose();
  }
}
