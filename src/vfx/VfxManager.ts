import {
  type BufferGeometry, Group, HalfFloatType, InstancedBufferGeometry, InstancedMesh,
  Light, type Material, MathUtils, Mesh, PointLight, Points, Line, Quaternion, SpotLight,
  Vector3, WebGLRenderTarget, type Camera, type Object3D, type Scene, type WebGLRenderer,
} from 'three';
import type { QualityLevel } from '../render/Quality';
import type { VfxHandle, VfxId, VfxOptions, VfxPhase, VfxSpawnParams } from './types';
import { VFX_IDS, VFX_LIBRARY, type VfxRegistryEntry } from './VfxLibrary';
import { VfxSceneGrade } from './VfxSceneGrade';

/** 代理燈專用隔離圖層：主鏡頭與陰影鏡頭不啟用此層，three.js 收集燈光時會跳過，但 matrixWorld 照常更新 */
const PROXY_LIGHT_LAYER = 31;

interface QualityProfile {
  readonly densityScale: number;
  readonly detailScale: number;
  /** 每個 ID 併發上限倍率 */
  readonly capScale: number;
  /** 全域同時存活上限 */
  readonly globalCap: number;
  /** 同時存活重型特效（area / beam / vortex / standalone burst）上限 */
  readonly heavyCap: number;
  /** 對手／Boss 施放時的額外密度倍率 */
  readonly opponentScale: number;
  /** 固定特效點光源池盞數（開局加入場景、全程常駐可見，避免 numPointLights 變動觸發 shader 重編譯） */
  readonly lightPoolSize: number;
}

const QUALITY_PROFILES: Readonly<Record<QualityLevel, QualityProfile>> = {
  low: { densityScale: 0.36, detailScale: 0.48, capScale: 0.45, globalCap: 14, heavyCap: 2, opponentScale: 0.55, lightPoolSize: 2 },
  medium: { densityScale: 0.68, detailScale: 0.80, capScale: 0.72, globalCap: 22, heavyCap: 4, opponentScale: 0.68, lightPoolSize: 3 },
  high: { densityScale: 1.0, detailScale: 1.0, capScale: 1.0, globalCap: 44, heavyCap: 8, opponentScale: 0.88, lightPoolSize: 4 },
};

function isHeavyVfx(id: VfxId, meta: VfxRegistryEntry): boolean {
  if (meta.category === 'area' || meta.category === 'beam' || meta.category === 'vortex') return true;
  return meta.category === 'burst' && id.startsWith('standalone/');
}

const UP = new Vector3(0, 1, 0);
const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Z = new Vector3(0, 0, 1);

/** 已釋放（回收）後的實例一律指向此孤立 group，避免舊引用移動到已被重用的特效 */
const DETACHED_GROUP = new Group();

/**
 * 一次生成的「票據」：包住池中的實體特效，只在本次生成仍存活時轉發呼叫。
 * 物件池會重用同一個實體特效；若技能程式仍持有舊票據（例如被併發上限淘汰後），
 * 對舊票據呼叫 hit()/stop()/改位置都會被安全忽略，不會干擾新一次施放。
 */
class VfxTicket implements VfxHandle {
  live = true;
  stoppedManually = false;
  realTime: boolean;

  constructor(readonly id: VfxId, readonly inner: VfxHandle, realTime: boolean) {
    this.realTime = realTime;
  }

  get group(): Group { return this.live ? this.inner.group : DETACHED_GROUP; }
  get phase(): VfxPhase { return this.live && !this.stoppedManually ? this.inner.phase : 'finished'; }
  get finished(): boolean { return !this.live || this.stoppedManually || this.inner.finished; }
  get elapsed(): number | undefined { return this.live ? this.inner.elapsed : undefined; }
  get duration(): number | undefined { return this.inner.duration; }

  update(dt: number): void { if (this.live && !this.stoppedManually) this.inner.update(dt); }
  seek(t: number): void { if (this.live) this.inner.seek?.(t); }
  reset(): void { if (this.live) { this.stoppedManually = false; this.inner.reset(); } }
  stop(): void {
    if (!this.live) return;
    // 部分 standalone 單次特效（如 dark-gravity-sphere、meteor-strike 等）未提供 stop()
    const maybeStop: unknown = this.inner.stop;
    if (typeof maybeStop === 'function') {
      (maybeStop as () => void).call(this.inner);
    } else {
      this.stoppedManually = true;
      this.inner.group.visible = false;
    }
  }
  /** 票據不擁有資源；釋放交由 VfxManager 回收入池 */
  dispose(): void { this.stop(); }
  hit(point?: Vector3, normal?: Vector3): void { if (this.live) this.inner.hit?.(point, normal); }
  setDirection(dir: Vector3, speed?: number): void { if (this.live) this.inner.setDirection?.(dir, speed); }
  setEndpoints(start: Vector3, end: Vector3): void { if (this.live) this.inner.setEndpoints?.(start, end); }
  setAim(worldPoint: Vector3): void { if (this.live) this.inner.setAim?.(worldPoint); }
  setProgress(progress: number): void { if (this.live) this.inner.setProgress?.(progress); }
  setCameraPosition(worldPos: Vector3): void { if (this.live) this.inner.setCameraPosition?.(worldPos); }
  setCamera(camera: Camera): void { if (this.live) this.inner.setCamera?.(camera); }
  setSweepPath(start: Vector3, end: Vector3): void { if (this.live) this.inner.setSweepPath?.(start, end); }
  shatterNow(): void { if (this.live) this.inner.shatterNow?.(); }
  setOptions(o: Partial<VfxOptions>): void { if (this.live) this.inner.setOptions(o); }
}

/**
 * 全域 00GameDevs 特效管理器：
 * - 按 VfxId 分池重用（reset() 重播，不反覆建構／銷毀）；
 * - 每個 ID 設併發上限，另設全域上限（低畫質更低），超額時淘汰最舊的非預警特效；
 * - 載入時 prewarm() 為每個 ID 編譯著色器並把實例留在池中，首次施放不卡；
 * - 絕不呼叫特效自帶的 fx.render()／發光管線，全部交由主 RenderPipeline（ACES + Bloom）統一渲染。
 */
export class VfxManager {
  readonly group = new Group();
  /** 技能特效統一場景光與遠景霧調色修補器（全部材質共用同一組 uniform 引用） */
  readonly sceneGrade = new VfxSceneGrade();
  /** 固定特效點光源池容器（永遠 visible = true，確保場景可見 PointLight 數全程固定） */
  private readonly lightPoolGroup = new Group();
  private readonly lightPool: PointLight[] = [];
  /** 每個特效實例已收集並隔離至 layer 31 的代理燈清單（涵蓋建構期與延遲建構之燈光） */
  private readonly handleProxyLights = new WeakMap<VfxHandle, Light[]>();
  /** 本幀代理燈候選暫存（零每幀配置） */
  private readonly lightCandidates: Light[] = [];
  private readonly lightCandidateIntensities: number[] = [];
  private activeProxyLightCount = 0;
  private readonly pools = new Map<VfxId, VfxHandle[]>();
  private readonly active: VfxTicket[] = [];
  private quality: QualityLevel = 'medium';
  private prewarmed = false;
  private readonly tmpDir = new Vector3();
  private readonly tmpNorm = new Vector3();
  private readonly tmpA = new Vector3();
  private readonly tmpB = new Vector3();
  private readonly tmpLightPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  /** 上一幀鏡頭世界位置（供 spawn 依距離衰減遠處特效密度，近鏡維持 100% 細節） */
  private readonly lastCamPos = new Vector3();
  private hasCamPos = false;

  constructor(initialQuality: QualityLevel = 'medium') {
    this.quality = initialQuality;
    this.group.name = 'vfxManager';
    this.lightPoolGroup.name = 'vfxLightPool';
    this.group.add(this.lightPoolGroup);
    this.ensureLightPoolSize(QUALITY_PROFILES[this.quality].lightPoolSize);
    for (const id of VFX_IDS) this.pools.set(id, []);
  }

  get activeCount(): number {
    return this.active.length;
  }

  /** 目前固定特效燈池的 PointLight 盞數 */
  get lightPoolSize(): number {
    return this.lightPool.length;
  }

  /** 上一幀所有活躍特效中有效亮度 > 0 的代理燈數量 */
  get activeProxyCount(): number {
    return this.activeProxyLightCount;
  }

  /** 套用畫質等級（density / detail 縮放、每 ID 與全域併發上限、燈池盞數） */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    this.ensureLightPoolSize(QUALITY_PROFILES[level].lightPoolSize);
  }

  /** 生成一個特效實例；回傳的票據在特效播完或被淘汰後自動失效 */
  spawn(id: VfxId, params: VfxSpawnParams): VfxHandle {
    const meta = VFX_LIBRARY[id];
    const inner = this.acquireHandle(id, meta);

    // 1) 重置變換（以世界座標放置；本 group 掛在場景根、無變換）
    const g = inner.group;
    g.position.copy(params.position);
    g.quaternion.identity();
    g.scale.setScalar(1);
    const groundFn: unknown = g.userData['setGroundY'];
    if (params.groundY !== undefined && typeof groundFn === 'function') {
      (groundFn as (y: number) => void)(params.groundY);
    }

    // 2) 重播並套用（品質縮放後的）參數
    inner.reset();
    inner.setOptions(this.buildOptions(meta, params));

    // 3) 朝向、彈體速度、光束兩端、掃射路徑
    this.applyOrientationAndMotion(id, meta, inner, params);

    // 4) 指定起始時間：跳到時間線某一刻（有 seek 用 seek，否則一次推進）
    if (params.startTime !== undefined && params.startTime > 0) {
      if (inner.seek) inner.seek(params.startTime);
      else inner.update(params.startTime / Math.max(0.25, params.speed ?? meta.defaultOptions.speed ?? 1));
    }
    // 部分特效（例如 meteor-strike）reset() 會重新建立材質：重播後要再修補一次，否則遊戲入面見到嘅係未調色版本（A6）
    this.sceneGrade.gradeObjectTree(inner.group);

    g.visible = true;
    if (g.parent !== this.group) this.group.add(g);
    this.harvestProxyLights(inner);

    const ticket = new VfxTicket(id, inner, params.realTime === true);
    this.active.push(ticket);
    return ticket;
  }

  /**
   * 每幀推進全部活躍特效，播完即回收入池；尾段同步活躍特效代理燈至固定燈池。
   * @param dt 遊戲時間（受慢動作影響）
   * @param realDt 真實時間（realTime 特效用）
   * @param camera 主鏡頭（餵給需要面向鏡頭的特效）
   * @param paused 展示模式凍結旗標：為 true 時完全跳過所有特效（含 realTime 特效）的時間推進與回收
   */
  update(dt: number, realDt: number, camera?: Camera, paused = false): void {
    if (!Number.isFinite(dt) || dt < 0) return;
    const camPos = camera ? this.tmpA.setFromMatrixPosition(camera.matrixWorld) : null;
    if (camPos) {
      this.lastCamPos.copy(camPos);
      this.hasCamPos = true;
    }
    if (paused) {
      // 展示模式凍結：僅同步鏡頭供朝向鏡頭的粒子維持正確投影，完全不呼叫 inner.update，令 realTime 與一般特效一齊定格
      for (let i = 0; i < this.active.length; i++) {
        const inner = this.active[i]!.inner;
        if (camera && inner.setCamera) inner.setCamera(camera);
        else if (camPos && inner.setCameraPosition) inner.setCameraPosition(camPos);
      }
      this.syncLightPool();
      return;
    }
    for (let i = this.active.length - 1; i >= 0; i--) {
      const t = this.active[i]!;
      const inner = t.inner;
      if (t.stoppedManually) {
        this.releaseAt(i);
        continue;
      }
      if (camera && inner.setCamera) inner.setCamera(camera);
      else if (camPos && inner.setCameraPosition) inner.setCameraPosition(camPos);
      inner.update(t.realTime ? realDt : dt);
      // 延遲建構嘅新材質（第一次 showFrame() 先建立）喺渲染前補修補；已修補材質由 WeakSet 直接跳過
      this.sceneGrade.gradeObjectTree(inner.group);
      // 捕捉延遲建構（例如 hellfire-pillar 首次 showFrame()）加入的新燈光，立即隔離至 layer 31
      this.harvestProxyLights(inner);
      if (inner.finished) this.releaseAt(i);
    }
    this.syncLightPool();
  }

  /**
   * 載入時預熱每個特效：
   * - 有自帶 prewarm() 者（meteor-strike、dark-lightning 等）在預設 render target 上呼叫；
   * - 其餘以 16×16 HalfFloatType 暫存 RenderTarget 於數個關鍵時間點各畫一次（連同強制全子網格可見），
   *   於真實 scene 光照／霧／陰影定義下強制完成 GLSL 編譯、PSO 連結與緩衝上傳；
   * - 實例保留在池中，首次施放直接重用。
   */
  async prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): Promise<void> {
    if (this.prewarmed) return;
    this.prewarmed = true;
    await this.prewarmIds(VFX_IDS, renderer, camera, scene);
  }

  /**
   * 針對指定特效 ID 清單進行深度多階段預熱（供 BossVfx 確保全部 Boss 招式與預警零首幀卡頓）。
   * 不改動現有生成／回收／併發邏輯，只借用池內實例編譯渲染後立即 reset 歸還。
   */
  async prewarmIds(
    ids: readonly VfxId[],
    renderer: WebGLRenderer,
    camera: Camera,
    scene: Scene,
    overrideTimes?: Partial<Record<VfxId, readonly number[]>>,
  ): Promise<void> {
    await this.prewarmBatches([{ ids, overrideTimes }], renderer, camera, scene);
  }

  /**
   * 多批特效一齊預熱（例如玩家特效＋Boss 特效各自唔同取樣時間）：
   * 全部批次先做階段一（只 compile），等一次驅動平行編譯完，再逐個做階段二渲染。
   * 每個特效之間讓出一格，令背景預熱期間標題畫面繼續流暢郁動
   */
  async prewarmBatches(
    batches: readonly PrewarmBatch[],
    renderer: WebGLRenderer,
    camera: Camera,
    scene: Scene,
  ): Promise<void> {
    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    const timings: [string, number, number][] = [];
    try {
      // 階段一：全部特效逐個時間點推進、只 compile 唔 render。compile 唔會等驅動，
      // 所以幾百個 shader 會一齊平行編譯（KHR_parallel_shader_compile）；之前邊 compile 邊 render，
      // 每次 render 都要等嗰個 shader 連結完，冇 cache 時開場要 20–30 秒
      for (const { ids, overrideTimes } of batches) for (const id of ids) {
        const meta = VFX_LIBRARY[id];
        const pool = this.pools.get(id)!;
        if (pool.length === 0) pool.push(this.createFreshHandle(meta));
        const handle = pool[pool.length - 1]!;
        const g = handle.group;
        camera.getWorldDirection(this.tmpDir);
        g.position.setFromMatrixPosition(camera.matrixWorld).addScaledVector(this.tmpDir, 8);
        g.quaternion.identity();
        g.visible = true;
        try {
          handle.reset();
          handle.setOptions(this.buildOptions(meta, { position: g.position }));
          this.harvestProxyLights(handle);
          const times = overrideTimes?.[id] ?? meta.prewarmTimes;
          this.prewarmWithScratchTarget(renderer, camera, scene, scratch, handle, meta, times, true);
        } catch (err) {
          console.warn(`[VfxManager] 平行編譯 ${id} 失敗，稍後逐個預熱時會補編譯`, err);
        }
        handle.reset();
        g.visible = false;
      }
      await waitAllProgramsReady(renderer);

      // 階段二：逐個特效真正渲染一次（shader 已經編譯好），完成 PSO 連結同緩衝上傳
      for (const { ids, overrideTimes } of batches) for (const id of ids) {
        await yieldFrame();
        const tStart = performance.now();
        const progBefore = renderer.info.programs?.length ?? 0;
        const meta = VFX_LIBRARY[id];
        const pool = this.pools.get(id)!;
        const handle = pool.pop() ?? this.createFreshHandle(meta);
        const g = handle.group;
        if (g.parent !== this.group) this.group.add(g);
        camera.getWorldDirection(this.tmpDir);
        g.position.setFromMatrixPosition(camera.matrixWorld).addScaledVector(this.tmpDir, 8);
        g.quaternion.identity();
        g.visible = true;
        try {
          handle.reset();
          handle.setOptions(this.buildOptions(meta, { position: g.position }));
          this.harvestProxyLights(handle);
          // 唔再呼叫特效自帶 prewarm()：佢哋規定喺「畫面」（render target = null）下 compile，
          // 但遊戲永遠經 EffectComposer 畫落 HalfFloat render target，畫面版本 shader 完全用唔着
          // （dark-lightning 一個就多編譯 437 個 program、冇 cache 時 10.5 秒）。
          // 暫存目標喺 prewarmTimes 多個時間點渲染已經覆蓋實際用到嘅版本
          const times = overrideTimes?.[id] ?? meta.prewarmTimes;
          this.prewarmWithScratchTarget(renderer, camera, scene, scratch, handle, meta, times);
        } catch (err) {
          console.warn(`[VfxManager] 預熱 ${id} 失敗，首次施放可能稍有卡頓`, err);
        }
        handle.reset();
        g.visible = false;
        pool.push(handle);
        timings.push([id, Math.round(performance.now() - tStart), (renderer.info.programs?.length ?? 0) - progBefore]);
      }
      if (new URLSearchParams(location.search).has('debug')) {
        // 除錯：列出最慢嘅預熱特效（毫秒、新增 program 數），用嚟追開場時間
        const slow = [...timings].sort((a, b) => b[1] - a[1]).slice(0, 15);
        console.info('[VfxPrewarmTiming]', JSON.stringify(slow));
      }
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      scratch.dispose();
    }
  }

  /** 清空全部活躍特效並歸還物件池（例如重開對戰），同時將燈池亮度歸零 */
  reset(): void {
    for (let i = this.active.length - 1; i >= 0; i--) this.releaseAt(i);
    this.activeProxyLightCount = 0;
    for (const light of this.lightPool) light.intensity = 0;
  }

  /** 釋放所有活躍與池內特效的幾何體、材質與貼圖 */
  dispose(): void {
    for (const t of this.active) {
      t.live = false;
      t.inner.dispose();
    }
    this.active.length = 0;
    for (const id of VFX_IDS) {
      const pool = this.pools.get(id)!;
      for (const h of pool) h.dispose();
      pool.length = 0;
    }
    for (const light of this.lightPool) light.dispose();
    this.lightPool.length = 0;
    this.lightPoolGroup.clear();
    this.group.removeFromParent();
    this.group.clear();
  }

  /**
   * GL3：預先多建幾個同款實例放入池（預熱只留一個）。命中附加層會同技能本身同一刻用同款特效，
   * 第一次要即場 new 第二、三個實例，實測命中嗰幀多 20–30 ms；開場建好就冇呢個卡頓。
   * 同一種特效共用 program，建立唔會多編譯。
   */
  reserve(id: VfxId, count: number): void {
    const meta = VFX_LIBRARY[id];
    const pool = this.pools.get(id)!;
    const want = Math.min(count, meta.maxConcurrent);
    while (pool.length < want) pool.push(this.createFreshHandle(meta));
  }

  private createFreshHandle(meta: VfxRegistryEntry): VfxHandle {
    const handle = meta.factory({ ...meta.defaultOptions });
    handle.group.visible = false;
    // 特效絕不投射陰影，避免無意義膨脹 shadow pass；並即時隔離任何內建燈光至 layer 31
    handle.group.traverse((o) => {
      o.castShadow = false;
    });
    this.harvestProxyLights(handle);
    // 喺編譯與預熱前一次性修補所有 ShaderMaterial（光向量／暖色光／描邊深紫／暗部提起／FogExp2 霧）
    this.sceneGrade.gradeObjectTree(handle.group);
    this.group.add(handle.group);
    return handle;
  }

  private acquireHandle(id: VfxId, meta: VfxRegistryEntry): VfxHandle {
    const profile = QUALITY_PROFILES[this.quality];
    const perIdCap = Math.max(1, Math.round(meta.maxConcurrent * profile.capScale));

    // 該 ID 已達併發上限：淘汰最舊的同 ID 實例（其舊票據隨即失效）
    let countForId = 0;
    for (const t of this.active) if (t.id === id) countForId++;
    if (countForId >= perIdCap) {
      const oldest = this.active.findIndex((t) => t.id === id);
      if (oldest >= 0) this.releaseAt(oldest);
    }

    // 重型特效併發上限：避免激戰期多個大招／柱體／旋渦同時疊加壓垮 M1
    if (isHeavyVfx(id, meta)) {
      let heavyCount = 0;
      for (const t of this.active) {
        if (isHeavyVfx(t.id, VFX_LIBRARY[t.id])) heavyCount++;
      }
      if (heavyCount >= profile.heavyCap) {
        const oldestHeavy = this.active.findIndex((t) => isHeavyVfx(t.id, VFX_LIBRARY[t.id]));
        if (oldestHeavy >= 0) this.releaseAt(oldestHeavy);
      }
    }

    // 全域上限：優先淘汰最舊的非預警特效（Boss 預警圈關乎玩法，不可先丟）
    if (this.active.length >= profile.globalCap) {
      let evict = this.active.findIndex((t) => VFX_LIBRARY[t.id].category !== 'indicator');
      if (evict < 0) evict = 0;
      this.releaseAt(evict);
    }

    const pool = this.pools.get(id)!;
    return pool.pop() ?? this.createFreshHandle(meta);
  }

  private releaseAt(index: number): void {
    const t = this.active[index]!;
    this.active.splice(index, 1);
    t.live = false;
    const meta = VFX_LIBRARY[t.id];
    const pool = this.pools.get(t.id)!;
    if (pool.length < meta.maxConcurrent) {
      t.inner.reset();
      t.inner.group.visible = false;
      pool.push(t.inner);
    } else {
      t.inner.dispose();
    }
  }

  private buildOptions(meta: VfxRegistryEntry, params: VfxSpawnParams): Partial<VfxOptions> {
    const profile = QUALITY_PROFILES[this.quality];
    const base = meta.defaultOptions;
    const opts: Partial<VfxOptions> = { ...base };

    if (params.color !== undefined) opts.color = params.color;
    if (params.size !== undefined) opts.size = params.size;
    if (params.speed !== undefined) opts.speed = params.speed;
    if (params.quantity !== undefined) opts.quantity = params.quantity;
    if (params.angleDeg !== undefined) opts.angleDeg = params.angleDeg;
    if (params.length !== undefined) opts.length = params.length;
    if (params.width !== undefined) opts.width = params.width;
    if (params.fillMode !== undefined) opts.fillMode = params.fillMode;
    if (params.warningDuration !== undefined) opts.warningDuration = params.warningDuration;
    if (params.progressMode !== undefined) opts.progressMode = params.progressMode;
    if (params.theme !== undefined) opts.theme = params.theme;
    if (params.duration !== undefined) opts.duration = params.duration;
    if (params.beamDuration !== undefined) opts.beamDuration = params.beamDuration;

    // 低／中畫質＋遠距＋對手施放：按比例降低粒子密度（density）與細節（detail），近鏡維持完整細節
    if (meta.supportsQualityScale) {
      const rawDensity = params.density ?? base.density ?? 0.5;
      const rawDetail = params.detail ?? base.detail ?? 1;
      let distScale = 1.0;
      if (this.hasCamPos) {
        const dist = params.position.distanceTo(this.lastCamPos);
        if (dist > 15) {
          distScale = dist >= 34 ? 0.48 : MathUtils.lerp(1.0, 0.48, (dist - 15) / 19);
        }
      }
      const oppScale = params.isOpponent || meta.owner === 'boss' ? profile.opponentScale : 1.0;
      opts.density = MathUtils.clamp(rawDensity * profile.densityScale * distScale * oppScale, 0.125, 1);
      opts.detail = MathUtils.clamp(rawDetail * profile.detailScale * Math.max(0.65, distScale), 0.25, 2);
    } else {
      if (params.density !== undefined) opts.density = params.density;
      if (params.detail !== undefined) opts.detail = params.detail;
    }
    return opts;
  }

  private applyOrientationAndMotion(
    id: VfxId,
    meta: VfxRegistryEntry,
    handle: VfxHandle,
    params: VfxSpawnParams,
  ): void {
    const g = handle.group;
    if (params.quaternion) {
      g.quaternion.copy(params.quaternion);
    } else if (params.rotation) {
      g.rotation.copy(params.rotation);
    } else if (params.normal && params.normal.lengthSq() > 1e-6) {
      // 表面法線：把特效本地 +Y 對齊命中面法線（冰柱插牆、地面裂紋）
      setQuatFromUp(g.quaternion, this.tmpNorm.copy(params.normal).normalize());
    }

    if (params.direction && params.direction.lengthSq() > 1e-6) {
      this.tmpDir.copy(params.direction).normalize();
      if (meta.category === 'projectile' && handle.setDirection) {
        // 彈體：特效自己按 travelSpeed 前進；碰撞由我們的程式判定後呼叫 hit()
        handle.setDirection(this.tmpDir, params.travelSpeed ?? 0);
      } else if (!params.quaternion && !params.rotation && !params.normal) {
        // 地面類特效：只取水平朝向，旋轉本地前方軸（+X 或 +Z）對準 direction
        const localFwd = id === 'standalone/ice-pillar-skill' || id === 'standalone/hellfire-pillar' ? AXIS_Z : AXIS_X;
        this.tmpDir.y = 0;
        if (this.tmpDir.lengthSq() > 1e-6) {
          this.tmpDir.normalize();
          this.tmpQuat.setFromUnitVectors(localFwd, this.tmpDir);
          g.quaternion.copy(this.tmpQuat);
        }
      }
    }

    // 掃射路徑會重啟時間線，必須在 startTime 跳轉之前設定
    if (params.sweepPath && handle.setSweepPath) {
      handle.setSweepPath(params.sweepPath[0], params.sweepPath[1]);
    }

    // 光束兩端：世界座標 → 特效 group 本地座標
    if (params.endpoints && handle.setEndpoints) {
      g.updateMatrixWorld(true);
      const a = g.worldToLocal(this.tmpA.copy(params.endpoints[0]));
      const b = g.worldToLocal(this.tmpB.copy(params.endpoints[1]));
      handle.setEndpoints(a, b);
    }
  }

  private prewarmWithScratchTarget(
    renderer: WebGLRenderer,
    camera: Camera,
    scene: Scene,
    scratch: WebGLRenderTarget,
    handle: VfxHandle,
    meta: VfxRegistryEntry,
    times: readonly number[],
    compileOnly = false,
  ): void {
    const culledSet = new Set<Object3D>();
    const disableCulling = (): void => {
      handle.group.traverse((obj) => {
        if (obj.frustumCulled) {
          culledSet.add(obj);
          obj.frustumCulled = false;
        }
      });
    };
    const camPos = this.tmpA.setFromMatrixPosition(camera.matrixWorld);
    try {
      renderer.xr.enabled = false;
      // 保留 shadowMap.enabled 令材質 shader define 與正式畫面一致，關閉 autoUpdate 避免重繪陰影圖
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(scratch);
      renderer.autoClear = true;
      let prevT = 0;
      for (const t of times) {
        if (handle.seek) handle.seek(t);
        else handle.update(Math.max(0.016, (t - prevT) / Math.max(0.25, meta.defaultOptions.speed ?? 1)));
        prevT = t;
        if (handle.setCamera) handle.setCamera(camera);
        else if (handle.setCameraPosition) handle.setCameraPosition(camPos);
        // 每次推進後重掃子樹，捕捉延遲建構（hellfire-pillar／dark-pillar-burst／colorful-big-explosion 等）的新網格與燈光
        this.harvestProxyLights(handle);
        this.sceneGrade.gradeObjectTree(handle.group);
        disableCulling();
        handle.group.updateWorldMatrix(true, true);
        renderer.compile(handle.group, camera, scene);
        if (!compileOnly) renderer.render(scene, camera);
      }

      // 額外強制全子網格、材質、InstancedBufferGeometry 與 drawRange 可見一次：
      // 確保 magma-fissure 等延遲粒子、閃光與收尾侵蝕層全部完成 GPU 管線連結
      const savedVis: [Object3D, boolean][] = [];
      const savedCounts: [InstancedMesh, number][] = [];
      const savedMatVis: [Material, boolean][] = [];
      const savedInstGeoCounts: [InstancedBufferGeometry, number][] = [];
      const savedDrawRanges: [BufferGeometry, number, number][] = [];
      handle.group.traverse((obj) => {
        if (!obj.visible) {
          savedVis.push([obj, false]);
          obj.visible = true;
        }
        if (obj instanceof InstancedMesh && obj.count === 0) {
          savedCounts.push([obj, 0]);
          obj.count = 1;
        }
        if (obj instanceof Mesh || obj instanceof Points || obj instanceof Line) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !m.visible) {
              savedMatVis.push([m, false]);
              m.visible = true;
            }
          }
          const geo = obj.geometry;
          if (geo instanceof InstancedBufferGeometry && geo.instanceCount === 0) {
            savedInstGeoCounts.push([geo, 0]);
            geo.instanceCount = 1;
          }
          if (geo && geo.drawRange.count === 0) {
            savedDrawRanges.push([geo, geo.drawRange.start, 0]);
            geo.setDrawRange(0, Infinity);
          }
        }
      });
      this.harvestProxyLights(handle);
      this.sceneGrade.gradeObjectTree(handle.group);
      disableCulling();
      handle.group.updateWorldMatrix(true, true);
      renderer.compile(handle.group, camera, scene);
      if (!compileOnly) renderer.render(scene, camera);
      for (const [geo, start, count] of savedDrawRanges) geo.setDrawRange(start, count);
      for (const [geo, count] of savedInstGeoCounts) geo.instanceCount = count;
      for (const [m, vis] of savedMatVis) m.visible = vis;
      for (const [inst, count] of savedCounts) inst.count = count;
      for (const [obj, vis] of savedVis) obj.visible = vis;
    } finally {
      for (const obj of culledSet) obj.frustumCulled = true;
      renderer.setRenderTarget(null);
    }
  }

  /**
   * 調整固定特效點光源池的盞數（low=2 / medium=3 / high=4）：
   * 燈池內全部 PointLight 永遠 visible = true、castShadow = false，閒置時 intensity = 0。
   */
  private ensureLightPoolSize(targetCount: number): void {
    while (this.lightPool.length < targetCount) {
      const idx = this.lightPool.length;
      const light = new PointLight(0xffffff, 0, 24, 2);
      light.name = `vfxPoolLight_${idx}`;
      light.castShadow = false;
      light.visible = true;
      this.lightPool.push(light);
      this.lightPoolGroup.add(light);
    }
    while (this.lightPool.length > targetCount) {
      const removed = this.lightPool.pop()!;
      this.lightPoolGroup.remove(removed);
      removed.dispose();
    }
  }

  /**
   * 掃描特效實例 group 內的所有 Light，將其隔離至 layer 31（避免 three.js 收集燈光導致可見燈數變化），
   * 並登記為代理燈供每幀同步至固定燈池；絕不改動 src/vfx/lib/** 原碼。
   */
  private harvestProxyLights(handle: VfxHandle): Light[] {
    let list = this.handleProxyLights.get(handle);
    if (!list) {
      list = [];
      this.handleProxyLights.set(handle, list);
    }
    handle.group.traverse((obj) => {
      if (!(obj instanceof Light)) return;
      obj.layers.set(PROXY_LIGHT_LAYER);
      obj.castShadow = false;
      if (!list.includes(obj)) list.push(obj);
    });
    return list;
  }

  /** 每幀挑出所有活躍特效中 intensity 最大的 N 盞代理燈，將世界座標、顏色與衰減抄入固定燈池 */
  private syncLightPool(): void {
    const candidates = this.lightCandidates;
    const intensities = this.lightCandidateIntensities;
    let count = 0;

    for (let i = 0; i < this.active.length; i++) {
      const t = this.active[i]!;
      if (t.stoppedManually || !t.inner.group.visible) continue;
      const proxies = this.handleProxyLights.get(t.inner);
      if (!proxies || proxies.length === 0) continue;
      t.inner.group.updateMatrixWorld(true);
      for (let j = 0; j < proxies.length; j++) {
        const light = proxies[j]!;
        if (light.intensity <= 1e-4 || !isVisibleWithin(light, t.inner.group)) continue;
        candidates[count] = light;
        intensities[count] = light.intensity;
        count++;
      }
    }
    this.activeProxyLightCount = count;

    const poolCount = this.lightPool.length;
    for (let slot = 0; slot < poolCount; slot++) {
      const dst = this.lightPool[slot]!;
      dst.visible = true;
      if (slot >= count) {
        dst.intensity = 0;
        continue;
      }
      // 局部選擇排序取第 slot 亮的代理燈（N ≤ 4，零配置）
      let best = slot;
      let bestVal = intensities[slot]!;
      for (let k = slot + 1; k < count; k++) {
        const val = intensities[k]!;
        if (val > bestVal) {
          bestVal = val;
          best = k;
        }
      }
      if (best !== slot) {
        const tmpL = candidates[slot]!;
        candidates[slot] = candidates[best]!;
        candidates[best] = tmpL;
        intensities[best] = intensities[slot]!;
        intensities[slot] = bestVal;
      }
      const src = candidates[slot]!;
      src.getWorldPosition(this.tmpLightPos);
      dst.position.copy(this.tmpLightPos);
      dst.color.copy(src.color);
      dst.intensity = bestVal;
      if (src instanceof PointLight || src instanceof SpotLight) {
        dst.distance = src.distance;
        dst.decay = src.decay;
      } else {
        dst.distance = 24;
        dst.decay = 2;
      }
    }
    candidates.length = 0;
    intensities.length = 0;
  }
}

/** 檢查物件自自身向上至 stopRoot（含）是否全段 visible = true */
function isVisibleWithin(obj: Object3D, stopRoot: Object3D): boolean {
  let cur: Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    if (cur === stopRoot) return true;
    cur = cur.parent;
  }
  return true;
}

/** 把 +Y 軸轉到目標法線（處理法線近乎朝下的奇異點） */
function setQuatFromUp(out: Quaternion, normal: Vector3): void {
  if (normal.y < -0.999) out.setFromAxisAngle(AXIS_X, Math.PI);
  else out.setFromUnitVectors(UP, normal);
}

/** 一批要預熱嘅特效，overrideTimes 可以覆蓋各特效嘅取樣時間 */
export interface PrewarmBatch {
  readonly ids: readonly VfxId[];
  readonly overrideTimes?: Partial<Record<VfxId, readonly number[]>> | undefined;
}

/** 讓出一格俾 requestAnimationFrame（背景預熱時保持畫面流暢） */
function yieldFrame(): Promise<void> {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

/** three.js WebGLProgram 執行期提供嘅 isReady()（@types/three 未宣告） */
interface ReadyCheckProgram {
  isReady?: () => boolean;
}

/**
 * 等 renderer 入面全部 shader program 編譯完（用 KHR_parallel_shader_compile 非阻塞查詢），
 * 每 10 ms 查一次，最多等 30 秒；冇擴充功能時 isReady() 會直接當完成
 */
export async function waitAllProgramsReady(renderer: WebGLRenderer, timeoutMs = 30000): Promise<void> {
  const start = performance.now();
  for (;;) {
    const programs = (renderer.info.programs ?? []) as unknown as readonly ReadyCheckProgram[];
    let pending = 0;
    for (const p of programs) if (p.isReady && !p.isReady()) pending++;
    if (pending === 0 || performance.now() - start > timeoutMs) return;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
  }
}
