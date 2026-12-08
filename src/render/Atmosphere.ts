import {
  Color, FogExp2, MathUtils, Mesh, MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial, PMREMGenerator, Scene,
  Vector3, type Material, type Object3D, type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { LAYER_PROP, LAYER_SHADOW, LAYER_SHARED } from './Layers';
import data from '../data/atmosphere.json';
import sky from '../data/sky.json';
import { installHeightFog } from './HeightFog';
import { chainPatches } from './ShaderPatches';
import { createSkyMaterial, createSkyMesh } from './SkyDome';
import type { QualityPreset } from './Quality';
import { createSunsetSkyMaterial, createSunsetSkyMesh } from '../arena/SunsetSky';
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
 * 黃昏大氣：HDRI 背景天空、由同一張天空生成的 PMREM 環境光、太陽（CSM 陰影）、霧。
 *
 * 光照比例：環境光只來自天空（不另加半球光），陰影區 ≈ 天空亮度 × 反照率，
 * 受光面再加上太陽，明暗比約 1:4，陰影才看得出來。
 * 只有一個平行光投影；CSM 兩層級聯，每層一張 shadow map。
 */
export class Atmosphere {
  readonly sunDirection = computeSunDirection();
  readonly sunColor = sunColor();
  csm: CSM | null = null;
  sky: Mesh | null = null;
  private envMap: Texture | null = null;
  private proceduralSkyMat: ReturnType<typeof createSunsetSkyMaterial> | null = null;
  /** 需要 CSM shader 修補的材質（品質切換重建 CSM 時要重新套用） */
  private readonly csmMaterials = new Set<Material>();

  constructor(
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly renderer: WebGLRenderer,
  ) {
    // fogColor 不再使用（霧色取自天空方位表），但 FogExp2 仍提供 density 並啟用 USE_FOG
    scene.fog = new FogExp2(this.horizonColor(), data.fog.density);
    renderer.toneMappingExposure = data.exposure;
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
    if (!this.proceduralSkyMat) return;
    const pmrem = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    const envSky = createSunsetSkyMesh(this.proceduralSkyMat);
    envScene.add(envSky);
    const rt = pmrem.fromScene(envScene, 0.02, 0.1, 100);
    this.envMap?.dispose();
    this.envMap = rt.texture;
    this.scene.environment = this.envMap;
    envSky.geometry.dispose();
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
    if (this.csm) {
      this.csm.lightDirection.copy(this.sunDirection).negate();
      for (const l of this.csm.lights) {
        l.intensity = light.sunIntensity;
        l.color.copy(this.sunColor);
      }
      this.csm.updateFrustums();
    }
  }

  /** 依畫質建立（或重建）CSM */
  applyQuality(q: QualityPreset): void {
    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      for (const light of this.csm.lights) light.shadow.map?.dispose();
    }
    const dir = this.sunDirection.clone().negate();
    const csm = new CSM({
      camera: this.camera,
      parent: this.scene,
      cascades: q.shadowCascades,
      maxFar: q.shadowFar,
      mode: 'practical',
      shadowMapSize: q.shadowMapSize,
      lightDirection: dir,
      lightIntensity: data.sun.intensity,
      lightNear: 1,
      lightFar: 400,
      lightMargin: 80,
      shadowBias: -0.0002,
    });
    for (const light of csm.lights) {
      light.color.copy(this.sunColor);
      light.shadow.normalBias = 0.03;
      // 陰影相機看共用圖層（角色、柳樹、船）+ 合併投影體 + 道具；不看精細建築
      light.shadow.camera.layers.set(LAYER_SHARED);
      light.shadow.camera.layers.enable(LAYER_SHADOW);
      light.shadow.camera.layers.enable(LAYER_PROP);
    }
    this.csm = csm;
    for (const m of this.csmMaterials) {
      this.setupMaterial(m);
      m.needsUpdate = true;
    }
  }

  /**
   * 登記一個受光材質。所有受光材質都必須登記：
   * CSM 以多個平行光實作級聯，未經 setupMaterial 的材質會把每層都當成獨立光源而重複受光。
   */
  registerMaterial(m: Material): void {
    if (this.csmMaterials.has(m)) return;
    this.csmMaterials.add(m);
    this.setupMaterial(m);
  }

  /** 走訪場景，登記所有受光材質 */
  registerScene(root: Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const mats: Material[] = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (isLit(m)) this.registerMaterial(m);
    });
  }

  private setupMaterial(m: Material): void {
    this.csm?.setupMaterial(m);
    // CSM 會覆寫 onBeforeCompile，之後再串接其他修補（風動、程序化細節等）
    chainPatches(m);
  }

  /** 相機投影改變（resize）時呼叫 */
  updateFrustums(): void {
    this.csm?.updateFrustums();
  }

  update(): void {
    this.csm?.update();
  }

  get environment(): Texture | null {
    return this.envMap;
  }
}

function isLit(m: Material): boolean {
  return m instanceof MeshStandardMaterial || m instanceof MeshLambertMaterial || m instanceof MeshPhongMaterial;
}
