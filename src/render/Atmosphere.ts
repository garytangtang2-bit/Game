import {
  Color, DirectionalLight, FogExp2, HemisphereLight, MathUtils, Mesh, MeshLambertMaterial, MeshPhongMaterial,
  MeshStandardMaterial, PMREMGenerator, Scene, Vector3,
  type Material, type Object3D, type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three';
import { LAYER_PROP, LAYER_SHADOW, LAYER_SHARED } from './Layers';
import data from '../data/atmosphere.json';
import sky from '../data/sky.json';
import { installHeightFog } from './HeightFog';
import { chainPatches } from './ShaderPatches';
import { createSkyMaterial, createSkyMesh } from './SkyDome';
import type { QualityPreset } from './Quality';
import { createSunsetEnvMaterial, createSunsetSkyMaterial, createSunsetSkyMesh } from '../arena/SunsetSky';
import type { FogTuning, LightTuning } from '../arena/tuning';

type RGB = readonly [number, number, number];
const rgb = (c: readonly number[]): Color => new Color(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0);
const scaled = (c: readonly number[], k: number): [number, number, number] => [(c[0] ?? 0) * k, (c[1] ?? 0) * k, (c[2] ?? 0) * k];

/** 太陽方位角（弧度；0 = +Z、90° = +X） */
export const SUN_AZIMUTH = MathUtils.degToRad(data.sun.azimuthDeg);

/** 太陽方向（從地面指向太陽），在任何材質編譯前就要確定，供霧與柳葉透光使用 */
export function computeSunDirection(): Vector3 {
  const el = MathUtils.degToRad(data.sun.elevationDeg);
  return new Vector3(Math.cos(el) * Math.sin(SUN_AZIMUTH), Math.sin(el), Math.cos(el) * Math.cos(SUN_AZIMUTH)).normalize();
}

export function sunColor(): Color {
  return rgb(data.sun.color);
}

/** 必須在建立任何材質之前呼叫 */
export function installAtmosphereShaders(): void {
  const k = data.sky.intensity;
  installHeightFog({
    density: data.fog.density,
    heightDensity: data.fog.heightDensity,
    heightFalloff: data.fog.heightFalloff,
    heightBase: data.fog.heightBase,
    sunAzimuth: SUN_AZIMUTH,
    horizon: sky.horizon.map((c) => scaled(c, k)),
    upper: scaled(sky.upper, k) as RGB,
    maxLuminance: data.fog.maxLuminance,
    start: data.fog.start,
  });
}

/**
 * 夕陽大氣系統：程序化夕陽天空、PMREM 環境光、單一太陽 DirectionalLight、HemisphereLight 補光與霧。
 */
export class Atmosphere {
  readonly sunDirection = computeSunDirection();
  readonly sunColor = sunColor();
  /** 唯一太陽平行光（仰角 25–35°，由鏡頭側後方照向主浮空島） */
  readonly sunLight: DirectionalLight;
  /** 半球補光（天空暖粉紫、地面暗綠，防止陰影死黑） */
  readonly hemiLight: HemisphereLight;
  sky: Mesh | null = null;
  private envMap: Texture | null = null;
  private proceduralSkyMat: ReturnType<typeof createSunsetSkyMaterial> | null = null;
  /** 已套用 shader 修補的受光材質 */
  private readonly patchedMaterials = new Set<Material>();

  constructor(
    private readonly scene: Scene,
    _camera: PerspectiveCamera,
    private readonly renderer: WebGLRenderer,
  ) {
    scene.fog = new FogExp2(new Color('#bfa0dc'), 0.0022);
    renderer.toneMappingExposure = 0.95;

    // 單一太陽平行光：覆蓋主浮空島與 3 座拱橋衛星浮空島
    this.sunLight = new DirectionalLight('#ffb454', 3.1);
    this.sunLight.castShadow = true;
    const sc = this.sunLight.shadow.camera;
    sc.left = -88;
    sc.right = 88;
    sc.top = 88;
    sc.bottom = -88;
    sc.near = 10;
    sc.far = 290;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.045;
    sc.layers.set(LAYER_SHARED);
    sc.layers.enable(LAYER_SHADOW);
    sc.layers.enable(LAYER_PROP);
    this.sunLight.target.position.set(0, 0, -14);
    scene.add(this.sunLight, this.sunLight.target);

    // 半球補光：冷粉紫天光 + 深藍紫地面反彈光（確保背光陰影面 B >= R，呈冷紫而非暗紅）
    this.hemiLight = new HemisphereLight('#baa0f0', '#3f4896', 1.45);
    scene.add(this.hemiLight);
  }

  /** 背光方向的地平線色（低畫質水面以此代替反射） */
  horizonColor(): Color {
    const h = sky.horizon[8] ?? [0.3, 0.3, 0.35];
    return rgb(scaled(h, data.sky.intensity));
  }

  /** 天空貼圖載入後呼叫：建立背景天空並烘焙環境光 */
  setSkyTexture(texture: Texture): void {
    const common = {
      texture,
      sunU: sky.sunU,
      sunAzimuth: SUN_AZIMUTH,
      minElevationDeg: sky.minElevationDeg,
      exposure: sky.exposure,
      gamma: sky.gamma,
      intensity: data.sky.intensity,
    };
    this.sky = createSkyMesh(createSkyMaterial({ ...common, below: rgb(data.sky.backgroundBelow), belowOnly: false }));
    this.scene.add(this.sky);

    // 環境光：同一張天空，地平線以下換成地面反射色
    const pmrem = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    const envMat = createSkyMaterial({ ...common, below: rgb(data.sky.ground), belowOnly: true });
    const envSky = createSkyMesh(envMat);
    envScene.add(envSky);
    const rt = pmrem.fromScene(envScene, 0.02, 0.1, 100);
    this.envMap = rt.texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = data.environmentIntensity;
    envSky.geometry.dispose();
    envMat.dispose();
    pmrem.dispose();
  }

  /** 建立程序化夕陽漸層天空並烘焙 PMREM 環境光（無需外部貼圖） */
  initProceduralSky(light: LightTuning, fog: FogTuning): void {
    this.updateSunVector(light.sunElevationDeg, light.sunAzimuthDeg);
    this.sunColor.set(light.sunColor);
    this.proceduralSkyMat = createSunsetSkyMaterial(this.sunDirection, this.sunColor);
    this.sky = createSunsetSkyMesh(this.proceduralSkyMat);
    this.scene.add(this.sky);
    this.bakeProceduralEnv();
    this.applyLightAndFog(light, fog);
  }

  private bakeProceduralEnv(): void {
    const pmrem = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    // 使用冷紫平衡專用天空球烘焙 PMREM，避免強暖紅太陽污染背光陰影
    const envMat = createSunsetEnvMaterial(this.sunDirection);
    const envSky = createSunsetSkyMesh(envMat);
    envScene.add(envSky);
    const rt = pmrem.fromScene(envScene, 0.02, 0.1, 100);
    this.envMap?.dispose();
    this.envMap = rt.texture;
    this.scene.environment = this.envMap;
    envSky.geometry.dispose();
    envMat.dispose();
    pmrem.dispose();
  }

  private updateSunVector(elevationDeg: number, azimuthDeg: number): void {
    const el = MathUtils.degToRad(elevationDeg);
    const az = MathUtils.degToRad(azimuthDeg);
    this.sunDirection.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
  }

  /** 即時套用光線與霧的調參數值 */
  applyLightAndFog(light: LightTuning, fog: FogTuning): void {
    this.updateSunVector(light.sunElevationDeg, light.sunAzimuthDeg);
    this.sunColor.set(light.sunColor);
    this.scene.environmentIntensity = light.envIntensity;
    this.renderer.toneMappingExposure = light.exposure;
    if (this.scene.fog instanceof FogExp2) {
      this.scene.fog.density = fog.density;
      this.scene.fog.color.set(fog.color);
    }
    if (this.proceduralSkyMat) {
      const u = this.proceduralSkyMat.uniforms;
      (u['uSunDir']?.value as Vector3 | undefined)?.copy(this.sunDirection);
      (u['uSunColor']?.value as Color | undefined)?.copy(this.sunColor);
    }
    // 太陽平行光置於目標中心沿 sunDirection * 135 處，覆蓋主島與北側衛星島群
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(this.sunDirection, 135);
    this.sunLight.intensity = light.sunIntensity;
    this.sunLight.color.copy(this.sunColor);
    this.sunLight.target.updateMatrixWorld();

    // 半球補光：天空暖粉紫 + 地面暗綠
    this.hemiLight.color.set(light.hemiSkyColor);
    this.hemiLight.groundColor.set(light.hemiGroundColor);
    this.hemiLight.intensity = light.hemiIntensity;
  }

  /** 依畫質調整陰影貼圖解析度 */
  applyQuality(q: QualityPreset): void {
    const size = q.shadowMapSize;
    if (this.sunLight.shadow.mapSize.width !== size) {
      this.sunLight.shadow.mapSize.set(size, size);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sunLight.shadow.camera.updateProjectionMatrix();
  }

  /** 登記受光材質並串接額外 shader 修補（如風動、Fresnel 邊緣光） */
  registerMaterial(m: Material): void {
    if (this.patchedMaterials.has(m)) return;
    this.patchedMaterials.add(m);
    chainPatches(m);
  }

  /** 走訪場景，登記所有受光材質 */
  registerScene(root: Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const mats: Material[] = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (isLit(m)) this.registerMaterial(m);
    });
  }

  /** 相機投影改變（resize）時呼叫（單一太陽正交陰影無需跟隨視錐重建） */
  updateFrustums(): void {
    // 保留介面相容性
  }

  update(): void {
    // 單一太陽平行光固定照向主島，無需每幀重算 CSM 視錐
  }

  get environment(): Texture | null {
    return this.envMap;
  }
}

function isLit(m: Material): boolean {
  return m instanceof MeshStandardMaterial || m instanceof MeshLambertMaterial || m instanceof MeshPhongMaterial;
}
