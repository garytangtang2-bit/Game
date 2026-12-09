import type { ElementId } from '../skills/types';
import { BASIC_ATTACK_SVG, BASIC_CHARGED_SVG, buildBasicAttackSvg } from './icons/basicIcons';
import { FIRE_TORNADO_SVG, GLACIER_SPIKE_SVG, LIGHTNING_DRAGON_SVG } from './icons/skillIconsA';
import { METEOR_FALL_SVG, ULTIMATE_STARBLADE_SVG, WIND_CYCLONE_SVG } from './icons/skillIconsB';

export { BASIC_ATTACK_SVG, BASIC_CHARGED_SVG, buildBasicAttackSvg };
/** 長按蓄力普攻圖示對應表別名（供蓄力功能直接引用） */
export const basicCharged = BASIC_CHARGED_SVG;

/** 紅／紫兜帽法師頭像 SVG（對照目標圖左上紅兜帽、右上紫兜帽） */
export function hoodPortraitSvg(variant: 'player' | 'opponent'): string {
  const c1 = variant === 'player' ? '#ff6a2b' : '#b76dff';
  const c2 = variant === 'player' ? '#8c141c' : '#3a1a78';
  const eye = variant === 'player' ? '#ffd97a' : '#8ef2ff';
  return `<svg viewBox="0 0 64 64" class="hud-svg" aria-hidden="true">
    <defs><linearGradient id="hd-${variant}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </linearGradient></defs>
    <path d="M32 6 L52 28 L47 58 L17 58 L12 28 Z" fill="url(#hd-${variant})" stroke="#ffe6b5" stroke-width="1.6"/>
    <path d="M32 16 L43 32 L38 48 L26 48 L21 32 Z" fill="#120d1a"/>
    <ellipse cx="27.5" cy="33" rx="2.6" ry="1.6" fill="${eye}"/>
    <ellipse cx="36.5" cy="33" rx="2.6" ry="1.6" fill="${eye}"/>
    <path d="M18 52 Q32 45 46 52 L48 59 L16 59 Z" fill="${c2}" opacity="0.9"/>
  </svg>`;
}

/** 5 大元素真實招式圖示 SVG（火龍捲、冰川突刺、雷龍、風刃旋風、隕石墜落） */
export const ELEMENT_SVG: Readonly<Record<ElementId, string>> = {
  fire: FIRE_TORNADO_SVG,
  ice: GLACIER_SPIKE_SVG,
  lightning: LIGHTNING_DRAGON_SVG,
  wind: WIND_CYCLONE_SVG,
  earth: METEOR_FALL_SVG,
};

/** 鎖頭圖示 SVG（未開放技能） */
export const LOCK_SVG = `<svg viewBox="0 0 24 24" class="hud-lock-svg" aria-hidden="true">
  <rect x="5" y="11" width="14" height="10" rx="2" fill="#232531" stroke="#b8becf" stroke-width="1.8"/>
  <path d="M8 11 V8 A4 4 0 0 1 16 8 V11" fill="none" stroke="#b8becf" stroke-width="2"/>
</svg>`;

/** 大招圓環中央圖騰 SVG（星劍焚界：天降巨型星劍／光柱＋魔法陣） */
export const ULT_SVG = ULTIMATE_STARBLADE_SVG;

/** 滑鼠左／右鍵提示小圖示 SVG（左下元素圈專用） */
export function mouseButtonSvg(side: 'left' | 'right'): string {
  const lFill = side === 'left' ? '#ffd97a' : 'rgba(255,255,255,0.16)';
  const rFill = side === 'right' ? '#ffd97a' : 'rgba(255,255,255,0.16)';
  return `<svg viewBox="0 0 18 24" class="hud-mouse-svg" aria-hidden="true">
    <rect x="2" y="1.5" width="14" height="21" rx="7" fill="rgba(16,12,26,0.9)" stroke="#d9c69e" stroke-width="1.5"/>
    <path d="M9 2 V10 H2.6 V8 A6.4 6.4 0 0 1 9 2 Z" fill="${lFill}"/>
    <path d="M9 2 V10 H15.4 V8 A6.4 6.4 0 0 0 9 2 Z" fill="${rFill}"/>
    <line x1="2.5" y1="10" x2="15.5" y2="10" stroke="#d9c69e" stroke-width="1.2"/>
    <line x1="9" y1="2" x2="9" y2="10" stroke="#d9c69e" stroke-width="1.2"/>
  </svg>`;
}

/** 古岩守衛左右手臂耐久小圖示 SVG（附斷臂裂紋覆蓋層 .boss-arm-crack） */
export function bossArmIconSvg(side: 'left' | 'right'): string {
  const flip = side === 'right' ? 'transform="translate(24 0) scale(-1 1)"' : '';
  return `<svg viewBox="0 0 24 24" class="boss-arm-svg" aria-hidden="true">
    <g ${flip}>
      <path d="M16 3 L20 7 L18 13 L14 14 L13 20 L6 21 L4 16 L8 12 L10 6 Z"
        fill="currentColor" stroke="#161020" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M12 7 L16 8 M9 14 L13 15" stroke="#ffcf6b" stroke-width="1.2" opacity="0.75"/>
    </g>
    <path class="boss-arm-crack" d="M4 5 L11 11 L8 14 L19 20 M16 5 L12 11 L15 15"
      fill="none" stroke="#1b1522" stroke-width="2.1" stroke-linecap="round"/>
    <path class="boss-arm-crack" d="M4 5 L11 11 L8 14 L19 20 M16 5 L12 11 L15 15"
      fill="none" stroke="#ff6c62" stroke-width="1.0" stroke-linecap="round"/>
  </svg>`;
}
