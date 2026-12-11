import {
  ACESFilmicToneMapping, HalfFloatType, PCFShadowMap, SRGBColorSpace, WebGLRenderer, WebGLRenderTarget,
  type Object3D, type PerspectiveCamera, type Scene,
} from 'three';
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
import { ImpactFramePostPass } from '../vfx/ImpactFramePass';
import { IMPACT_STYLES, type ImpactStyleId } from '../vfx/impactStyles';

const HIDDEN_WASH = { alpha: 0, color: '#ffffff', x: 0.5, y: 0.5 } as const;
const HIDDEN_RING = { visible: false, x: 0.5, y: 0.5, beat: 0 } as const;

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
  /** 衝擊幀後處理 Pass（僅於大招命中瞬間短暫啟用，平時 enabled=false 零成本） */
  impactFramePass: ImpactFramePostPass | null = null;
  private impactSubjects: readonly Object3D[] = [];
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
  /** 抗鋸齒 pass（效能測試可暫時關閉） */
  private aaPass: EffectPass | null = null;
  /** 網址 ?prcap=1.75：手動指定像素比上限，同時停用高密度螢幕省電設定（A/B 對比用） */
  private readonly urlPixelCap = readUrlPixelCap();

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
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    // 大招劍由天上法陣穿出：劍嘅金屬件用材質裁切平面（只影響設咗 clippingPlanes 嘅材質）
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    // 一幀內可能有多次 render（陰影、後處理），手動重置統計才能得到整幀總數
    this.renderer.info.autoReset = false;

    this.composer = new EffectComposer(this.renderer, { frameBufferType: HalfFloatType });
    this.dynamicRes = new DynamicResolution(() => this.resize());
    window.addEventListener('resize', this.resize);
  }

  get pixelRatio(): number {
    const base = this.urlPixelCap
      ?? (this.hiDpiSaver ? Math.min(this.preset.pixelRatioCap, HIDPI_PIXEL_RATIO_CAP) : this.preset.pixelRatioCap);
    const cap = this.pixelRatioOverride ?? base;
    return Math.min(window.devicePixelRatio || 1, cap) * this.dynamicRes.scale;
  }

  /**
   * 高密度螢幕（Retina，裝置像素比 ≥ 1.5）省像素（Gary 12-11 MacBook Air 實測：
   * 高畫質 2317×1232 得 20 FPS，像素比減到 0.5 即升到 44 FPS，收起任何場景物件最多只升 17%
   * → 瓶頸係每格像素量）。特效、陰影、後處理全部照開，只係：
   *  - 渲染像素比上限 1.75 → 1.3（像素數量約減一半；Retina 細螢幕肉眼難分）
   *  - 環境光遮蔽同 Bloom 用半解析度計（兩者本身都係柔和模糊，半解析度睇唔出）
   * 網址加 ?prcap=1.75 可以還原舊設定做對比。
   */
  private get hiDpiSaver(): boolean {
    return this.urlPixelCap === null && (window.devicePixelRatio || 1) >= 1.5;
  }

  /** 效能測試用：暫時開關環境光遮蔽 */
  setAoEnabled(on: boolean): void {
    if (this.aoPass) this.aoPass.enabled = on;
  }

  /** 效能測試用：暫時開關抗鋸齒 */
  setAaEnabled(on: boolean): void {
    if (this.aaPass) this.aaPass.enabled = on;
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
    // removeAllPasses 不會釋放 pass 的 GPU 資源；AO 與衝擊幀各有內部 render target，要手動釋放
    this.aoPass?.dispose();
    this.aoPass = null;
    this.impactFramePass?.dispose();
    this.impactFramePass = null;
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
      c.intensity = 0.78;
      // N8AO 內部會執行 convertSRGBToLinear，深邃冷藍紫色（線性約 0.064, 0.055, 0.275）強化立體陰影不泛灰白
      c.color = new Color(0.28, 0.26, 0.56);
      c.gammaCorrection = false;
      c.halfRes = q.ssao === 'half' || this.hiDpiSaver;
      // 顯式關閉 transparencyAware：避免 N8AO 每幀遍歷全場景並額外二次重繪所有透明特效與瀑布
      c.transparencyAware = false;
      ao.setQualityMode(q.ssao === 'half' ? 'Low' : 'High');
      this.composer.addPass(ao);
      this.aoPass = ao;
    }

    // 衝擊幀後處理（線性 HDR 階段、ToneMapping 前；平時 enabled=false 直接跳過，失敗時自動降級停用）
    try {
      const impact = new ImpactFramePostPass();
      if (!impact.disabled) {
        if (this.impactSubjects.length > 0) {
          impact.setSubjects(this.scene, this.camera, this.impactSubjects);
        }
        this.composer.addPass(impact);
        this.impactFramePass = impact;
      } else {
        impact.dispose();
      }
    } catch (err) {
      console.warn('[RenderPipeline] ImpactFramePostPass 建立失敗，已停用衝擊幀:', err);
      this.impactFramePass = null;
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
        resolutionScale: this.level === 'high' && !this.hiDpiSaver ? 1.0 : 0.5,
      });
      this.bloomEffect = bloom;
      grade.push(bloom);
    }
    grade.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    if (q.lut) {
      this.lut ??= createDuskLUT(32);
      grade.push(new LUT3DEffect(this.lut, { tetrahedralInterpolation: false }));
    }
    if (q.vignette) grade.push(new VignetteEffect({ offset: 0.40, darkness: 0.16 }));
    this.composer.addPass(new EffectPass(this.camera, ...grade));

    // 抗鋸齒屬卷積效果，須在色調映射後的獨立 pass
    const aa: Effect = q.antialias === 'smaa' ? new SMAAEffect({ preset: SMAAPreset.MEDIUM }) : new FXAAEffect();
    this.aaPass = new EffectPass(this.camera, aa);
    this.composer.addPass(this.aaPass);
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

  /** 設定衝擊幀保留剪影的主體根節點（例如主角與對手／Boss） */
  setImpactFrameSubjects(subjects: readonly Object3D[]): void {
    this.impactSubjects = subjects;
    if (!this.impactFramePass || this.impactFramePass.disabled) return;
    try {
      this.impactFramePass.setSubjects(this.scene, this.camera, subjects);
    } catch (err) {
      console.warn('[RenderPipeline] 設定衝擊幀主體失敗，已停用衝擊幀:', err);
      this.impactFramePass.enabled = false;
      this.impactFramePass = null;
    }
  }

  /** 觸發 00GameDevs 衝擊幀（傳入世界命中座標，未傳入則於畫面中心觸發） */
  triggerImpactFrame(worldHitPos?: Vector3): void {
    if (!this.impactFramePass || this.impactFramePass.disabled) return;
    if (worldHitPos) {
      if (!this.impactFramePass.triggerAtWorld(worldHitPos, this.camera)) {
        this.impactFramePass.triggerCenter();
      }
    } else {
      this.impactFramePass.triggerCenter();
    }
  }

  /**
   * 播風格化衝擊幀（見 vfx/impactStyles.ts）；回傳係咪有播（或已排隊）。
   * 款式有 delayMs 就排隊，等特效衝起先播（Gary 12-11：火柱、冰刺、隕石、巨劍都俾衝擊幀遮住）；
   * 同一時間只排一個，大招／最後一擊會蓋過排緊嘅普通招
   */
  playImpactStyle(style: ImpactStyleId, worldHitPos?: Vector3): boolean {
    if (!this.impactFramePass || this.impactFramePass.disabled) return false;
    const delayMs = IMPACT_STYLES[style].delayMs;
    if (delayMs <= 0) {
      // 最後一擊即刻播，唔好俾之後排隊嘅大招衝擊幀再蓋過一次
      if (style === 'finisher') this.pendingImpact.style = null;
      return this.impactFramePass.play(style, worldHitPos, this.camera);
    }
    const p = this.pendingImpact;
    if (p.style && p.style !== style && (p.style === 'ultimate' || p.style === 'finisher')) return false;
    p.style = style;
    p.hasPos = Boolean(worldHitPos);
    if (worldHitPos) p.pos.copy(worldHitPos);
    p.remainMs = delayMs;
    return true;
  }

  /** 排緊隊嘅衝擊幀（真實時間倒數，展示模式 realDelta = 0 時唔郁） */
  private readonly pendingImpact: { style: ImpactStyleId | null; pos: Vector3; hasPos: boolean; remainMs: number } = {
    style: null, pos: new Vector3(), hasPos: false, remainMs: 0,
  };

  private stepPendingImpact(realDelta: number): void {
    const p = this.pendingImpact;
    if (!p.style) return;
    p.remainMs -= realDelta * 1000;
    if (p.remainMs > 0) return;
    const style = p.style;
    p.style = null;
    if (this.impactFramePass && !this.impactFramePass.disabled) {
      this.impactFramePass.play(style, p.hasPos ? p.pos : undefined, this.camera);
    }
  }

  /** 符文魔法陣狀態（由 UI 覆蓋層每格讀取；冇衝擊幀時 visible = false） */
  get impactRing(): { readonly visible: boolean; readonly x: number; readonly y: number; readonly beat: number } {
    return this.impactFramePass?.ring ?? HIDDEN_RING;
  }

  /** 衝擊幀收尾洗白狀態（alpha 0 = 冇） */
  get impactWash(): { readonly alpha: number; readonly color: string; readonly x: number; readonly y: number } {
    return this.impactFramePass?.wash ?? HIDDEN_WASH;
  }

  /** 立即取消衝擊幀並關閉 Pass */
  resetImpactFrame(): void {
    this.pendingImpact.style = null;
    this.impactFramePass?.reset();
  }

  /** 載入時以 16×16 暫存緩衝預編譯衝擊幀著色器與主體遮罩材質（失敗不中斷載入） */
  prewarmImpactFrame(): void {
    if (!this.impactFramePass || this.impactFramePass.disabled) return;
    const rtA = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const rtB = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    try {
      this.impactFramePass.prewarm(this.renderer, rtA, rtB);
      if (this.impactFramePass.disabled) {
        this.impactFramePass.enabled = false;
      }
    } catch (err) {
      console.warn('[RenderPipeline] 預熱衝擊幀失敗，已停用衝擊幀:', err);
      this.impactFramePass.enabled = false;
      this.impactFramePass = null;
    } finally {
      rtA.dispose();
      rtB.dispose();
    }
  }

  /** resize 後的回呼（例如更新 CSM 視錐） */
  onResize: (() => void) | null = null;

  render(realDelta: number): void {
    this.stepPendingImpact(realDelta);
    this.impactFramePass?.step(realDelta, this.camera);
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

/** 高密度螢幕省像素：渲染像素比上限 */
const HIDPI_PIXEL_RATIO_CAP = 1.3;

/** 讀網址 ?prcap=數字（0.5–2），冇或者唔啱就回傳 null */
function readUrlPixelCap(): number | null {
  const raw = new URLSearchParams(window.location.search).get('prcap');
  if (raw === null) return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0.5 && v <= 2 ? v : null;
}
