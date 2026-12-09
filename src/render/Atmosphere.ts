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

/** 依仰角與方位角（度；0° = +Z、90° = +X、180° = -Z、270° = -X）計算單位方向向量 */
function dirFromAngles(elevationDeg: number, azimuthDeg: number, out = new Vector3()): Vector3 {
  const el = MathUtils.degToRad(elevationDeg);
  const az = MathUtils.degToRad(azimuthDeg);
  return out.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
}

/** 天空太陽方位角（弧度；維持左前地平線供高度霧散射使用，與主光源刻意分離） */
export const SUN_AZIMUTH = MathUtils.degToRad(data.sunDiscDir.azimuthDeg);

/** 天空太陽方向（從地面指向天空太陽圓盤，供霧、天空球、god rays 與雲海使用） */
export function computeSunDirection(): Vector3 {
  return dirFromAngles(data.sunDiscDir.elevationDeg, data.sunDiscDir.azimuthDeg);
}

/** 場景主平行光方向（從地面指向光源；由開局鏡頭左後上方照入，與天空太陽分離） */
export function computeKeyLightDirection(): Vector3 {
  return dirFromAngles(data.keyLightDir.elevationDeg, data.keyLightDir.azimuthDeg);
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
 * 夕陽大氣系統（藝術化分離打光）：
 * - `sunDiscDirection`：天空太陽圓盤、夕陽光暈、體積光束（god rays）與雲海散射，維持背景左前地平線。
 * - `keyLightDirection`：主平行光（DirectionalLight）與陰影投射，改由開局鏡頭左後上方照入，
 *   令面向鏡頭的塔身、石板路與角色都成為暖金受光面，同時保留冷紫背光陰影。
 */
export class Atmosphere {
  /** 天空太陽方向（天空球、god rays、雲海、高度霧散射皆鎖定此方向，不隨主光移動） */
  readonly sunDiscDirection = computeSunDirection();
  /** 實際主平行光與陰影方向（由鏡頭左後上方照入，與天空太陽分離） */
  readonly keyLightDirection = computeKeyLightDirection();
  readonly sunColor = sunColor();
  /** 唯一場景主平行光（沿 keyLightDirection 照向浮空島群，陰影向右前方投射） */
  readonly sunLight: DirectionalLight;
  /** 冷藍紫半球補光（僅支撐背光面與陰影層次，確保陰影面維持冷紫 B >= R） */
  readonly hemiLight: HemisphereLight;
  sky: Mesh | null = null;
  private envMap: Texture | null = null;
  private proceduralSkyMat: ReturnType<typeof createSunsetSkyMaterial> | null = null;
  private baseSunIntensity = 3.5;
  private baseHemiIntensity = 1.18;
  private baseEnvIntensity = 0.50;
  private baseExposure = 1.04;
  // T10a：柔暖薰衣草灰紫天頂＋夕陽石地暖紫啡反彈光，令塔身與岩石暗面維持 #3a3048–#4a3d55 而非近黑深藍
  private readonly baseHemiSky = new Color('#b8a2cc');
  private readonly baseHemiGround = new Color('#7e6674');
  private readonly baseFogColor = new Color('#b892d4');
  private readonly stormHemiSky = new Color('#622cd4');
  private readonly stormHemiGround = new Color('#190a36');
  private readonly stormFogColor = new Color('#3c1b66');
  /** 大招「星劍焚界」天地變色目標色（冷暗主光、深紫環境光、暗紫紅霧） */
  private readonly ultSunColor = new Color('#6a5898');
  private readonly ultHemiSky = new Color('#52247e');
  private readonly ultHemiGround = new Color('#160824');
  private readonly ultFogColor = new Color('#260c34');
  private baseFogDensity = 0.0017;
  private skyDarken = 0;
  private ultDim = 0;
  private ultSkyWeight = 0;
  private ultSkyTime = 0;
  private readonly ultSkyCenter = new Vector3();
  private readonly tmpHemiSky = new Color();
  private readonly tmpHemiGround = new Color();
  private readonly tmpFogCol = new Color();
  /** 已套用 shader 修補的受光材質 */
  private readonly patchedMaterials = new Set<Material>();

  constructor(
    private readonly scene: Scene,
    _camera: PerspectiveCamera,
    private readonly renderer: WebGLRenderer,
  ) {
    scene.fog = new FogExp2(new Color('#b892d4'), 0.0017);
    renderer.toneMappingExposure = 1.04;

    // 主平行光：暖金色主導受光面，陰影相機依新主光方向（左後上方 → 右前方）重新校準覆蓋主島與 3 座衛星島
    this.sunLight = new DirectionalLight('#ffb454', 3.5);
    this.sunLight.castShadow = true;
    const sc = this.sunLight.shadow.camera;
    sc.left = -88;
    sc.right = 88;
    sc.top = 76;
    sc.bottom = -76;
    sc.near = 25;
    sc.far = 300;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.045;
    sc.layers.set(LAYER_SHARED);
    sc.layers.enable(LAYER_SHADOW);
    sc.layers.enable(LAYER_PROP);
    // 目標略偏 +X（涵蓋東側衛星島與向右前方投射的塔影），避免邊緣陰影截斷
    this.sunLight.target.position.set(6, 0, -14);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(this.keyLightDirection, 150);
    sc.updateProjectionMatrix();
    scene.add(this.sunLight, this.sunLight.target);

    // 半球補光：暖薰衣草灰紫天頂＋夕陽石地暖紫啡反彈，避免暗面壓成近黑深藍
    this.hemiLight = new HemisphereLight('#b8a2cc', '#7e6674', 1.18);
    scene.add(this.hemiLight);
  }

  /** 相容存取器：回傳天空太陽方向（供 god rays、雲海、霧與遠景使用） */
  get sunDirection(): Vector3 {
    return this.sunDiscDirection;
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
    this.updateDirections(light);
    this.sunColor.set(light.sunColor);
    // 天空球只綁定 sunDiscDirection（左前地平線夕陽），與實際主光分離
    this.proceduralSkyMat = createSunsetSkyMaterial(this.sunDiscDirection, this.sunColor);
    this.sky = createSunsetSkyMesh(this.proceduralSkyMat);
    this.scene.add(this.sky);
    this.bakeProceduralEnv();
    this.applyLightAndFog(light, fog);
  }

  private bakeProceduralEnv(): void {
    const pmrem = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    // PMREM 暖光瓣對齊主光側 keyLightDirection，讓背光面與陰影只吃到乾淨冷藍紫環境光（B >= R）
    const envMat = createSunsetEnvMaterial(this.keyLightDirection);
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

  private updateDirections(light: LightTuning): void {
    dirFromAngles(light.sunDiscDir.elevationDeg, light.sunDiscDir.azimuthDeg, this.sunDiscDirection);
    dirFromAngles(light.keyLightDir.elevationDeg, light.keyLightDir.azimuthDeg, this.keyLightDirection);
  }

  /** 即時套用光線與霧的調參數值 */
  applyLightAndFog(light: LightTuning, fog: FogTuning): void {
    this.updateDirections(light);
    this.sunColor.set(light.sunColor);
    // T10a：將環境光與半球補光保底提亮並轉為暖灰紫反彈，避免 tuning 舊冷藍值將石材暗面拉回深藍
    this.baseEnvIntensity = Math.max(light.envIntensity * 1.65, 0.48);
    this.baseExposure = light.exposure;
    this.baseFogColor.set(fog.color);
    this.baseFogDensity = fog.density;
    if (this.scene.fog instanceof FogExp2) {
      this.scene.fog.density = fog.density;
    }
    if (this.proceduralSkyMat) {
      const u = this.proceduralSkyMat.uniforms;
      (u['uSunDir']?.value as Vector3 | undefined)?.copy(this.sunDiscDirection);
      (u['uSunColor']?.value as Color | undefined)?.copy(this.sunColor);
    }
    // 主平行光沿獨立 keyLightDirection * 150 照向浮空島群（不隨天空太陽走），避免陰影截斷
    this.baseSunIntensity = light.sunIntensity;
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(this.keyLightDirection, 150);
    this.sunLight.color.copy(this.sunColor);
    this.sunLight.target.updateMatrixWorld();
    this.sunLight.shadow.camera.updateProjectionMatrix();

    // 半球補光：向暖薰衣草天頂與暖紫啡地面反彈校準，提升暗面層次同時避免亮面過曝
    this.baseHemiSky.set(light.hemiSkyColor).lerp(new Color('#b8a2cc'), 0.78);
    this.baseHemiGround.set(light.hemiGroundColor).lerp(new Color('#7e6674'), 0.85);
    this.baseHemiIntensity = Math.max(light.hemiIntensity * 1.50, 1.15);
    this.applyDarkenState();
  }

  /** 依畫質調整陰影貼圖解析度與覆蓋範圍（中／低畫質微縮視錐，維持主角周圍陰影清晰度） */
  applyQuality(q: QualityPreset): void {
    const size = q.shadowMapSize;
    if (this.sunLight.shadow.mapSize.width !== size) {
      this.sunLight.shadow.mapSize.set(size, size);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    const sc = this.sunLight.shadow.camera;
    const halfX = q.shadowFar <= 65 ? 58 : q.shadowFar <= 90 ? 72 : 88;
    const halfY = q.shadowFar <= 65 ? 52 : q.shadowFar <= 90 ? 64 : 76;
    sc.left = -halfX;
    sc.right = halfX;
    sc.top = halfY;
    sc.bottom = -halfY;
    sc.updateProjectionMatrix();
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

  /** 技能（如雷龍）出手時明顯壓暗並紫化全場景（全畫面亮度約降 35–40%，HDR 紫電仍透過 Bloom 奪目） */
  setSkyDarken(amount: number): void {
    const k = Math.max(0, Math.min(1, amount));
    if (Math.abs(k - this.skyDarken) < 1e-4) return;
    this.skyDarken = k;
    this.applyDarkenState();
  }

  /** 大招讀條期間全畫面輕微壓暗（保留暖金天空氛圍，不轉紫雷暴） */
  setUltDim(amount: number): void {
    const k = Math.max(0, Math.min(1, amount));
    if (Math.abs(k - this.ultDim) < 1e-4) return;
    this.ultDim = k;
    this.applyDarkenState();
  }

  /** 大招「星劍焚界」天地變色（只調整現有燈光與 uniform，絕不增減燈或重編譯材質） */
  setUltSkyShift(weight: number, time?: number, center?: Vector3): void {
    const w = Math.max(0, Math.min(1, weight));
    const timeChanged = time !== undefined && Math.abs(time - this.ultSkyTime) > 1e-5;
    const weightChanged = Math.abs(w - this.ultSkyWeight) > 1e-5;
    if (time !== undefined) this.ultSkyTime = time;
    if (center) this.ultSkyCenter.copy(center);
    if (!weightChanged && !timeChanged && !center) return;
    this.ultSkyWeight = w;
    if (this.proceduralSkyMat) {
      const u = this.proceduralSkyMat.uniforms;
      if (u['uUltWeight']) u['uUltWeight'].value = w;
      if (u['uUltTime']) u['uUltTime'].value = this.ultSkyTime;
      (u['uUltCenter']?.value as Vector3 | undefined)?.copy(this.ultSkyCenter);
    }
    if (weightChanged) this.applyDarkenState();
  }

  /** 取得基準霧色與霧密度（供 UltSkyShift 精準 lerp 與 w=0 完全還原） */
  getBaseFog(): { readonly color: Color; readonly density: number } {
    return { color: this.baseFogColor, density: this.baseFogDensity };
  }

  private applyDarkenState(): void {
    const k = this.skyDarken;
    const u = this.ultDim;
    const w = this.ultSkyWeight;
    if (this.proceduralSkyMat) {
      this.proceduralSkyMat.uniforms['uDarken']!.value = Math.max(k, u * 0.35);
      if (this.proceduralSkyMat.uniforms['uUltWeight']) {
        this.proceduralSkyMat.uniforms['uUltWeight'].value = w;
      }
    }
    // 雷龍壓暗 36%；大招讀條微暗 26%；大招天地變色進一步壓暗主光並轉冷紫，令魔法陣與星劍成為全場焦點
    const expMul = (1 - k * 0.36) * (1 - u * 0.26) * (1 - w * 0.24);
    const sunMul = (1 - k * 0.58) * (1 - u * 0.32) * (1 - w * 0.72);
    const envMul = (1 - k * 0.45) * (1 - u * 0.28) * (1 - w * 0.62);
    this.renderer.toneMappingExposure = this.baseExposure * expMul;
    this.sunLight.intensity = this.baseSunIntensity * sunMul;
    this.sunLight.color.copy(this.sunColor).lerp(this.ultSunColor, w);
    this.scene.environmentIntensity = this.baseEnvIntensity * envMul;

    this.tmpHemiSky.copy(this.baseHemiSky).lerp(this.stormHemiSky, k * 0.85).lerp(this.ultHemiSky, w * 0.92);
    this.tmpHemiGround.copy(this.baseHemiGround).lerp(this.stormHemiGround, k * 0.85).lerp(this.ultHemiGround, w * 0.92);
    this.hemiLight.color.copy(this.tmpHemiSky);
    this.hemiLight.groundColor.copy(this.tmpHemiGround);
    this.hemiLight.intensity = this.baseHemiIntensity * (1 - k * 0.28) * (1 - u * 0.22) * (1 - w * 0.22);

    if (this.scene.fog instanceof FogExp2) {
      this.tmpFogCol.copy(this.baseFogColor).lerp(this.stormFogColor, k * 0.82).lerp(this.ultFogColor, w * 0.94);
      this.scene.fog.color.copy(this.tmpFogCol);
      this.scene.fog.density = this.baseFogDensity * (1 + w * 0.55);
    }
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
