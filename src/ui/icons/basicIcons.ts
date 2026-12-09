import type { ElementId } from '../../skills/types';

/** 各元素普攻法彈三層色板（對齊 BasicAttackSystem.ts 對應 00GameDevs 特效配色） */
interface BasicPalette {
  readonly dark: string;
  readonly mid: string;
  readonly bright: string;
  readonly ring: string;
  readonly stroke: string;
}

const BASIC_PALETTE: Readonly<Record<ElementId, BasicPalette>> = {
  fire: { dark: '#8c1d08', mid: '#ff6a1a', bright: '#fff0a8', ring: '#ffaa33', stroke: '#3b0b04' },
  ice: { dark: '#0c4882', mid: '#4fd8ff', bright: '#ecfdff', ring: '#98f2ff', stroke: '#06203d' },
  lightning: { dark: '#3d1080', mid: '#b870ff', bright: '#f8ebff', ring: '#8cf4ff', stroke: '#1e0642' },
  wind: { dark: '#0d5e59', mid: '#6cf0df', bright: '#effffc', ring: '#a8fff2', stroke: '#073330' },
  earth: { dark: '#6b2c0d', mid: '#f29b38', bright: '#fff2b8', ring: '#ffcc5c', stroke: '#2e1206' },
};

/** 產生單一元素嘅普攻 SVG（杖頭斜向右上射出元素法彈；charged=true 時加蓄力能量環與內吸星芒） */
export function buildBasicAttackSvg(elem: ElementId, charged = false): string {
  const p = BASIC_PALETTE[elem];
  const tag = charged ? `bc-${elem}` : `ba-${elem}`;
  const orbR = charged ? 10.5 : 8.2;
  const coreR = charged ? 5.6 : 4.2;

  const chargedRings = charged
    ? `<!-- 長按蓄力雙層能量環與內吸光點 -->
  <circle cx="43" cy="21" r="16.5" fill="none" stroke="${p.ring}" stroke-width="2" stroke-dasharray="6 3.5" opacity="0.95"/>
  <circle cx="43" cy="21" r="12.8" fill="none" stroke="${p.bright}" stroke-width="1.4" opacity="0.9"/>
  <path d="M43 2 L44.5 7 L43 9 L41.5 7 Z M62 21 L57 22.5 L55 21 L57 19.5 Z M43 40 L41.5 35 L43 33 L44.5 35 Z M24 21 L29 19.5 L31 21 L29 22.5 Z" fill="${p.bright}" opacity="0.9"/>`
    : `<!-- 飛行速度尾線與火星 -->
  <path d="M27 30 L34 25 M31 36 L38 30" stroke="${p.bright}" stroke-width="1.6" stroke-linecap="round" opacity="0.85"/>
  <circle cx="54" cy="14" r="1.6" fill="${p.bright}"/>
  <circle cx="34" cy="13" r="1.3" fill="${p.ring}"/>`;

  return `<svg viewBox="0 0 64 64" class="hud-svg hud-basic-svg${charged ? ' is-charged' : ''}" aria-hidden="true">
  <defs>
    <radialGradient id="ico-${tag}-glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${p.bright}" stop-opacity="0.95"/>
      <stop offset="52%" stop-color="${p.mid}" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="${p.dark}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="ico-${tag}-orb" cx="38%" cy="35%" r="65%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="42%" stop-color="${p.bright}"/>
      <stop offset="76%" stop-color="${p.mid}"/>
      <stop offset="100%" stop-color="${p.dark}"/>
    </radialGradient>
    <linearGradient id="ico-${tag}-tail" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0%" stop-color="${p.dark}" stop-opacity="0.1"/>
      <stop offset="55%" stop-color="${p.mid}" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="${p.bright}" stop-opacity="0.95"/>
    </linearGradient>
    <linearGradient id="ico-${tag}-staff" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0%" stop-color="#3b2316"/>
      <stop offset="55%" stop-color="#7a4c2a"/>
      <stop offset="100%" stop-color="#d4a85c"/>
    </linearGradient>
  </defs>
  <!-- 法彈內發光光暈 -->
  <circle cx="43" cy="21" r="${charged ? 20 : 16}" fill="url(#ico-${tag}-glow)"/>
  <!-- 由杖頭射向法彈嘅能量尾跡 -->
  <path d="M23 41 L37 18 L48 25 L26 44 Z" fill="url(#ico-${tag}-tail)"/>
  <!-- 法杖杖身與金屬飾頭（左下伸出） -->
  <path d="M7 55 L23 39 L27 43 L11 59 Z" fill="url(#ico-${tag}-staff)" stroke="#1b0e08" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="M18 39 L26 33 L31 38 L25 46 L21 43 Z" fill="#e0b868" stroke="#24130a" stroke-width="1.4" stroke-linejoin="round"/>
  <circle cx="25.5" cy="38.5" r="2.6" fill="${p.bright}" stroke="${p.stroke}" stroke-width="1"/>
  ${chargedRings}
  <!-- 元素法彈主體（暗底描邊＋三層球體＋炙白芯） -->
  <circle cx="43" cy="21" r="${orbR}" fill="url(#ico-${tag}-orb)" stroke="${p.stroke}" stroke-width="1.6"/>
  <circle cx="41.5" cy="19.5" r="${coreR}" fill="#ffffff" opacity="0.9"/>
  <polygon points="43,10 45,18 53,21 45,23 43,31 41,23 33,21 41,18" fill="#ffffff" opacity="${charged ? '0.82' : '0.55'}"/>
</svg>`;
}

/** 普攻圖示對應表（按當前選擇元素切換） */
export const BASIC_ATTACK_SVG: Readonly<Record<ElementId, string>> = {
  fire: buildBasicAttackSvg('fire', false),
  ice: buildBasicAttackSvg('ice', false),
  lightning: buildBasicAttackSvg('lightning', false),
  wind: buildBasicAttackSvg('wind', false),
  earth: buildBasicAttackSvg('earth', false),
};

/** 長按蓄力普攻圖示對應表（basicCharged，附能量環，預留給蓄力功能接駁） */
export const BASIC_CHARGED_SVG: Readonly<Record<ElementId, string>> = {
  fire: buildBasicAttackSvg('fire', true),
  ice: buildBasicAttackSvg('ice', true),
  lightning: buildBasicAttackSvg('lightning', true),
  wind: buildBasicAttackSvg('wind', true),
  earth: buildBasicAttackSvg('earth', true),
};
