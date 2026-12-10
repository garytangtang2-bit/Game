import { Pass } from 'postprocessing';
import {
  Color, DoubleSide, Mesh, MeshBasicMaterial, UnsignedByteType, Vector3, WebGLRenderTarget,
  type Camera, type Object3D, type Scene, type Texture, type WebGLRenderer,
} from 'three';
import createImpactFramePass, {
  defaultOptions, type ImpactFrameOptions, type RawImpactFramePass,
} from './lib/standalone/impact-frame.js';
import { IMPACT_STYLES, type ImpactBeat, type ImpactStyleId, type ImpactWash } from './impactStyles';

/** 有優先權嘅風格：播緊其他衝擊幀都會打斷重播 */
const PRIORITY_STYLES: ReadonlySet<ImpactStyleId> = new Set(['ultimate', 'finisher']);

/** 專供主體遮罩離屏繪製使用的獨立圖層（專案主圖層僅用到 0..4，第 31 層固定保留） */
const SUBJECT_MASK_LAYER = 31;
/** 主體遮罩採半解析度以降低填像素與記憶體成本 */
const SUBJECT_MASK_SCALE = 0.5;

/**
 * 將 00GameDevs 的 Three.js Pass（impact-frame.js）封裝為 pmndrs `postprocessing` 的 Pass。
 *
 * 關鍵設計：
 * - 不呼叫 vendor `setSubjects()`（其會掃描整個場景並對自訂 ShaderMaterial 拋錯）；
 *   改為自行以白底純色 overrideMaterial 將主體根節點繪入半解析度黑底遮罩，再經 `setSubjectMask()` 傳入。
 * - 非觸發期間 `enabled = false`，pmndrs EffectComposer 直接跳過此 pass，零額外 draw call 與 GPU 成本。
 * - 所有建立／預熱／渲染錯誤皆非致命：記錄一次 console.warn 後自動停用此 pass，絕不阻斷遊戲載入。
 */
export class ImpactFramePostPass extends Pass {
  private inner: RawImpactFramePass | null = null;
  private readonly trackedWorld = new Vector3();
  private readonly projNdc = new Vector3();
  private readonly savedClearColor = new Color();
  private readonly maskClearColor = new Color(0x000000);
  private readonly maskMaterial = new MeshBasicMaterial({
    color: 0xffffff,
    side: DoubleSide,
    toneMapped: false,
    fog: false,
  });
  private readonly touchedMeshes: Mesh[] = [];
  private maskTarget: WebGLRenderTarget | null = null;
  private hostScene: Scene | null = null;
  private hostCamera: Camera | null = null;
  private subjectRoots: readonly Object3D[] = [];
  private tracking = false;
  private failed = false;
  /** 當前播緊嘅風格幀序列（null = vendor 預設黑白序列） */
  private beats: readonly ImpactBeat[] | null = null;
  private currentStyle: ImpactStyleId | null = null;
  private beatIdx = -1;
  /** 符文魔法陣：當前幀係咪顯示、中心（左下原點 UV）、第幾幀（用嚟轉角度） */
  readonly ring = { visible: false, x: 0.5, y: 0.5, beat: 0 };
  /** 收尾洗白（參考片：衝擊幀之後暖色／米白洗白淡出，唔硬切）：UI 覆蓋層每格讀 */
  readonly wash = { alpha: 0, color: '#ffffff', x: 0.5, y: 0.5 };
  private washSpec: ImpactWash | null = null;
  private washMs = -1;
  /** 每次播嘅隨機種子：速度線／星爆每拍都唔同（參考片每 1–2 格換一次） */
  private playSeed = 0;

  constructor(options?: Partial<ImpactFrameOptions>) {
    super('ImpactFramePostPass');
    this.enabled = false;
    this.needsSwap = true;
    try {
      this.inner = createImpactFramePass(options);
      this.inner.enabled = false;
      this.inner.needsSwap = true;
      this.inner.setPalette([0, 0, 0], [1, 1, 1]);
    } catch (err) {
      this.disableOnError('create', err);
    }
  }

  /** 而家播緊邊款風格（冇播 = null） */
  get style(): ImpactStyleId | null {
    return this.active ? this.currentStyle : null;
  }

  /**
   * 播一款風格化衝擊幀（Gary 12-10 參考片）：換幀序列（只改 uniform，唔會重新編譯 shader）後觸發。
   * 播緊其他衝擊幀時：大招／最後一擊會打斷重播，其他就略過。回傳係咪有播。
   */
  play(style: ImpactStyleId, worldHitPos?: Vector3, camera?: Camera): boolean {
    if (this.failed || !this.inner) return false;
    if (this.inner.active) {
      if (!PRIORITY_STYLES.has(style)) return false;
      this.reset();
    }
    const spec = IMPACT_STYLES[style];
    const beats = spec.beats;
    this.washMs = -1;
    this.wash.alpha = 0;
    this.washSpec = spec.wash;
    this.playSeed = Math.floor(Math.random() * 97);
    try {
      this.inner.setOptions({ sequence: beats.map((b) => b.stage) });
    } catch (err) {
      this.disableOnError('setOptions', err);
      return false;
    }
    this.beats = beats;
    this.currentStyle = style;
    this.beatIdx = -1;
    const ok = worldHitPos ? this.triggerAtWorld(worldHitPos, camera) : false;
    if (!ok) this.triggerCenter(true);
    this.applyBeat();
    return this.active;
  }

  /** 按 vendor 已播時間搵出當前幀，套用上色同魔法陣狀態 */
  private applyBeat(): void {
    const inner = this.inner;
    if (!inner || !this.beats || !inner.active) {
      this.ring.visible = false;
      return;
    }
    let t = inner.elapsed * 1000;
    let idx = this.beats.length - 1;
    for (let i = 0; i < this.beats.length; i++) {
      t -= this.beats[i]!.stage.durationMs;
      if (t < -1e-6) {
        idx = i;
        break;
      }
    }
    const b = this.beats[idx]!;
    if (idx !== this.beatIdx) {
      this.beatIdx = idx;
      inner.setManga({ ...b.look, seed: this.playSeed + idx * 3.7 });
    }
    this.ring.visible = b.ring;
    this.ring.beat = idx;
  }

  get active(): boolean {
    return !this.failed && Boolean(this.inner?.active);
  }

  get disabled(): boolean {
    return this.failed || !this.inner;
  }

  /** 綁定場景、鏡頭與需要保留反相剪影的主體根節點（例如主角、對手／Boss） */
  setSubjects(scene: Scene, camera: Camera, subjects: readonly Object3D[]): void {
    this.hostScene = scene;
    this.hostCamera = camera;
    this.subjectRoots = subjects;
    if (this.failed || !this.inner) return;
    if (subjects.length === 0) {
      try {
        this.inner.setSubjectMask(null);
      } catch (err) {
        this.disableOnError('setSubjects', err);
      }
    }
  }

  /** 以世界座標命中點觸發 400 ms 衝擊幀序列（自動投影至左下角為原點的 UV） */
  triggerAtWorld(worldHitPos: Vector3, camera?: Camera): boolean {
    if (this.failed || !this.inner) return false;
    const cam = camera ?? this.hostCamera;
    if (!cam) return false;
    const uv = this.projectToUv(worldHitPos, cam);
    if (!uv) return false;
    try {
      this.trackedWorld.copy(worldHitPos);
      this.tracking = true;
      this.ring.x = uv.x;
      this.ring.y = uv.y;
      this.inner.trigger(uv);
      this.enabled = this.inner.active;
      return this.inner.active;
    } catch (err) {
      this.disableOnError('triggerAtWorld', err);
      return false;
    }
  }

  /** 以畫面中心觸發（除錯用） */
  triggerCenter(keepStyle = false): void {
    if (this.failed || !this.inner) return;
    if (!keepStyle) this.useVendorDefault();
    try {
      this.tracking = false;
      this.ring.x = 0.5;
      this.ring.y = 0.5;
      this.inner.trigger({ x: 0.5, y: 0.5 });
      this.enabled = this.inner.active;
    } catch (err) {
      this.disableOnError('triggerCenter', err);
    }
  }

  /** 每幀以真實時間推進衝擊幀計時，並依鏡頭移動更新追蹤中心；播畢自動關閉 pass */
  step(realDt: number, camera?: Camera): void {
    this.stepWash(realDt);
    if (this.failed || !this.inner || !this.inner.active) {
      this.enabled = false;
      this.tracking = false;
      return;
    }
    try {
      this.inner.update(realDt);
      if (!this.inner.active) {
        this.enabled = false;
        this.tracking = false;
        this.ring.visible = false;
        // 播完：開始收尾洗白
        if (this.washSpec) {
          this.washMs = 0;
          this.wash.color = this.washSpec.color;
          this.wash.alpha = this.washSpec.alpha;
          this.wash.x = this.ring.x;
          this.wash.y = this.ring.y;
        }
        return;
      }
      const cam = camera ?? this.hostCamera;
      if (this.tracking && cam) {
        const uv = this.projectToUv(this.trackedWorld, cam);
        if (uv) {
          this.inner.setCenter(uv);
          this.ring.x = uv.x;
          this.ring.y = uv.y;
        }
      }
      this.applyBeat();
      this.enabled = true;
    } catch (err) {
      this.disableOnError('step', err);
    }
  }

  /** 立即取消並關閉衝擊幀 */
  reset(): void {
    this.tracking = false;
    this.enabled = false;
    this.ring.visible = false;
    this.washMs = -1;
    this.wash.alpha = 0;
    this.beatIdx = -1;
    if (this.failed || !this.inner) return;
    try {
      this.inner.reset();
    } catch (err) {
      this.disableOnError('reset', err);
    }
  }

  /** 預編譯衝擊幀全畫面著色器與主體遮罩材質，消除首次大招命中時的編譯卡頓 */
  prewarm(renderer: WebGLRenderer, readTarget: WebGLRenderTarget, writeTarget: WebGLRenderTarget): void {
    if (this.failed || !this.inner) return;
    const prevEnabled = this.enabled;
    const prevInner = this.inner.enabled;
    const prevScreen = this.inner.renderToScreen;
    try {
      const mask = this.renderSubjectMask(renderer, readTarget.width, readTarget.height);
      this.inner.setSubjectMask(mask);
      this.inner.renderToScreen = false;
      this.inner.trigger({ x: 0.5, y: 0.5 });
      this.inner.render(renderer, writeTarget, readTarget, 0, false);
    } catch (err) {
      this.disableOnError('prewarm', err);
    } finally {
      if (!this.failed && this.inner) {
        this.inner.reset();
        this.inner.renderToScreen = prevScreen;
        this.inner.enabled = prevInner;
        this.enabled = prevEnabled;
      }
    }
  }

  override setSize(width: number, height: number): void {
    if (this.failed || !this.inner) return;
    try {
      this.inner.setSize(width, height);
    } catch (err) {
      this.disableOnError('setSize', err);
    }
  }

  override render(
    renderer: WebGLRenderer,
    inputBuffer: WebGLRenderTarget | null,
    outputBuffer: WebGLRenderTarget | null,
    deltaTime?: number,
    stencilTest?: boolean,
  ): void {
    if (this.failed || !this.inner || !this.inner.active || !inputBuffer) {
      this.enabled = false;
      return;
    }
    try {
      const mask = this.renderSubjectMask(renderer, inputBuffer.width, inputBuffer.height);
      this.inner.setSubjectMask(mask);
      this.inner.enabled = true;
      this.inner.renderToScreen = this.renderToScreen;
      // 交換參數順序：Three Pass 期待 (renderer, writeBuffer, readBuffer)
      this.inner.render(renderer, outputBuffer, inputBuffer, deltaTime ?? 0, Boolean(stencilTest));
    } catch (err) {
      this.disableOnError('render', err);
    }
  }

  override dispose(): void {
    this.tracking = false;
    this.hostScene = null;
    this.hostCamera = null;
    this.subjectRoots = [];
    this.touchedMeshes.length = 0;
    this.maskTarget?.dispose();
    this.maskTarget = null;
    this.maskMaterial.dispose();
    if (this.inner) {
      try {
        this.inner.dispose();
      } catch {
        // 忽略釋放階段錯誤
      }
      this.inner = null;
    }
    super.dispose();
  }

  /**
   * 僅將主體根節點（主角、對手／Boss）以純白 unlit overrideMaterial（支援 SkinnedMesh）
   * 繪製至半解析度黑底遮罩，供 impact-frame.js `setSubjectMask` 讀取線性 R 通道剪影。
   */
  private renderSubjectMask(renderer: WebGLRenderer, width: number, height: number): Texture | null {
    const scene = this.hostScene;
    const camera = this.hostCamera;
    if (!scene || !camera || this.subjectRoots.length === 0) return null;

    const mw = Math.max(1, Math.floor(width * SUBJECT_MASK_SCALE));
    const mh = Math.max(1, Math.floor(height * SUBJECT_MASK_SCALE));
    if (!this.maskTarget) {
      this.maskTarget = new WebGLRenderTarget(mw, mh, {
        depthBuffer: true,
        stencilBuffer: false,
        type: UnsignedByteType,
      });
    } else if (this.maskTarget.width !== mw || this.maskTarget.height !== mh) {
      this.maskTarget.setSize(mw, mh);
    }

    this.touchedMeshes.length = 0;
    for (const root of this.subjectRoots) {
      if (!root.visible) continue;
      root.updateMatrixWorld(true);
      this.collectSubjectMeshes(root, camera);
    }

    const prevTarget = renderer.getRenderTarget();
    const prevCubeFace = renderer.getActiveCubeFace();
    const prevMipmap = renderer.getActiveMipmapLevel();
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = renderer.getScissorTest();
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    renderer.getClearColor(this.savedClearColor);
    const prevClearAlpha = renderer.getClearAlpha();

    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    const prevFog = scene.fog;
    const prevMatrixAuto = scene.matrixWorldAutoUpdate;
    const prevCamMask = camera.layers.mask;

    try {
      renderer.setRenderTarget(this.maskTarget);
      renderer.setScissorTest(false);
      renderer.autoClear = false;
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setClearColor(this.maskClearColor, 1);
      renderer.clear(true, true, false);

      if (this.touchedMeshes.length > 0) {
        scene.overrideMaterial = this.maskMaterial;
        scene.background = null;
        scene.fog = null;
        scene.matrixWorldAutoUpdate = false;
        camera.layers.set(SUBJECT_MASK_LAYER);
        renderer.render(scene, camera);
      }
    } finally {
      camera.layers.mask = prevCamMask;
      scene.overrideMaterial = prevOverride;
      scene.background = prevBg;
      scene.fog = prevFog;
      scene.matrixWorldAutoUpdate = prevMatrixAuto;
      for (const mesh of this.touchedMeshes) {
        mesh.layers.disable(SUBJECT_MASK_LAYER);
      }
      this.touchedMeshes.length = 0;

      renderer.setClearColor(this.savedClearColor, prevClearAlpha);
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.xr.enabled = prevXr;
      renderer.autoClear = prevAutoClear;
      renderer.setScissorTest(prevScissorTest);
      renderer.setRenderTarget(prevTarget, prevCubeFace, prevMipmap);
    }

    return this.maskTarget.texture;
  }

  private collectSubjectMeshes(node: Object3D, camera: Camera): void {
    if (!node.visible) return;
    if (node instanceof Mesh && node.layers.test(camera.layers)) {
      node.layers.enable(SUBJECT_MASK_LAYER);
      this.touchedMeshes.push(node);
    }
    for (const child of node.children) {
      this.collectSubjectMeshes(child, camera);
    }
  }

  /** 洗白按真實時間淡走（ease-out 二次方） */
  private stepWash(realDt: number): void {
    if (this.washMs < 0 || !this.washSpec) return;
    this.washMs += realDt * 1000;
    const t = this.washMs / this.washSpec.ms;
    if (t >= 1) {
      this.washMs = -1;
      this.wash.alpha = 0;
      return;
    }
    this.wash.alpha = this.washSpec.alpha * (1 - t) * (1 - t);
  }

  /** 除錯 triggerCenter／舊入口：還原 vendor 預設黑白序列 */
  private useVendorDefault(): void {
    if (!this.inner || this.currentStyle === null) return;
    this.inner.setOptions({ sequence: defaultOptions.sequence });
    this.beats = null;
    this.currentStyle = null;
    this.washSpec = null;
    this.inner.setManga(null);
    this.inner.setPalette([0, 0, 0], [1, 1, 1]);
  }

  private disableOnError(stage: string, err: unknown): void {
    if (!this.failed) {
      console.warn(`[ImpactFramePostPass] ${stage} 發生錯誤，已停用衝擊幀以維持遊戲運行:`, err);
    }
    this.failed = true;
    this.tracking = false;
    this.enabled = false;
    // 防止當幀 render 失敗後 EffectComposer 交換未寫入的緩衝
    this.needsSwap = false;
    if (this.inner) {
      try {
        this.inner.reset();
      } catch {
        // 忽略重置錯誤
      }
    }
  }

  private projectToUv(worldPos: Vector3, camera: Camera): { x: number; y: number } | null {
    this.projNdc.copy(worldPos).project(camera);
    // 忽略鏡頭後方或超出視口範圍的點（遵守 impact-frame 整合規範，不硬夾至邊緣）
    if (this.projNdc.z < -1 || this.projNdc.z > 1) return null;
    const x = this.projNdc.x * 0.5 + 0.5;
    const y = this.projNdc.y * 0.5 + 0.5;
    if (x < -0.15 || x > 1.15 || y < -0.15 || y > 1.15) return null;
    return { x, y };
  }
}
