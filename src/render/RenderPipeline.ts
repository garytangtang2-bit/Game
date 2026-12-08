import { ACESFilmicToneMapping, HalfFloatType, PCFShadowMap, SRGBColorSpace, WebGLRenderer, type PerspectiveCamera, type Scene } from 'three';
import {
  BloomEffect, EffectComposer, EffectPass, FXAAEffect, LUT3DEffect, RenderPass, SMAAEffect, SMAAPreset,
  ToneMappingEffect, ToneMappingMode, VignetteEffect, type Effect, type LookupTexture,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { Color, Vector3 } from 'three';
import { FarSoftDofEffect, SunGlowEffect } from './AtmosphericEffects';
import { createDuskLUT } from './ColorGrade';
import { DynamicResolution } from './DynamicResolution';
import { getPreset, type QualityLevel, type QualityPreset } from './Quality';
import type { BloomTuning, PostTuning } from '../arena/tuning';

export interface RenderStats {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  /** 實際使用的像素比（含動態解析度） */
  pixelRatio: number;
  renderScale: number;
  width: number;
  height: number;
}

/**
 * 渲染管線：WebGL2 渲染器 ＋ postprocessing 合成器 ＋ 動態解析度。
 *
 * 各畫質後處理：
 *  - 低：FXAA ＋ bloom
 *  - 中：SMAA ＋ bloom ＋ 暗角 ＋ LUT 調色
 *  - 中：另加半解析度 N8AO 環境光遮蔽
 *  - 高：全解析度 N8AO
 * 色調映射（ACES Filmic）在後處理鏈中進行，渲染器本身輸出線性 HDR 到半浮點緩衝。
 */
export class RenderPipeline {
  readonly renderer: WebGLRenderer;
  readonly dynamicRes: DynamicResolution;
  readonly stats: RenderStats = {
    drawCalls: 0, triangles: 0, geometries: 0, textures: 0, pixelRatio: 1, renderScale: 1, width: 0, height: 0,
  };
  level: QualityLevel = 'medium';
  preset: QualityPreset = getPreset('medium');

  private composer: EffectComposer;
  /** 環境光遮蔽（除錯面板調參用） */
  aoPass: N8AOPostPass | null = null;
  /** Bloom 效果（供調參面板即時調整） */
  bloomEffect: BloomEffect | null = null;
  private sunGlowEffect: SunGlowEffect | null = null;
  private dofEffect: FarSoftDofEffect | null = null;
  private pendingBloom: BloomTuning | null = null;
  private pendingPost: PostTuning = { sunGlowEnabled: true, sunGlowIntensity: 0.44, dofEnabled: true, dofStrength: 0.42 };
  private readonly sunDirRef = new Vector3(0, 0.3, -1);
  private bloomBoost = 0;
  private lut: LookupTexture | null = null;
  private readonly effects: Effect[] = [];
  /** 每幀額外的渲染（例如簡介頁低畫質模式）可覆寫像素比上限 */
  private pixelRatioOverride: number | null = null;

  readonly preserveDrawingBuffer: boolean;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    preserveDrawingBuffer = false,
  ) {
    this.preserveDrawingBuffer = preserveDrawingBuffer;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false, // 抗鋸齒由後處理負責
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
      preserveDrawingBuffer,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    // 一幀內可能有多次 render（陰影、後處理），手動重置統計才能得到整幀總數
    this.renderer.info.autoReset = false;

    this.composer = new EffectComposer(this.renderer, { frameBufferType: HalfFloatType });
    this.dynamicRes = new DynamicResolution(() => this.resize());
    window.addEventListener('resize', this.resize);
  }

  get pixelRatio(): number {
    const cap = this.pixelRatioOverride ?? this.preset.pixelRatioCap;
    return Math.min(window.devicePixelRatio || 1, cap) * this.dynamicRes.scale;
  }

  /** 簡介頁背景用：強制低像素比，避免機器發熱 */
  setPixelRatioOverride(v: number | null): void {
    this.pixelRatioOverride = v;
    this.resize();
  }

  applyQuality(level: QualityLevel): void {
    this.level = level;
    this.preset = getPreset(level);
    this.buildComposer();
    this.dynamicRes.reset();
    this.resize();
  }

  private buildComposer(): void {
    const q = this.preset;
    this.composer.removeAllPasses();
    // removeAllPasses 不會釋放 pass 的 GPU 資源；AO 有自己的多張 render target，要手動釋放
    this.aoPass?.dispose();
    this.aoPass = null;
    for (const e of this.effects) e.dispose();
    this.effects.length = 0;

    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // 環境光遮蔽：牆腳、屋簷下、物件與地面接觸處變暗，是「物件真的放在地上」的關鍵線索。
    // 放在色調映射前（線性 HDR），所以不做 gamma。
    if (q.ssao !== 'off') {
      const ao = new N8AOPostPass(this.scene, this.camera, 1, 1);
      const c = ao.configuration;
      c.aoRadius = 0.85; // 公尺：聚焦牆腳與石板接觸陰影，避免整片路面變黑
      c.distanceFalloff = 1.0;
      c.intensity = 0.65;
      // N8AO 內部會對 color 執行 convertSRGBToLinear，故傳入 sRGB 比例的冷藍紫色（轉線性後約 0.18, 0.20, 0.57）
      c.color = new Color(0.46, 0.48, 0.78);
      c.gammaCorrection = false;
      c.halfRes = q.ssao === 'half';
      ao.setQualityMode(q.ssao === 'half' ? 'Medium' : 'High');
      this.composer.addPass(ao);
      this.aoPass = ao;
    }

    const grade: Effect[] = [];
    this.bloomEffect = null;
    this.sunGlowEffect = null;
    this.dofEffect = null;
    // 遠景輕微景深柔化（低畫質不載入，中／高畫質可由調參開關）
    if (q.dof) {
      const dof = new FarSoftDofEffect(this.pendingPost.dofEnabled ? this.pendingPost.dofStrength : 0);
      this.dofEffect = dof;
      grade.push(dof);
    }
    // 屏幕空間夕陽光暈與體積光束（位於 ToneMapping 前線性 HDR 階段，低畫質關閉）
    if (q.godRays) {
      const sunGlow = new SunGlowEffect(this.pendingPost.sunGlowIntensity);
      this.sunGlowEffect = sunGlow;
      grade.push(sunGlow);
    }
    if (q.bloom) {
      const b = this.pendingBloom;
      const bloom = new BloomEffect({
        mipmapBlur: true,
        intensity: b?.intensity ?? 0.58,
        luminanceThreshold: b?.threshold ?? 0.9,
        luminanceSmoothing: 0.3,
        radius: b?.radius ?? 0.65,
        levels: q.bloomLevels,
      });
      this.bloomEffect = bloom;
      grade.push(bloom);
    }
    grade.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    if (q.lut) {
      this.lut ??= createDuskLUT(32);
      grade.push(new LUT3DEffect(this.lut, { tetrahedralInterpolation: false }));
    }
    if (q.vignette) grade.push(new VignetteEffect({ offset: 0.38, darkness: 0.18 }));
    this.composer.addPass(new EffectPass(this.camera, ...grade));

    // 抗鋸齒屬卷積效果，須在色調映射後的獨立 pass
    const aa: Effect = q.antialias === 'smaa' ? new SMAAEffect({ preset: SMAAPreset.MEDIUM }) : new FXAAEffect();
    this.composer.addPass(new EffectPass(this.camera, aa));
    this.effects.push(...grade, aa);
  }

  readonly resize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = this.pixelRatio;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, true);
    this.composer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.stats.pixelRatio = pr;
    this.stats.renderScale = this.dynamicRes.scale;
    this.stats.width = Math.round(w * pr);
    this.stats.height = Math.round(h * pr);
    this.onResize?.();
  };

  /** 套用 Bloom 調參（切換畫質重建 composer 時亦會保留） */
  applyBloomTuning(b: BloomTuning): void {
    this.pendingBloom = { ...b };
    if (!this.bloomEffect) return;
    this.bloomEffect.intensity = b.intensity + this.bloomBoost;
    this.bloomEffect.luminanceMaterial.threshold = b.threshold;
    this.bloomEffect.mipmapBlurPass.radius = b.radius;
  }

  /** 技能打擊感用：短暫疊加 Bloom 強度，不覆寫基礎調參 */
  setBloomBoost(boost: number): void {
    this.bloomBoost = Math.max(0, boost);
    if (!this.bloomEffect) return;
    const base = this.pendingBloom?.intensity ?? 0.55;
    this.bloomEffect.intensity = base + this.bloomBoost;
  }

  /** 套用後處理開關（太陽光暈、遠景景深柔化） */
  applyPostTuning(post: PostTuning): void {
    this.pendingPost = { ...post };
    this.dofEffect?.setStrength(post.dofEnabled, post.dofStrength);
  }

  /** 更新世界太陽方向供屏幕空間太陽光暈投影 */
  setSunDirection(dir: Vector3): void {
    this.sunDirRef.copy(dir).normalize();
  }

  /** resize 後的回呼（例如更新 CSM 視錐） */
  onResize: (() => void) | null = null;

  render(realDelta: number): void {
    this.sunGlowEffect?.updateSun(
      this.camera, this.sunDirRef, this.pendingPost.sunGlowEnabled, this.pendingPost.sunGlowIntensity,
    );
    this.renderer.info.reset();
    this.composer.render(realDelta);
    const info = this.renderer.info;
    this.stats.drawCalls = info.render.calls;
    this.stats.triangles = info.render.triangles;
    this.stats.geometries = info.memory.geometries;
    this.stats.textures = info.memory.textures;
  }

  dispose(): void {
    window.removeEventListener('resize', this.resize);
    this.composer.dispose();
    this.renderer.dispose();
  }
}
