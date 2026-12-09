import {
  BufferGeometry, Color, DoubleSide, Euler, FrontSide, Group, InstancedBufferAttribute, InstancedMesh, Matrix4,
  Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { CloudTuning } from '../tuning';
import { buildCumulusLobes, type CloudLobeSpec } from './CloudClusterData';
import { createSmoothCloudGeometry } from './CloudGeometry';
import { applyCloudQualityDefines, TOON_CLOUD_FRAG, TOON_CLOUD_VERT } from './CloudShaders';
import { CLOUD_HALO_FRAG, CLOUD_HALO_VERT } from './CloudSoftShaders';
import { installSkyShaderCheckHook } from './ShaderCheck';

/** 積雲瓣體按距離分級細分：近景 detail 2/3，遠地平線 detail 1（80 三角形，省 75%） */
const CLUSTER_DETAIL_HIGH = 3;
const CLUSTER_DETAIL_MID = 2;
const CLUSTER_DETAIL_FAR = 1;
const NEAR_CUMULUS_DIST = 240;

interface BandData {
  readonly lobes: CloudLobeSpec[];
  readonly counts: Record<QualityLevel, number>;
}

function splitLobesByDistance(all: readonly CloudLobeSpec[], threshold: number): { near: BandData; far: BandData } {
  const build = (items: CloudLobeSpec[]): BandData => {
    const low = items.filter((l) => l.minQuality === 'low');
    const med = items.filter((l) => l.minQuality === 'medium');
    const high = items.filter((l) => l.minQuality === 'high');
    const lobes = [...low, ...med, ...high];
    return { lobes, counts: { low: low.length, medium: low.length + med.length, high: lobes.length } };
  };
  const nearRaw: CloudLobeSpec[] = [];
  const farRaw: CloudLobeSpec[] = [];
  for (const l of all) {
    if (Math.hypot(l.x, l.z) < threshold) nearRaw.push(l);
    else farRaw.push(l);
  }
  return { near: build(nearRaw), far: build(farRaw) };
}

function populateCloudBand(
  lobes: readonly CloudLobeSpec[],
  geos: readonly BufferGeometry[],
  material: ShaderMaterial,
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
  const mesh = new InstancedMesh(geos[0]!, material, maxCount);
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
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 25;
  }
  return mesh;
}

/**
 * 3D 實體積雲叢集系統（按距離分為近景／遠地平線兩級細分，完全不透明 depthWrite = true）：
 * 近景保持飽滿瓣體，遠地平線降細分至 detail 1（省 75% 三角形）並啟用正確包圍球視錐剔除。
 */
export class CloudClusters {
  readonly group = new Group();
  readonly mesh: InstancedMesh;
  readonly farMesh: InstancedMesh;
  readonly haloMesh: InstancedMesh;
  readonly material: ShaderMaterial;
  readonly haloMaterial: ShaderMaterial;
  private readonly nearGeos: Record<QualityLevel, BufferGeometry>;
  private readonly farGeos: Record<QualityLevel, BufferGeometry>;
  private readonly nearBand: BandData;
  private readonly farBand: BandData;
  private quality: QualityLevel = 'medium';

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'solidCumulusGroup';
    const lobeSet = buildCumulusLobes(sunDir);
    const split = splitLobesByDistance(lobeSet.lobes, NEAR_CUMULUS_DIST);
    this.nearBand = split.near;
    this.farBand = split.far;

    const nearHigh = createSmoothCloudGeometry(1, CLUSTER_DETAIL_HIGH, 314, 0.20);
    const nearMid = createSmoothCloudGeometry(1, CLUSTER_DETAIL_MID, 314, 0.20);
    const nearLow = createSmoothCloudGeometry(1, CLUSTER_DETAIL_FAR, 314, 0.20);
    this.nearGeos = { high: nearHigh, medium: nearMid, low: nearLow };

    const farHigh = createSmoothCloudGeometry(1, CLUSTER_DETAIL_MID, 314, 0.20);
    const farLow = createSmoothCloudGeometry(1, CLUSTER_DETAIL_FAR, 314, 0.20);
    this.farGeos = { high: farHigh, medium: farLow, low: farLow };

    const sunNorm = sunDir.clone().normalize();
    const colorHigh = new Color(tuning.colorHigh);
    const colorLow = new Color(tuning.colorLow);
    const colorRim = new Color('#ffd2a6');
    const colorFog = new Color('#c9a4dc');

    this.material = new ShaderMaterial({
      name: 'ToonSolidCumulusClouds',
      transparent: false,
      depthWrite: true,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.65, Math.max(0.05, tuning.speed)) },
        uSunDir: { value: sunNorm.clone() },
        uColorHigh: { value: colorHigh.clone() },
        uColorLow: { value: colorLow.clone() },
        uColorInk: { value: new Color('#4c3a73') },
        uColorSunRim: { value: colorRim.clone() },
        uFogColor: { value: colorFog.clone() },
        uGlobalOpacity: { value: tuning.opacity },
        uUltWeight: { value: 0 },
        uUltTime: { value: 0 },
      },
      vertexShader: TOON_CLOUD_VERT,
      fragmentShader: TOON_CLOUD_FRAG,
    });

    this.haloMaterial = new ShaderMaterial({
      name: 'CumulusSoftHalo',
      transparent: true,
      depthWrite: false,
      side: FrontSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: Math.min(0.65, Math.max(0.05, tuning.speed)) },
        uShellExpand: { value: 1.11 },
        uSunDir: { value: sunNorm.clone() },
        uColorHigh: { value: colorHigh.clone() },
        uColorLow: { value: colorLow.clone() },
        uColorSunRim: { value: colorRim.clone() },
        uFogColor: { value: colorFog.clone() },
        uGlobalOpacity: { value: tuning.opacity },
        uUltWeight: { value: 0 },
        uUltTime: { value: 0 },
      },
      vertexShader: CLOUD_HALO_VERT,
      fragmentShader: CLOUD_HALO_FRAG,
    });

    this.mesh = populateCloudBand(this.nearBand.lobes, [nearMid, nearHigh, nearLow], this.material, 'solidCumulusCloudsNear');
    this.farMesh = populateCloudBand(this.farBand.lobes, [farLow, farHigh], this.material, 'solidCumulusCloudsFar');
    // 近中景積雲蓬鬆半透明外殼：共用 nearLow 幾何與實例矩陣，只增 1 draw call、低畫質關閉
    this.haloMesh = new InstancedMesh(nearLow, this.haloMaterial, Math.max(1, this.nearBand.lobes.length));
    this.haloMesh.name = 'cumulusCloudsHalo';
    this.haloMesh.instanceMatrix = this.mesh.instanceMatrix;
    this.haloMesh.count = this.mesh.count;
    this.haloMesh.castShadow = false;
    this.haloMesh.receiveShadow = false;
    this.haloMesh.renderOrder = 1;
    this.haloMesh.frustumCulled = true;
    this.haloMesh.boundingSphere = this.mesh.boundingSphere;

    installSkyShaderCheckHook(this.mesh);
    this.group.add(this.mesh, this.farMesh, this.haloMesh);

    this.applyQuality('medium');
    this.applyTuning(tuning);
  }

  /** 依畫質與距離帶切換細分幾何、實例數、半透明蓬鬆外殼與著色器路徑 */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    const low = level === 'low';
    this.mesh.geometry = this.nearGeos[level];
    this.farMesh.geometry = this.farGeos[level];
    applyCloudQualityDefines(this.material, low);
    this.mesh.count = this.nearBand.counts[level];
    this.mesh.visible = this.mesh.count > 0;
    this.haloMesh.count = this.mesh.count;
    this.haloMesh.visible = !low && this.haloMesh.count > 0;
    this.farMesh.count = this.farBand.counts[level];
    this.farMesh.visible = this.farMesh.count > 0;
  }

  get activeLobeCount(): number {
    return this.mesh.count + this.farMesh.count;
  }

  get currentQuality(): QualityLevel {
    return this.quality;
  }

  applyTuning(tuning: CloudTuning): void {
    const speed = Math.min(0.65, Math.max(0.05, tuning.speed));
    for (const mat of [this.material, this.haloMaterial]) {
      const u = mat.uniforms;
      if (u['uSpeed']) u['uSpeed'].value = speed;
      (u['uColorHigh']?.value as Color | undefined)?.set(tuning.colorHigh);
      (u['uColorLow']?.value as Color | undefined)?.set(tuning.colorLow);
      if (u['uGlobalOpacity']) u['uGlobalOpacity'].value = tuning.opacity;
    }
  }

  setSunDirection(dir: Vector3): void {
    (this.material.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
    (this.haloMaterial.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
  }

  setFogColor(hex: string): void {
    (this.material.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
    (this.haloMaterial.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
  }

  /** 設定大招天地變色權重與真實時間（不重編譯材質） */
  setUltShift(weight: number, time: number): void {
    for (const mat of [this.material, this.haloMaterial]) {
      if (mat.uniforms['uUltWeight']) mat.uniforms['uUltWeight'].value = weight;
      if (mat.uniforms['uUltTime']) mat.uniforms['uUltTime'].value = time;
    }
  }

  update(dt: number): void {
    const uTime = this.material.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;
    const hTime = this.haloMaterial.uniforms['uTime'];
    if (hTime) hTime.value = (hTime.value as number) + dt;
  }

  dispose(): void {
    this.mesh.dispose();
    this.farMesh.dispose();
    this.haloMesh.dispose();
    this.nearGeos.high.dispose();
    this.nearGeos.medium.dispose();
    this.nearGeos.low.dispose();
    this.farGeos.high.dispose();
    this.farGeos.low.dispose();
    this.material.dispose();
    this.haloMaterial.dispose();
  }
}
