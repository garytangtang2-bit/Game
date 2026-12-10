import type { GameBus } from './Events';

/** 遊戲動作（與實體按鍵解耦，禁用 Cmd／Ctrl 組合鍵與滑鼠中鍵） */
export type Action =
  | 'moveForward' | 'moveBack' | 'moveLeft' | 'moveRight'
  | 'dash' | 'jump' | 'descend' | 'light' | 'heavy'
  | 'skillPrev' | 'skillNext' | 'ultimate'
  | 'slot1' | 'slot2' | 'slot3' | 'slot4' | 'slot5'
  | 'pause';

/** 鍵盤對應（KeyboardEvent.code，與鍵盤佈局無關） */
const KEY_MAP: Readonly<Record<string, Action>> = {
  KeyW: 'moveForward', ArrowUp: 'moveForward',
  KeyS: 'moveBack', ArrowDown: 'moveBack',
  KeyA: 'moveLeft', ArrowLeft: 'moveLeft',
  KeyD: 'moveRight', ArrowRight: 'moveRight',
  ShiftLeft: 'dash', ShiftRight: 'dash',
  Space: 'jump',
  KeyC: 'descend',
  KeyJ: 'light', KeyK: 'heavy',
  KeyQ: 'skillPrev', KeyE: 'skillNext', KeyF: 'ultimate',
  Digit1: 'slot1', Digit2: 'slot2', Digit3: 'slot3', Digit4: 'slot4', Digit5: 'slot5',
};

/** 會被瀏覽器預設行為搶走的鍵：攔截之 */
const PREVENT_DEFAULT = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backquote']);

interface PressRecord {
  action: Action;
  /** 按下時的真實時間（秒） */
  time: number;
}

/** 輸入緩衝的最長保留時間；實際緩衝窗口由各系統指定（普攻 0.2 秒） */
const BUFFER_KEEP = 0.5;
/** 單次 mousemove 事件的最大位移：過濾 Chrome 偶發的巨大跳動 */
const MAX_MOVEMENT_PER_EVENT = 300;
/** 滾輪觸發門檻與靜默時間（觸控板慣性會持續發送事件） */
const WHEEL_THRESHOLD = 40;
const WHEEL_QUIET_MS = 220;

/**
 * 輸入系統。
 *  - 狀態查詢：isDown(action)
 *  - 邊緣觸發：consumePress(action, window) —— 從緩衝中取出 window 秒內最近一次按下，取出後即移除。
 *    固定步長下 0–3 次 fixedUpdate 都不會漏掉或重複處理按鍵。
 *  - 鏡頭：consumeLook() 取得累積的滑鼠位移
 *  - 禁用 Cmd 組合鍵：按著 Cmd 時一律不處理，交給瀏覽器
 */
export class Input {
  private readonly down = new Set<Action>();
  private readonly downCodes = new Set<string>();
  private readonly buffer: PressRecord[] = [];
  private lookX = 0;
  private lookY = 0;
  private wheelAccum = 0;
  private wheelLockedUntil = 0;
  private locked = false;
  private enabled = false;
  /**
   * 大招運鏡鎖（T14c）：與 enabled 分開，暫停／繼續（setEnabled）唔會意外解鎖。
   * 鎖定期間移動、瞄準、攻擊、選招全部無效；Esc／P 暫停同反引號除錯面板照常可用。
   */
  private cinematicLock = false;
  /** 展示模式輸入旗標：啟用時滑鼠與 WASD／Space／C／Shift 交由自由鏡頭讀取，不送出任何遊戲動作 */
  private photoMode = false;
  /** ?debug 下 Pointer Lock 不可用時的備援開關（允許在畫布上直接點按與滾輪） */
  debugFallback = false;
  /** 外部提供的真實時間來源 */
  private now: () => number = () => performance.now() / 1000;
  /** 反引號（除錯面板）的回呼；與遊戲動作分開，暫停時也能用 */
  onDebugToggle: (() => void) | null = null;
  /** Esc 暫停／退出展示模式的回呼 */
  onPauseKey: (() => void) | null = null;
  /** P 鍵進入／退出展示模式的回呼（獨立於 Esc 暫停選單） */
  onPhotoToggle: (() => void) | null = null;
  /** H 鍵操作提示／展示模式 HUD 切換回呼 */
  onHelpToggle: (() => void) | null = null;

  constructor(private readonly target: HTMLElement, private readonly bus: GameBus) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.releaseAll);
    document.addEventListener('visibilitychange', this.releaseAll);
    document.addEventListener('pointerlockchange', this.handleLockChange);
    document.addEventListener('pointerlockerror', this.handleLockError);
    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('pointerdown', this.handlePointerDown);
    document.addEventListener('pointerup', this.handlePointerUp);
    // 觸控板雙指按 = 右鍵；遊戲畫布與鎖定狀態一律不彈出瀏覽器右鍵選單
    target.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('wheel', this.handleWheel, { passive: true });
  }

  setClock(now: () => number): void {
    this.now = now;
  }

  /** 是否接受遊戲動作輸入（暫停或選單時關閉） */
  setEnabled(v: boolean): void {
    this.enabled = v;
    if (!v) {
      this.down.clear();
      this.buffer.length = 0;
      this.lookX = this.lookY = 0;
    } else {
      // 恢復時重建仍按著的鍵（例如暫停中一直按著 W）
      for (const code of this.downCodes) {
        const a = KEY_MAP[code];
        if (a) this.down.add(a);
      }
    }
  }

  /**
   * 開／關大招運鏡輸入鎖。開鎖時清空按鍵緩衝同累積鏡頭位移；
   * 鎖定期間 down 集合照常追蹤實體按鍵，解鎖後仍按住嘅鍵（例如 W）即時恢復，唔使重按。
   */
  setCinematicLock(v: boolean): void {
    if (this.cinematicLock === v) return;
    this.cinematicLock = v;
    this.buffer.length = 0;
    this.lookX = this.lookY = 0;
    this.wheelAccum = 0;
  }

  get isCinematicLocked(): boolean {
    return this.cinematicLock;
  }

  /** 開／關展示模式輸入：清空累積位移與緩衝，避免進出展示模式時殘留鏡頭跳動或誤觸技能 */
  setPhotoMode(v: boolean): void {
    if (this.photoMode === v) return;
    this.photoMode = v;
    this.buffer.length = 0;
    this.lookX = this.lookY = 0;
    this.wheelAccum = 0;
  }

  /** 直接查詢實體按鍵碼（供展示模式自由鏡頭讀取 WASD／Space／C／Shift，不受遊戲暫停與運鏡鎖影響） */
  isCodeDown(code: string): boolean {
    return this.downCodes.has(code);
  }

  get isPointerLocked(): boolean {
    return this.locked;
  }

  /**
   * 請求 Pointer Lock。必須在使用者手勢（click）內呼叫。
   * Chrome 在 Esc 解鎖後約 1 秒內會拒絕再次鎖定，因此回傳是否成功，由 UI 提示玩家再點一次。
   */
  async requestPointerLock(): Promise<boolean> {
    if (document.pointerLockElement === this.target) {
      this.locked = true;
      return true;
    }
    if (typeof this.target.requestPointerLock !== 'function') return false;
    try {
      // Chrome／Firefox 回傳 Promise；Safari 回傳 undefined
      const r: unknown = this.target.requestPointerLock();
      if (r instanceof Promise) {
        await r;
        const ok = document.pointerLockElement === this.target;
        if (ok) this.locked = true;
        return ok;
      }
      return true;
    } catch {
      return false;
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  isDown(a: Action): boolean {
    return this.enabled && !this.cinematicLock && this.down.has(a);
  }

  /** 取出 windowSec 秒內最近一次按下 a 的記錄（並移除），沒有則回傳 false */
  consumePress(a: Action, windowSec = 0.2): boolean {
    const t = this.now();
    for (let i = this.buffer.length - 1; i >= 0; i--) {
      const r = this.buffer[i];
      if (!r || r.action !== a) continue;
      if (t - r.time <= windowSec) {
        this.buffer.splice(i, 1);
        return true;
      }
      break;
    }
    return false;
  }

  /** 查看但不移除 */
  peekPress(a: Action, windowSec = 0.2): boolean {
    const t = this.now();
    for (let i = this.buffer.length - 1; i >= 0; i--) {
      const r = this.buffer[i];
      if (r && r.action === a) return t - r.time <= windowSec;
    }
    return false;
  }

  /** 取得並清空累積的鏡頭位移（像素） */
  consumeLook(out: { x: number; y: number }): void {
    out.x = this.lookX;
    out.y = this.lookY;
    this.lookX = this.lookY = 0;
  }

  /** 每幀尾呼叫：清除過期緩衝 */
  endFrame(): void {
    const t = this.now();
    let n = 0;
    while (n < this.buffer.length && t - (this.buffer[n]?.time ?? t) > BUFFER_KEEP) n++;
    if (n > 0) this.buffer.splice(0, n);
  }

  private push(action: Action): void {
    if (!this.enabled || this.cinematicLock) return;
    this.buffer.push({ action, time: this.now() });
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    // 禁用任何 Cmd 或 Ctrl 組合鍵：避免與瀏覽器／系統快捷鍵衝突並防 macOS 卡鍵
    if (
      e.metaKey || e.ctrlKey
      || e.code === 'MetaLeft' || e.code === 'MetaRight'
      || e.code === 'ControlLeft' || e.code === 'ControlRight'
    ) {
      if (e.metaKey || e.code === 'MetaLeft' || e.code === 'MetaRight') this.releaseAll();
      return;
    }
    if (PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    if (e.code === 'Backquote') {
      if (!e.repeat) this.onDebugToggle?.();
      return;
    }
    if (e.code === 'KeyH') {
      if (!e.repeat && (this.photoMode || (this.enabled && !this.cinematicLock))) this.onHelpToggle?.();
      return;
    }
    if (e.code === 'KeyP') {
      if (!e.repeat) this.onPhotoToggle?.();
      return;
    }
    if (e.code === 'Escape') {
      // Pointer Lock 中按 Esc 由瀏覽器解鎖，經 pointerlockchange 處理；這裡處理未鎖定時的情況
      if (!e.repeat && !this.locked) this.onPauseKey?.();
      return;
    }
    this.downCodes.add(e.code);
    if (this.photoMode) return;
    const a = KEY_MAP[e.code];
    if (!a || !this.enabled) return;
    this.down.add(a);
    if (!e.repeat) this.push(a);
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.downCodes.delete(e.code);
    const a = KEY_MAP[e.code];
    if (!a) return;
    // 同一動作可能對應多個鍵（W 與 ↑），只有全部放開才算放開
    for (const code of this.downCodes) if (KEY_MAP[code] === a) return;
    this.down.delete(a);
  };

  private readonly releaseAll = (): void => {
    this.downCodes.clear();
    this.down.clear();
  };

  private readonly handleLockChange = (): void => {
    const locked = document.pointerLockElement === this.target;
    if (locked === this.locked) return;
    this.locked = locked;
    if (!locked) {
      this.down.delete('light');
      this.down.delete('heavy');
    }
    this.bus.emit('pointerlock:changed', { locked });
  };

  private readonly handleLockError = (): void => {
    this.bus.emit('pointerlock:changed', { locked: false });
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.locked) return;
    if (!this.photoMode && (!this.enabled || this.cinematicLock)) return;
    const clamp = (v: number): number => Math.max(-MAX_MOVEMENT_PER_EVENT, Math.min(MAX_MOVEMENT_PER_EVENT, v));
    this.lookX += clamp(e.movementX);
    this.lookY += clamp(e.movementY);
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private buttonAction(e: PointerEvent): Action | null {
    // 左鍵普攻、右鍵（含 Mac 觸控板雙指點按 button === 2）施放技能；不使用中鍵與 Ctrl 組合鍵
    if (e.button === 0) return 'light';
    if (e.button === 2) return 'heavy';
    return null;
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    const canFire = this.locked || (this.debugFallback && e.target === this.target);
    if (!canFire) return;
    const a = this.buttonAction(e);
    if (!a || !this.enabled) return;
    this.down.add(a);
    this.push(a);
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 0) this.down.delete('light');
    else if (e.button === 2) this.down.delete('heavy');
  };

  /**
   * 滾輪切換技能（防抖）：
   * 觸控板慣性會在手指離開後仍持續送出滾輪事件。
   * 觸發一次後進入鎖定，直到連續 WHEEL_QUIET_MS 毫秒沒有任何滾輪事件才解鎖，
   * 因此一次滑動只會切換一個技能。
   */
  private readonly handleWheel = (e: WheelEvent): void => {
    const canWheel = this.locked || (this.debugFallback && e.target === this.target);
    if (!canWheel || !this.enabled || this.cinematicLock) return;
    const t = performance.now();
    if (t < this.wheelLockedUntil) {
      this.wheelLockedUntil = t + WHEEL_QUIET_MS;
      return;
    }
    // deltaMode 1 = 行，換算成像素
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.wheelAccum += dy;
    if (Math.abs(this.wheelAccum) >= WHEEL_THRESHOLD) {
      this.push(this.wheelAccum > 0 ? 'skillNext' : 'skillPrev');
      this.wheelAccum = 0;
      this.wheelLockedUntil = t + WHEEL_QUIET_MS;
    }
  };

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.releaseAll);
    document.removeEventListener('visibilitychange', this.releaseAll);
    document.removeEventListener('pointerlockchange', this.handleLockChange);
    document.removeEventListener('pointerlockerror', this.handleLockError);
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('pointerdown', this.handlePointerDown);
    document.removeEventListener('pointerup', this.handlePointerUp);
    this.target.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('wheel', this.handleWheel);
  }
}
