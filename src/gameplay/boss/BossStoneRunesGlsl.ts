/**
 * 古岩守衛共用石材噪聲與刻入石面凹槽符文（斷續＋分叉）GLSL 片段。
 * 參考 00GameDevs `objects/nature/angular-rock`、`objects/building/stone-arch`、
 * `src/objects/IslandRockMaterial.ts`（applyUnifiedStoneRefinement）與 `effects/area/golden-chain-rain`。
 */
export const BOSS_NOISE_GLSL = /* glsl */ `
float bHash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float bNoise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(bHash3(i), bHash3(i + vec3(1,0,0)), f.x),
        mix(bHash3(i + vec3(0,1,0)), bHash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(bHash3(i + vec3(0,0,1)), bHash3(i + vec3(1,0,1)), f.x),
        mix(bHash3(i + vec3(0,1,1)), bHash3(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
float bFbm3(vec3 p) {
  float v = 0.0, a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * bNoise3(p);
    p = p * 2.05 + vec3(7.3, 11.1, 4.7);
    a *= 0.48;
  }
  return v;
}
`;

/**
 * 計算刻入石面的凹槽符文（回傳 vec2(凹槽壓暗遮罩, 發光細線強度)）：
 * - 條狀刻線（runeKind > 1.5）：將原直線符文條打散成斷續筆劃＋45° 分叉支線＋深暗凹邊
 * - 關節岩縫（runeMeta > 0.15）：打斷成帶石橋與分叉裂紋的發光縫
 * - 石面自帶刻符（runeKind 0.4..1.2）：於胸／肩／前臂主岩表面刻出細窄分叉古符文凹槽
 */
export const BOSS_RUNE_CARVE_GLSL = /* glsl */ `
vec2 evalCarvedRune(vec3 lp, vec2 uvR, float runeMeta, float runeKind, float time) {
  float groove = 0.0;
  float glow = 0.0;

  if (runeKind > 1.5) {
    // 1) 原 runeStrip 改為刻入石面嘅斷續分叉符文槽（唔再係實心直膠帶）
    float u = (uvR.x - 0.5) * 2.0; // -1..1 橫向
    float v = uvR.y * 4.5;         // 沿條長方向
    float cell = floor(v);
    float fv = fract(v) - 0.5;
    float h = bHash3(vec3(cell, 3.7, 9.1));
    // 輕微折線抖動打破直線機械感
    float jag = (bNoise3(vec3(v * 2.4, cell * 1.3, 1.7)) - 0.5) * 0.28;
    float stem = abs(u + jag);
    // 斷續缺口（每格保留主刻段，兩端自然收筆形成古刻斷續）
    float dash = smoothstep(0.46, 0.30, abs(fv)) * step(0.16, h);
    // 45° 分叉支線（每格左右交替長出斜向短分叉）
    float side = h > 0.5 ? 1.0 : -1.0;
    float forkCoord = abs((u + jag) - side * (fv + 0.12) * 0.95);
    float forkMask = smoothstep(0.0, 0.12, side * (u + jag)) * smoothstep(0.85, 0.38, abs(u + jag))
                   * smoothstep(0.36, 0.18, abs(fv));
    float dMain = stem + (1.0 - dash) * 4.0;
    float dFork = forkCoord + (1.0 - forkMask * step(0.32, h)) * 4.0;
    float d = min(dMain, dFork);
    groove = smoothstep(0.42, 0.12, d) * smoothstep(0.15, 0.45, runeMeta);
    glow = smoothstep(0.19, 0.04, d) * smoothstep(0.35, 0.85, runeMeta);
  } else if (runeMeta > 0.12) {
    // 2) 關節石縫：以噪聲石橋打斷平滑光環，並加入細分叉裂紋
    float crackN = bNoise3(lp * 3.8 + vec3(2.1, 0.0, 5.4));
    float bridge = smoothstep(0.24, 0.44, crackN);
    float forkN = 1.0 - abs(bNoise3(lp * 7.2 + vec3(0.0, 4.1, 1.9)) * 2.0 - 1.0);
    float subFork = smoothstep(0.82, 0.95, forkN) * smoothstep(0.12, 0.55, runeMeta);
    groove = clamp(smoothstep(0.15, 0.72, runeMeta) * 0.85 + subFork * 0.6, 0.0, 1.0);
    glow = clamp((smoothstep(0.55, 0.92, runeMeta) * bridge + subFork * 0.55), 0.0, 1.0);
  } else if (runeKind > 0.45 && runeKind < 1.25) {
    // 3) 直接刻入石塊表面嘅凹槽符文（帶斷續與斜分叉，面積極細以嚴控 glow 比例）
    vec2 p = vec2(lp.x * 0.95 + lp.z * 0.35, lp.y * 0.95);
    vec2 cell = floor(p * 1.15);
    vec2 q = fract(p * 1.15) - 0.5;
    float ch = bHash3(vec3(cell, 5.3));
    if (ch > 0.58) {
      float jag = (bNoise3(vec3(p * 3.4, 2.1)) - 0.5) * 0.10;
      float dStem = abs(q.x + jag);
      float stemLen = smoothstep(0.42, 0.28, abs(q.y));
      float side = ch > 0.78 ? 1.0 : -1.0;
      float dFork = abs((q.x + jag) - side * (q.y - 0.06) * 0.85);
      float forkSpan = smoothstep(0.0, 0.06, side * (q.x + jag)) * smoothstep(0.32, 0.18, abs(q.x + jag))
                     * smoothstep(0.26, 0.12, abs(q.y - 0.08));
      float d = min(dStem + (1.0 - stemLen) * 4.0, dFork + (1.0 - forkSpan) * 4.0);
      // 能量沿符文緩慢流過並具斷續暗段
      float segAlive = smoothstep(0.25, 0.65, sin(cell.x * 2.1 + cell.y * 3.7 + time * 0.8) * 0.5 + 0.5);
      groove = smoothstep(0.095, 0.030, d);
      glow = smoothstep(0.044, 0.012, d) * (0.35 + 0.65 * segAlive);
    }
  }
  return vec2(groove, glow);
}
`;
