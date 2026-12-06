import {
  BackSide, Color, FogExp2, HemisphereLight, MathUtils, Mesh, MeshLambertMaterial, MeshPhongMaterial,
  MeshStandardMaterial, PMREMGenerator, Scene, Vector3, type Object3D,
  type Material, type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import data from '../data/atmosphere.json';
import { installHeightFog } from './HeightFog';
import { chainPatches } from './ShaderPatches';
import type { QualityPreset } from './Quality';

type RGB = [number, number, number];
const rgb = (c: readonly number[]): Color => new Color(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0);

/** 太陽方向（從地面指向太陽），在任何材質編譯前就要確定，供霧 shader 使用 */
export function computeSunDirection(): Vector3 {
  const el = MathUtils.degToRad(data.sun.elevationDeg);
  const az = MathUtils.degToRad(data.sun.azimuthDeg);
  return new Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
}

/** 必須在建立任何材質之前呼叫 */
export function installAtmosphereShaders(): void {
  installHeightFog({
    density: data.fog.density,
    heightDensity: data.fog.heightDensity,
    heightFalloff: data.fog.heightFalloff,
    heightBase: data.fog.heightBase,
    sunPower: data.fog.sunPower,
    sunColor: data.fog.sunColor as RGB,
    sunDirection: computeSunDirection(),
  });
}

/**
 * 黃昏大氣：物理天空、太陽（CSM 陰影）、半球光、PMREM 預烘焙環境光、霧。
 * 只有一個平行光投影；CSM 兩層級聯，每層一張 shadow map。
 */
export class Atmosphere {
  readonly sunDirection = computeSunDirection();
  readonly sky: Sky;
  readonly hemi: HemisphereLight;
  csm: CSM | null = null;
  private envMap: Texture | null = null;
  /** 需要 CSM shader 修補的材質（品質切換重建 CSM 時要重新套用） */
  private readonly csmMaterials = new Set<Material>();

  constructor(
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly renderer: WebGLRenderer,
  ) {
    // 天空：盒子邊長 1000，相機 far = 2000，避免被裁切
    this.sky = new Sky();
    this.sky.scale.setScalar(1000);
    this.configureSky(this.sky);
    this.sky.renderOrder = -1;
    scene.add(this.sky);

    this.hemi = new HemisphereLight(rgb(data.hemisphere.sky), rgb(data.hemisphere.ground), data.hemisphere.intensity);
    scene.add(this.hemi);

    scene.fog = new FogExp2(rgb(data.fog.color), data.fog.density);
    renderer.toneMappingExposure = data.exposure;

    this.bakeEnvironment();
  }

  private configureSky(sky: Sky): void {
    const u = sky.material.uniforms;
    const set = (k: string, v: number): void => {
      const uni = u[k];
      if (uni) uni.value = v;
    };
    set('turbidity', data.sky.turbidity);
    set('rayleigh', data.sky.rayleigh);
    set('mieCoefficient', data.sky.mieCoefficient);
    set('mieDirectionalG', data.sky.mieDirectionalG);
    // Sky shader 以 450000 為基準計算日落衰減，因此方向需乘上此長度
    const sp = u.sunPosition;
    if (sp) (sp.value as Vector3).copy(this.sunDirection).multiplyScalar(450000);
    sky.material.side = BackSide;
  }

  /** 用天空預烘焙 PMREM 環境貼圖：提供冷色天光反射，不做即時反射 */
  private bakeEnvironment(): void {
    const pmrem = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(50); // PMREM 立方體相機 far = 100
    this.configureSky(envSky);
    envScene.add(envSky);
    const rt = pmrem.fromScene(envScene, 0.04);
    this.envMap = rt.texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = data.environmentIntensity;
    envSky.geometry.dispose();
    envSky.material.dispose();
    pmrem.dispose();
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
    const sunColor = rgb(data.sun.color);
    for (const light of csm.lights) {
      light.color.copy(sunColor);
      light.shadow.normalBias = 0.03;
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
    // CSM 會覆寫 onBeforeCompile，之後再串接其他修補（風動等）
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
