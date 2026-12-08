import {
  BufferGeometry, Color, DoubleSide, Euler, FrontSide, Group, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { CloudTuning } from '../tuning';
import { buildCloudSeaBillows, type TieredLobeSet } from './CloudClusterData';
import { createCloudBedGeometry, createSmoothCloudGeometry } from './CloudGeometry';
import {
  applyCloudQualityDefines, CLOUD_BED_FRAG, CLOUD_BED_VERT, TOON_CLOUD_FRAG, TOON_CLOUD_VERT,
} from './CloudShaders';

const DEFAULT_SEA_HEIGHT = -11;
/** 雲海波枕細分：中／高畫質 detail 2（92 頂點），低畫質 detail 1（42 頂點） */
const BILLOW_DETAIL_FULL = 2;
const BILLOW_DETAIL_LOW = 1;
/** 雲海深底層極座標網格（徑向 × 環向段數）：中／高 28×48，低 16×32 */
const BED_SEGS_FULL: readonly [number, number] = [28, 48];
const BED_SEGS_LOW: readonly [number, number] = [16, 32];

/**
 * 3D 實體翻湧雲海系統（共 2 draw calls，皆不透明 depthWrite = true，零半透明閃爍）：
 * 1) billowMesh：InstancedMesh 3D 雕塑雲海波枕群（平展重疊球體＋脊狀位移＋三階夕陽色帶）
 * 2) bedMesh：極座標頂點起伏雲海深底層（無隙填補極遠地平線＋抖色平滑融入天空）
 */
export class CloudSeaSurface {
  readonly group = new Group();
  readonly billowMesh: InstancedMesh;
  readonly bedMesh: Mesh;
  private readonly billowGeo: BufferGeometry;
  private readonly billowGeoLow: BufferGeometry;
  private readonly bedGeo: BufferGeometry;
  private readonly bedGeoLow: BufferGeometry;
  private readonly billowMat: ShaderMaterial;
  private readonly bedMat: ShaderMaterial;
  private readonly billowSet: TieredLobeSet;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'solidCloudSea';
    this.billowSet = buildCloudSeaBillows(sunDir);
    const maxCount = this.billowSet.lobes.length;
    this.billowGeo = createSmoothCloudGeometry(1, BILLOW_DETAIL_FULL, 521, 0.22);
    this.billowGeoLow = createSmoothCloudGeometry(1, BILLOW_DETAIL_LOW, 521, 0.22);

    const paramsData = new Float32Array(maxCount * 4);
    const metaData = new Float32Array(maxCount * 4);
    const formData = new Float32Array(maxCount * 4);
    // 高／低細分幾何共用同一組實例屬性，畫質切換只替換 mesh.geometry
    const paramsAttr = new InstancedBufferAttribute(paramsData, 4);
    const metaAttr = new InstancedBufferAttribute(metaData, 4);
    const formAttr = new InstancedBufferAttribute(formData, 4);
    for (const g of [this.billowGeo, this.billowGeoLow]) {
      g.setAttribute('aCloudParams', paramsAttr);
      g.setAttribute('aCloudMeta', metaAttr);
      g.setAttribute('aCloudForm', formAttr);
    }

    const sharedColors = {
      sunDir: sunDir.clone().normalize(),
      high: new Color(tuning.colorHigh),
      low: new Color(tuning.colorLow),
      ink: new Color('#221a4e'),
      rim: new Color('#ffdf98'),
      fog: new Color('#b892d4'),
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
      },
      vertexShader: TOON_CLOUD_VERT,
      fragmentShader: TOON_CLOUD_FRAG,
    });

    this.billowMesh = new InstancedMesh(this.billowGeo, this.billowMat, maxCount);
    this.billowMesh.name = 'cloudSeaBillows';
    this.billowMesh.frustumCulled = false;

    const mat4 = new Matrix4();
    const pos = new Vector3();
    const euler = new Euler();
    const quat = new Quaternion();
    const sc = new Vector3();

    for (let i = 0; i < maxCount; i++) {
      const l = this.billowSet.lobes[i]!;
      pos.set(l.x, l.y, l.z);
      euler.set(l.rx, l.ry, l.rz);
      quat.setFromEuler(euler);
      sc.set(l.sx, l.sy, l.sz);
      mat4.compose(pos, quat, sc);
      this.billowMesh.setMatrixAt(i, mat4);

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
    this.billowMesh.instanceMatrix.needsUpdate = true;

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
      },
      vertexShader: CLOUD_BED_VERT,
      fragmentShader: CLOUD_BED_FRAG,
    });

    this.bedMesh = new Mesh(this.bedGeo, this.bedMat);
    this.bedMesh.name = 'cloudSeaBed';
    this.bedMesh.position.y = -21.5;
    this.bedMesh.frustumCulled = false;

    this.group.add(this.bedMesh, this.billowMesh);
    this.applyQuality('medium');
    this.applyTuning(tuning);
  }

  /**
   * 畫質切換：低畫質改用低細分波枕與深底層網格，並啟用 CLOUD_LOW_QUALITY
   * （頂點每點由 9 次降至 3 次 noise3、片元侵蝕由 4 次降至 2 次），中／高畫質維持完整路徑。
   */
  applyQuality(level: QualityLevel): void {
    const low = level === 'low';
    this.billowMesh.geometry = low ? this.billowGeoLow : this.billowGeo;
    this.bedMesh.geometry = low ? this.bedGeoLow : this.bedGeo;
    applyCloudQualityDefines(this.billowMat, low);
    applyCloudQualityDefines(this.bedMat, low);
    this.billowMesh.count = this.billowSet.counts[level];
  }

  applyTuning(tuning: CloudTuning): void {
    const speed = Math.min(0.65, Math.max(0.05, tuning.speed));
    this.group.position.y = tuning.height - DEFAULT_SEA_HEIGHT;
    for (const mat of [this.billowMat, this.bedMat]) {
      const u = mat.uniforms;
      if (u['uSpeed']) u['uSpeed'].value = speed;
      (u['uColorHigh']?.value as Color | undefined)?.set(tuning.colorHigh);
      (u['uColorLow']?.value as Color | undefined)?.set(tuning.colorLow);
      if (u['uGlobalOpacity']) u['uGlobalOpacity'].value = tuning.opacity;
    }
  }

  setSunDirection(dir: Vector3): void {
    for (const mat of [this.billowMat, this.bedMat]) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
    }
  }

  setFogColor(hex: string): void {
    for (const mat of [this.billowMat, this.bedMat]) {
      (mat.uniforms['uFogColor']?.value as Color | undefined)?.set(hex);
    }
  }

  update(dt: number): void {
    for (const mat of [this.billowMat, this.bedMat]) {
      const uTime = mat.uniforms['uTime'];
      if (uTime) uTime.value = (uTime.value as number) + dt;
    }
  }

  dispose(): void {
    this.billowMesh.dispose();
    this.billowGeo.dispose();
    this.billowGeoLow.dispose();
    this.bedGeo.dispose();
    this.bedGeoLow.dispose();
    this.billowMat.dispose();
    this.bedMat.dispose();
  }
}
