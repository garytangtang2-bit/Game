/**
 * 真實招式分層 SVG 圖示（火龍捲、冰川突刺、雷龍）
 * 風格對齊 00GameDevs：暗底＋中間色＋高光三層填色、細描邊、內發光，確保 40–56 px 清晰辨識。
 */

/** 1 火：火龍捲（FireTornadoSkill / presets/fire-vortex）— 螺旋上升火焰龍捲＋底部火圈 */
export const FIRE_TORNADO_SVG = `<svg viewBox="0 0 64 64" class="hud-svg hud-skill-svg" aria-hidden="true">
  <defs>
    <radialGradient id="ico-ft-ring" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#fff0a6" stop-opacity="0.95"/>
      <stop offset="55%" stop-color="#ff6a1a" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#6b1206" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ico-ft-body" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0%" stop-color="#8c1908"/>
      <stop offset="45%" stop-color="#ff5e18"/>
      <stop offset="85%" stop-color="#ffaa33"/>
      <stop offset="100%" stop-color="#fff2b2"/>
    </linearGradient>
    <linearGradient id="ico-ft-core" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0%" stop-color="#ff7a1f"/>
      <stop offset="55%" stop-color="#ffd966"/>
      <stop offset="100%" stop-color="#fffbe0"/>
    </linearGradient>
  </defs>
  <!-- 底部火圈與內發光 -->
  <ellipse cx="32" cy="54" rx="22" ry="6.5" fill="url(#ico-ft-ring)"/>
  <ellipse cx="32" cy="54" rx="18" ry="4.5" fill="none" stroke="#ff9a2e" stroke-width="2" opacity="0.9"/>
  <ellipse cx="32" cy="54" rx="11" ry="2.6" fill="none" stroke="#fff0a8" stroke-width="1.3"/>
  <!-- 暗底旋渦外廓 -->
  <path d="M27 54 C20 46 18 39 23 32 C14 27 11 19 18 11 C24 15 30 13 33 6 C41 12 52 15 51 24 C50 30 43 32 45 38 C47 44 41 50 37 54 Z"
    fill="url(#ico-ft-body)" stroke="#3a0a04" stroke-width="1.6" stroke-linejoin="round"/>
  <!-- 螺旋火焰帶（由下而上展開） -->
  <path d="M25 51 C35 49 41 46 39 43 C35 41 24 42 22 38 C20 33 44 33 46 26 C48 20 22 21 17 15"
    fill="none" stroke="#ffe178" stroke-width="3.2" stroke-linecap="round"/>
  <path d="M28 53 C36 51 43 46 41 41 C38 36 22 36 21 30 C20 24 44 23 48 16"
    fill="none" stroke="#ff7c24" stroke-width="2.2" stroke-linecap="round" opacity="0.9"/>
  <!-- 高光炎芯 -->
  <path d="M31 52 C27 44 37 38 33 30 C29 22 40 17 34 10 C31 16 25 22 27 30 C29 38 25 45 31 52 Z"
    fill="url(#ico-ft-core)" opacity="0.95"/>
  <!-- 飛散火星 -->
  <circle cx="14" cy="24" r="1.8" fill="#ffe680"/>
  <circle cx="52" cy="14" r="2.1" fill="#fff0a6"/>
  <circle cx="49" cy="36" r="1.5" fill="#ff9e38"/>
  <circle cx="16" cy="43" r="1.4" fill="#ffae42"/>
</svg>`;

/** 2 冰：冰川突刺（GlacierSpikeSkill / ice-pillar-skill + ice-shatter）— 一排斜刺冰錐＋碎冰 */
export const GLACIER_SPIKE_SVG = `<svg viewBox="0 0 64 64" class="hud-svg hud-skill-svg" aria-hidden="true">
  <defs>
    <linearGradient id="ico-gs-dark" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#35b8f5"/>
      <stop offset="55%" stop-color="#1469ad"/>
      <stop offset="100%" stop-color="#09294d"/>
    </linearGradient>
    <linearGradient id="ico-gs-mid" x1="0" y1="0" x2="0.8" y2="1">
      <stop offset="0%" stop-color="#d8fbff"/>
      <stop offset="45%" stop-color="#4fd8ff"/>
      <stop offset="100%" stop-color="#125a99"/>
    </linearGradient>
    <radialGradient id="ico-gs-mist" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#b8f7ff" stop-opacity="0.8"/>
      <stop offset="100%" stop-color="#145896" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <!-- 地面寒霜光暈 -->
  <ellipse cx="32" cy="54" rx="24" ry="6" fill="url(#ico-gs-mist)"/>
  <!-- 後排左側斜刺冰錐 -->
  <polygon points="10,53 20,23 26,27 21,54" fill="url(#ico-gs-dark)" stroke="#072240" stroke-width="1.4" stroke-linejoin="round"/>
  <polygon points="20,23 23,26 16,53 12,53" fill="#8ceeff" opacity="0.85"/>
  <!-- 後排右側斜刺冰錐 -->
  <polygon points="39,54 54,18 56,28 47,54" fill="url(#ico-gs-dark)" stroke="#072240" stroke-width="1.4" stroke-linejoin="round"/>
  <polygon points="54,18 52,29 42,54 39,54" fill="#7be8ff" opacity="0.8"/>
  <!-- 中央主冰錐（斜向右上方刺出） -->
  <polygon points="20,55 43,8 46,24 36,55" fill="url(#ico-gs-mid)" stroke="#08284a" stroke-width="1.6" stroke-linejoin="round"/>
  <!-- 主冰錐亮面與稜線高光 -->
  <polygon points="43,8 37,27 26,55 20,55" fill="#b8f6ff" opacity="0.9"/>
  <path d="M43 8 L33 34 L25 55" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>
  <!-- 前排小突刺 -->
  <polygon points="32,56 42,35 45,42 40,56" fill="#6ae5ff" stroke="#08284a" stroke-width="1.3" stroke-linejoin="round"/>
  <!-- 飛散碎冰結晶 -->
  <polygon points="14,16 19,13 18,19 13,20" fill="#e6fdff" stroke="#2296d6" stroke-width="0.9"/>
  <polygon points="52,36 57,33 56,39 51,39" fill="#d8fbff" stroke="#1c7ec4" stroke-width="0.9"/>
  <polygon points="26,14 29,11 30,16 26,17" fill="#ffffff"/>
  <polygon points="10,36 14,34 13,39 9,39" fill="#9cf1ff"/>
</svg>`;

/** 3 雷：雷龍（LightningDragonSkill / electric-magic-arrow-strike + thunder-strike）— 雷電龍頭＋蜿蜒龍身向下咬落 */
export const LIGHTNING_DRAGON_SVG = `<svg viewBox="0 0 64 64" class="hud-svg hud-skill-svg" aria-hidden="true">
  <defs>
    <linearGradient id="ico-ld-body" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f2d6ff"/>
      <stop offset="40%" stop-color="#a855ff"/>
      <stop offset="100%" stop-color="#3a0d78"/>
    </linearGradient>
    <linearGradient id="ico-ld-arc" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="55%" stop-color="#9cf2ff"/>
      <stop offset="100%" stop-color="#b76dff"/>
    </linearGradient>
  </defs>
  <!-- 底部落雷光暈 -->
  <ellipse cx="38" cy="56" rx="18" ry="5" fill="#9d4eff" opacity="0.45"/>
  <!-- 蜿蜒雷電龍身（由左上盤旋向下俯衝） -->
  <path d="M10 12 C22 6 38 10 34 20 C31 28 16 25 18 34 C20 41 30 39 34 44"
    fill="none" stroke="#2b0859" stroke-width="10" stroke-linecap="round"/>
  <path d="M10 12 C22 6 38 10 34 20 C31 28 16 25 18 34 C20 41 30 39 34 44"
    fill="none" stroke="url(#ico-ld-body)" stroke-width="7" stroke-linecap="round"/>
  <path d="M12 12 C22 8 34 11 32 19 C30 26 19 25 20 33 C22 38 29 38 33 42"
    fill="none" stroke="#e8d4ff" stroke-width="2" stroke-linecap="round"/>
  <!-- 龍角（向後延伸嘅雷電棘角） -->
  <polygon points="34,30 48,18 43,29 52,25 40,36" fill="#c785ff" stroke="#24074a" stroke-width="1.3" stroke-linejoin="round"/>
  <!-- 雷龍頭（張口向下咬落） -->
  <path d="M27 34 L41 30 L51 42 L44 50 L39 45 L34 48 L26 42 Z"
    fill="url(#ico-ld-body)" stroke="#1f0542" stroke-width="1.6" stroke-linejoin="round"/>
  <!-- 下顎與利齒 -->
  <path d="M28 45 L36 56 L42 52 L35 46 Z" fill="#6f28cc" stroke="#1f0542" stroke-width="1.4" stroke-linejoin="round"/>
  <polygon points="39,45 43,49 41,51" fill="#ffffff"/>
  <polygon points="34,47 37,51 35,52" fill="#ffffff"/>
  <!-- 發光龍眼 -->
  <polygon points="35,36 41,35 39,39" fill="#8ef7ff"/>
  <!-- 閃電折線與電弧高光 -->
  <polyline points="12,24 7,32 13,34 8,44" fill="none" stroke="url(#ico-ld-arc)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <polyline points="50,34 57,41 51,45 56,55" fill="none" stroke="url(#ico-ld-arc)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <polyline points="44,50 47,57 41,60" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
