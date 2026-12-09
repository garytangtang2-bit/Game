/**
 * 真實招式分層 SVG 圖示（風刃旋風、隕石墜落、星劍焚界大招）
 * 風格對齊 00GameDevs：暗底＋中間色＋高光三層填色、細描邊、內發光，確保 40–56 px 清晰辨識。
 */

/** 4 風：風刃旋風（WindCycloneSkill / presets/wind-vortex + dust-devil）— 幾道月牙風刃圍住中央旋風 */
export const WIND_CYCLONE_SVG = `<svg viewBox="0 0 64 64" class="hud-svg hud-skill-svg" aria-hidden="true">
  <defs>
    <linearGradient id="ico-wc-core" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#e8ffff"/>
      <stop offset="45%" stop-color="#6cf2e4"/>
      <stop offset="100%" stop-color="#0f5c63"/>
    </linearGradient>
    <linearGradient id="ico-wc-blade" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="45%" stop-color="#8ff5ff"/>
      <stop offset="100%" stop-color="#1aa89e"/>
    </linearGradient>
    <radialGradient id="ico-wc-base" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#9cfcf2" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#0d4a4f" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <!-- 底部塵旋光環 -->
  <ellipse cx="32" cy="54" rx="18" ry="5" fill="url(#ico-wc-base)"/>
  <!-- 中央旋風錐體（暗底＋內光） -->
  <path d="M18 14 Q32 9 46 14 L38 54 Q32 57 26 54 Z"
    fill="url(#ico-wc-core)" opacity="0.52" stroke="#0b3b40" stroke-width="1.4" stroke-linejoin="round"/>
  <!-- 旋風內部螺旋氣流帶 -->
  <path d="M20 18 C27 22 40 22 44 17" fill="none" stroke="#d8ffff" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M22 29 C28 33 38 33 42 28" fill="none" stroke="#8ff5ff" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M25 40 C29 43 36 43 39 39" fill="none" stroke="#d8ffff" stroke-width="2.1" stroke-linecap="round"/>
  <path d="M28 49 C31 51 34 51 36 48" fill="none" stroke="#56e8c8" stroke-width="1.8" stroke-linecap="round"/>
  <!-- 左上月牙風刃（外環切裂） -->
  <path d="M7 28 C8 14 21 7 35 9 C24 12 16 19 14 31 C11 31 9 30 7 28 Z"
    fill="url(#ico-wc-blade)" stroke="#09383d" stroke-width="1.4" stroke-linejoin="round"/>
  <!-- 右側月牙風刃 -->
  <path d="M57 22 C58 36 48 47 34 49 C44 44 50 35 50 23 C53 22 55 22 57 22 Z"
    fill="url(#ico-wc-blade)" stroke="#09383d" stroke-width="1.4" stroke-linejoin="round"/>
  <!-- 下方月牙風刃 -->
  <path d="M11 45 C18 54 32 58 45 53 C34 54 23 50 17 42 C14 43 12 44 11 45 Z"
    fill="url(#ico-wc-blade)" stroke="#09383d" stroke-width="1.3" stroke-linejoin="round"/>
  <!-- 刃尖亮白高光 -->
  <path d="M12 22 C14 15 21 11 29 10" fill="none" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round"/>
  <path d="M53 28 C53 36 47 43 40 46" fill="none" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round"/>
</svg>`;

/** 5 土：隕石墜落（MeteorFallSkill / standalone/meteor-strike）— 拖住火尾斜斜落下嘅隕石＋落點裂地 */
export const METEOR_FALL_SVG = `<svg viewBox="0 0 64 64" class="hud-svg hud-skill-svg" aria-hidden="true">
  <defs>
    <linearGradient id="ico-mf-tail" x1="1" y1="0" x2="0.1" y2="0.9">
      <stop offset="0%" stop-color="#fff3b8" stop-opacity="0.95"/>
      <stop offset="45%" stop-color="#ff8c24" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#8c1f08" stop-opacity="0.15"/>
    </linearGradient>
    <linearGradient id="ico-mf-rock" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#7a3b1e"/>
      <stop offset="55%" stop-color="#3d1b10"/>
      <stop offset="100%" stop-color="#1c0b07"/>
    </linearGradient>
  </defs>
  <!-- 左下落點熾熱地裂與衝擊波 -->
  <ellipse cx="22" cy="54" rx="19" ry="5.5" fill="#ff731c" opacity="0.45"/>
  <path d="M6 54 L16 51 L22 57 L30 52 L42 56" fill="none" stroke="#260c05" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M6 54 L16 51 L22 57 L30 52 L42 56" fill="none" stroke="#ffae38" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M16 51 L12 46 M30 52 L36 47" fill="none" stroke="#ffe17d" stroke-width="1.4" stroke-linecap="round"/>
  <!-- 右上至左下斜落火焰尾跡 -->
  <path d="M58 6 L34 20 L48 16 L24 34 L42 28 L30 42 L17 44 L23 30 L12 34 L34 14 L26 16 Z"
    fill="url(#ico-mf-tail)"/>
  <path d="M56 8 L33 27 M51 19 L36 33" fill="none" stroke="#fff4c2" stroke-width="2" stroke-linecap="round" opacity="0.88"/>
  <!-- 隕石岩體（焦黑外殼＋暗底描邊） -->
  <polygon points="27,23 38,24 41,34 34,44 22,45 16,36 20,27"
    fill="url(#ico-mf-rock)" stroke="#ffb042" stroke-width="1.6" stroke-linejoin="round"/>
  <!-- 隕石表面灼熱熔岩裂紋 -->
  <path d="M24 27 L30 34 L37 31 M30 34 L27 43 M20 36 L27 36"
    fill="none" stroke="#ff7a1a" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M24 27 L30 34 L37 31 M30 34 L27 43"
    fill="none" stroke="#fff0a6" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- 飛濺熔岩火星 -->
  <circle cx="49" cy="28" r="1.8" fill="#ffd966"/>
  <circle cx="12" cy="40" r="1.6" fill="#ff9e38"/>
  <circle cx="40" cy="46" r="1.5" fill="#ffe680"/>
</svg>`;

/** 大招：星劍焚界（UltimatePillarSkill / standalone/starblade-cataclysm）— 天降巨型星光巨劍／光柱＋魔法陣 */
export const ULTIMATE_STARBLADE_SVG = `<svg viewBox="0 0 64 64" class="hud-svg hud-ult-svg" aria-hidden="true">
  <defs>
    <linearGradient id="ico-ult-beam" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#ff62d8" stop-opacity="0"/>
      <stop offset="22%" stop-color="#ff9428" stop-opacity="0.82"/>
      <stop offset="50%" stop-color="#fffbe6" stop-opacity="1"/>
      <stop offset="78%" stop-color="#ff9428" stop-opacity="0.82"/>
      <stop offset="100%" stop-color="#ff62d8" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="ico-ult-blade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#fffbe8"/>
      <stop offset="48%" stop-color="#ffd966"/>
      <stop offset="100%" stop-color="#ff7828"/>
    </linearGradient>
    <radialGradient id="ico-ult-sigil" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#fff7cc" stop-opacity="0.95"/>
      <stop offset="55%" stop-color="#ff8c38" stop-opacity="0.7"/>
      <stop offset="100%" stop-color="#7c1d68" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <!-- 天降貫地光柱 -->
  <rect x="20" y="3" width="24" height="51" fill="url(#ico-ult-beam)"/>
  <!-- 地面星芒魔法陣 -->
  <ellipse cx="32" cy="52" rx="25" ry="7.5" fill="url(#ico-ult-sigil)"/>
  <ellipse cx="32" cy="52" rx="22" ry="6.2" fill="none" stroke="#ffd966" stroke-width="1.8"/>
  <ellipse cx="32" cy="52" rx="14" ry="3.8" fill="none" stroke="#ff7cd6" stroke-width="1.3" stroke-dasharray="4 3"/>
  <polygon points="32,46 47,52 32,58 17,52" fill="none" stroke="#fff2b8" stroke-width="1.2" opacity="0.9"/>
  <!-- 巨型星劍劍柄與護手（上段） -->
  <path d="M29 5 L35 5 L34 15 L30 15 Z" fill="#ffd966" stroke="#42142e" stroke-width="1.2"/>
  <polygon points="18,16 32,12 46,16 39,20 32,18 25,20" fill="#ffb845" stroke="#42142e" stroke-width="1.4" stroke-linejoin="round"/>
  <!-- 巨型星劍劍刃（貫穿魔法陣） -->
  <polygon points="27,19 37,19 35,45 32,53 29,45" fill="url(#ico-ult-blade)" stroke="#4a1628" stroke-width="1.4" stroke-linejoin="round"/>
  <!-- 劍脊炙白星光 -->
  <line x1="32" y1="16" x2="32" y2="51" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
  <!-- 四向星芒高光（護手核心） -->
  <polygon points="32,9 34,15 41,16 34,18 32,24 30,18 23,16 30,15" fill="#ffffff"/>
</svg>`;
