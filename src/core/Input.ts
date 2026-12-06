import type { GameBus } from './Events';

/** 遊戲動作（與實體按鍵解耦，方便日後改鍵） */
export type Action =
  | 'moveForward' | 'moveBack' | 'moveLeft' | 'moveRight'
  | 'sprint' | 'dodge' | 'light' | 'heavy'
  | 'skill1' | 'skill2' | 'skill3' | 'skill4'
  | 'weapon1' | 'weapon2' | 'weapon3' | 'weaponNext' | 'weaponPrev'
  | 'lockOn' | 'pause';

/** 鍵盤對應（KeyboardEvent.code，與鍵盤佈局無關） */
const KEY_MAP: Readonly<Record<string, Action>> = {
  KeyW: 'moveForward', ArrowUp: 'moveForward',
  KeyS: 'moveBack', ArrowDown: 'moveBack',
  KeyA: 'moveLeft', ArrowLeft: 'moveLeft',
  KeyD: 'moveRight', ArrowRight: 'moveRight',
  ShiftLeft: 'sprint', ShiftRight: 'sprint',
  Space: 'dodge',
  KeyJ: 'light', KeyK: 'heavy',
  KeyQ: 'skill1', KeyE: 'skill2', KeyR: 'skill3', KeyF: 'skill4',
  Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3',
  Tab: 'lockOn',
  KeyP: 'pause',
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
  /** 外部提供的真實時間來源 */
  private now: () => number = () => performance.now() / 1000;
  /** 反引號（除錯面板）的回呼；與遊戲動作分開，暫停時也能用 */
  onDebugToggle: (() => void) | null = null;
  /** Esc / P 的回呼 */
  onPauseKey: (() => void) | null = null;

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
    // 觸控板雙指按 = 右鍵；遊戲中不顯示右鍵選單
    target.addEventListener('contextmenu', (e) => e.preventDefault());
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

  get isPointerLocked(): boolean {
    return this.locked;
  }

  /**
   * 請求 Pointer Lock。必須在使用者手勢（click）內呼叫。
   * Chrome 在 Esc 解鎖後約 1 秒內會拒絕再次鎖定，因此回傳是否成功，由 UI 提示玩家再點一次。
   */
  async requestPointerLock(): Promise<boolean> {
    if (document.pointerLockElement === this.target) return true;
    try {
      // Chrome 回傳 Promise；Safari 回傳 undefined
      const r: unknown = this.target.requestPointerLock();
      if (r instanceof Promise) await r;
      return true;
    } catch {
      return false;
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  isDown(a: Action): boolean {
    return this.enabled && this.down.has(a);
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
    if (!this.enabled) return;
    this.buffer.push({ action, time: this.now() });
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    // macOS：按著 Cmd 時其他鍵不會送出 keyup，必須清空狀態避免「卡鍵」
    if (e.metaKey || e.code === 'MetaLeft' || e.code === 'MetaRight') {
      this.releaseAll();
      return;
    }
    if (PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    if (e.code === 'Backquote') {
      if (!e.repeat) this.onDebugToggle?.();
      return;
    }
    if (e.code === 'Escape' || e.code === 'KeyP') {
      // Pointer Lock 中按 Esc 由瀏覽器解鎖，經 pointerlockchange 處理；這裡處理未鎖定時的情況
      if (!e.repeat && e.code === 'KeyP') this.onPauseKey?.();
      if (!e.repeat && e.code === 'Escape' && !this.locked) this.onPauseKey?.();
      return;
    }
    this.downCodes.add(e.code);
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
    if (!this.locked || !this.enabled) return;
    const clamp = (v: number): number => Math.max(-MAX_MOVEMENT_PER_EVENT, Math.min(MAX_MOVEMENT_PER_EVENT, v));
    this.lookX += clamp(e.movementX);
    this.lookY += clamp(e.movementY);
  };

  private buttonAction(e: PointerEvent): Action | null {
    if (e.button === 0) return e.ctrlKey ? 'heavy' : 'light'; // macOS 上 Ctrl+單擊 = 右鍵
    if (e.button === 2) return 'heavy';
    return null; // 不使用中鍵
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (!this.locked) return;
    const a = this.buttonAction(e);
    if (!a || !this.enabled) return;
    this.down.add(a);
    this.push(a);
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 0) {
      this.down.delete('light');
      this.down.delete('heavy');
    } else if (e.button === 2) this.down.delete('heavy');
  };

  /**
   * 滾輪切換武器（防抖）：
   * 觸控板慣性會在手指離開後仍持續送出滾輪事件。
   * 觸發一次後進入鎖定，直到「連續 WHEEL_QUIET_MS 毫秒沒有任何滾輪事件」才解鎖，
   * 因此一次滑動只會切換一把武器。
   */
  private readonly handleWheel = (e: WheelEvent): void => {
    if (!this.locked || !this.enabled) return;
    const t = performance.now();
    if (t < this.wheelLockedUntil) {
      this.wheelLockedUntil = t + WHEEL_QUIET_MS;
      return;
    }
    // deltaMode 1 = 行，換算成像素
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.wheelAccum += dy;
    if (Math.abs(this.wheelAccum) >= WHEEL_THRESHOLD) {
      this.push(this.wheelAccum > 0 ? 'weaponNext' : 'weaponPrev');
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
    window.removeEventListener('wheel', this.handleWheel);
  }
}
