import type { ElementId } from '../skills/types';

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

/** 5 大元素技能圖示 SVG（火龍捲、冰川突刺、雷、風、土） */
export const ELEMENT_SVG: Readonly<Record<ElementId, string>> = {
  fire: `<svg viewBox="0 0 64 64" class="hud-svg" aria-hidden="true">
    <path d="M34 8 C44 20 50 28 46 42 C43 51 36 56 30 56 C20 56 15 47 18 37 C20 29 27 27 28 19 C30 24 34 23 34 8 Z" fill="#ff741a"/>
    <path d="M33 22 C40 31 42 38 38 46 C35 51 29 53 26 49 C22 44 24 36 33 22 Z" fill="#ffe17d"/>
  </svg>`,
  ice: `<svg viewBox="0 0 64 64" class="hud-svg" aria-hidden="true">
    <polygon points="32,7 41,38 32,56 23,38" fill="#78ecff" stroke="#e6fcff" stroke-width="1.6"/>
    <polygon points="18,22 25,44 19,55 12,42" fill="#35b6ff"/>
    <polygon points="46,22 52,42 45,55 39,44" fill="#35b6ff"/>
  </svg>`,
  lightning: `<svg viewBox="0 0 64 64" class="hud-svg" aria-hidden="true">
    <polygon points="37,7 17,35 30,35 25,57 47,28 34,28" fill="#c084ff" stroke="#f2e3ff" stroke-width="1.5"/>
  </svg>`,
  wind: `<svg viewBox="0 0 64 64" class="hud-svg" aria-hidden="true">
    <path d="M12 24 C22 15 42 15 50 24 C42 29 22 29 12 24 Z" fill="none" stroke="#85f7ff" stroke-width="4" stroke-linecap="round"/>
    <path d="M18 36 C26 30 39 30 45 36 C39 40 26 40 18 36 Z" fill="none" stroke="#c4fcff" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M24 47 C29 44 36 44 40 47" fill="none" stroke="#85f7ff" stroke-width="3.5" stroke-linecap="round"/>
  </svg>`,
  earth: `<svg viewBox="0 0 64 64" class="hud-svg" aria-hidden="true">
    <path d="M46 10 L35 28 L52 20 L38 36 L55 34 L38 44 L22 54 L28 38 L12 42 L26 28 L14 20 L31 24 Z" fill="#ff9428" opacity="0.88"/>
    <polygon points="32,20 44,30 41,45 27,49 18,37 22,24" fill="#5e3222" stroke="#ffd87a" stroke-width="2"/>
    <path d="M25 27 L33 35 L39 31 M33 35 L31 45" fill="none" stroke="#ffdf70" stroke-width="2.4" stroke-linecap="round"/>
  </svg>`,
};

/** 鎖頭圖示 SVG（未開放技能） */
export const LOCK_SVG = `<svg viewBox="0 0 24 24" class="hud-lock-svg" aria-hidden="true">
  <rect x="5" y="11" width="14" height="10" rx="2" fill="#232531" stroke="#b8becf" stroke-width="1.8"/>
  <path d="M8 11 V8 A4 4 0 0 1 16 8 V11" fill="none" stroke="#b8becf" stroke-width="2"/>
</svg>`;

/** 大招圓環中央圖騰 SVG（烈焰漩渦，T5 實裝大招） */
export const ULT_SVG = `<svg viewBox="0 0 64 64" class="hud-svg" aria-hidden="true">
  <path d="M14 18 C24 12 40 12 50 18 C42 24 22 24 14 18 Z" fill="#ffd966"/>
  <path d="M19 29 C27 24 37 24 45 29 C38 34 26 34 19 29 Z" fill="#ff9626"/>
  <path d="M24 40 C29 37 35 37 40 40 C35 44 29 44 24 40 Z" fill="#ff5e1a"/>
  <polygon points="27,46 37,46 32,57" fill="#ffe680"/>
</svg>`;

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
