import type { QualityLevel } from '../render/Quality';

/** 玩家可調整的設定（localStorage 保存，非遊戲存檔） */
export interface Settings {
  quality: QualityLevel;
  /** 滑鼠靈敏度倍率，1 = 預設 */
  sensitivity: number;
  invertY: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  /** 全部聲音靜音（保留各音量滑桿數值） */
  muted: boolean;
  /** 鏡頭震動強度 0..1，0 = 關閉 */
  cameraShake: number;
  /** Boss 攻擊的地面預警提示 */
  telegraphs: boolean;
  difficulty: 'easy' | 'normal';
  /** 動態解析度 */
  dynamicResolution: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  // Gary 12-10：「畫質似 144p，要將畫質預設校做高」→ 預設高畫質（像素比上限 1.75、SMAA、2048 陰影）
  quality: 'high',
  sensitivity: 1,
  invertY: false,
  masterVolume: 0.8,
  musicVolume: 0.6,
  sfxVolume: 0.8,
  muted: false,
  cameraShake: 1,
  telegraphs: true,
  difficulty: 'normal',
  // Gary 12-10：飛遠／望到成個場景時幀率跌，動態解像度會將渲染比例降到 0.65 倍 → 成個畫面變糊。預設關閉，畫質優先
  dynamicResolution: false,
};

// v2（12-10）：預設改高畫質＋關動態解像度；舊 v1 存檔可能鎖住「中」畫質，所以換新鍵令新預設生效
const STORAGE_KEY = 'mzjy.settings.v2';

/** 從 localStorage 讀取，逐欄位驗證型別，壞資料一律回退預設值 */
export function loadSettings(): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return s;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return s;
    const p = parsed as Record<string, unknown>;
    if (p.quality === 'low' || p.quality === 'medium' || p.quality === 'high') s.quality = p.quality;
    if (p.difficulty === 'easy' || p.difficulty === 'normal') s.difficulty = p.difficulty;
    const num = (k: keyof Settings, min: number, max: number): void => {
      const v = p[k];
      if (typeof v === 'number' && Number.isFinite(v)) (s[k] as number) = Math.min(max, Math.max(min, v));
    };
    num('sensitivity', 0.2, 3);
    num('masterVolume', 0, 1);
    num('musicVolume', 0, 1);
    num('sfxVolume', 0, 1);
    num('cameraShake', 0, 1);
    for (const k of ['invertY', 'telegraphs', 'dynamicResolution', 'muted'] as const) {
      const v = p[k];
      if (typeof v === 'boolean') s[k] = v;
    }
  } catch {
    // localStorage 被停用（例如 Safari 私密瀏覽的舊版本）：使用預設值
  }
  return s;
}

export function saveSettings(s: Readonly<Settings>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // 無法保存時忽略，不影響遊戲
  }
}
