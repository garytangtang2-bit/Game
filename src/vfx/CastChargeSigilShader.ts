/**
 * 蓄力法陣、升騰垂直符環、目標鎖定法陣與釋放衝擊波 GLSL 著色器。
 * 技法參考 00GameDevs：
 * - darkchain-detonation：fwidth 反鋸齒雙輸出 line(ink, corona)、雙向旋轉銘文符環、節拍脈衝
 * - sacred-relic-descent：多層結構（外框刻度、48/32 符文逐筆展開、12 頂點幾何網、4 枚軌道徽章與 clearance 避讓）
 * - meteor-strike：鎖定外／內環反轉加速＋尾段內吸壓縮（uCompress）
 * - frost-field / quicksand-seal / burning-ground：各元素中央專屬徽紋
 */

const SIGIL_COMMON_GLSL = /* glsl */ `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

vec2 polar2(float a, float r) {
  return vec2(cos(a), sin(a)) * r;
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 v = b - a;
  return length(p - a - v * clamp(dot(p - a, v) / max(dot(v, v), 1e-6), 0.0, 1.0));
}

// 逐筆展開線段（sacred-relic-descent trace 技法）
float traceSeg(vec2 p, vec2 a, vec2 b, float grow) {
  if (grow <= 0.001) return 10.0;
  return sdSegment(p, a, mix(a, b, clamp(grow, 0.0, 1.0)));
}

// fwidth 反鋸齒線條：回傳 vec2(銳利核心墨線, 柔光暈輪)（darkchain sigilFragment 技法）
vec2 sigilLine(float d, float w, float px) {
  float aa = max(px, 0.0008);
  float dist = abs(d);
  float ink = 1.0 - smoothstep(w, w + aa * 1.15, dist);
  float glow = exp(-pow(dist / (w * 3.6 + aa * 1.8), 1.45));
  return vec2(ink, glow);
}

// 12 種原創程序化符文筆劃（零外部字型與貼圖，支援逐筆進度 strokeProg 0..1）
float runeGlyph(vec2 q, float id, float strokeProg) {
  float k = mod(floor(id), 12.0);
  float d = 10.0;
  float s1 = clamp(strokeProg * 2.2, 0.0, 1.0);
  float s2 = clamp(strokeProg * 2.2 - 0.55, 0.0, 1.0);
  float s3 = clamp(strokeProg * 2.2 - 1.10, 0.0, 1.0);
  if (k < 1.0) {
    d = min(d, traceSeg(q, vec2(-0.5, -0.75), vec2(-0.5, 0.75), s1));
    d = min(d, traceSeg(q, vec2(-0.5, 0.75), vec2(0.5, 0.35), s2));
    d = min(d, traceSeg(q, vec2(-0.5, 0.05), vec2(0.4, -0.45), s3));
  } else if (k < 2.0) {
    d = min(d, traceSeg(q, vec2(-0.5, 0.75), vec2(0.5, 0.75), s1));
    d = min(d, traceSeg(q, vec2(0.5, 0.75), vec2(-0.45, -0.1), s2));
    d = min(d, traceSeg(q, vec2(-0.45, -0.1), vec2(0.48, -0.75), s3));
  } else if (k < 3.0) {
    d = min(d, traceSeg(q, vec2(0.0, -0.78), vec2(0.0, 0.78), s1));
    d = min(d, traceSeg(q, vec2(-0.52, 0.35), vec2(0.0, 0.02), s2));
    d = min(d, traceSeg(q, vec2(0.52, 0.55), vec2(0.0, 0.02), s3));
  } else if (k < 4.0) {
    d = min(d, traceSeg(q, vec2(-0.52, -0.4), vec2(0.0, 0.75), s1));
    d = min(d, traceSeg(q, vec2(0.0, 0.75), vec2(0.52, -0.4), s2));
    d = min(d, traceSeg(q, vec2(-0.42, -0.4), vec2(0.42, -0.4), s3));
  } else if (k < 5.0) {
    d = min(d, traceSeg(q, vec2(-0.45, -0.75), vec2(0.45, 0.75), s1));
    d = min(d, traceSeg(q, vec2(-0.45, 0.75), vec2(0.45, -0.75), s2));
    d = min(d, traceSeg(q, vec2(-0.5, 0.75), vec2(0.5, 0.75), s3));
  } else if (k < 6.0) {
    d = min(d, traceSeg(q, vec2(-0.5, 0.65), vec2(0.5, 0.65), s1));
    d = min(d, traceSeg(q, vec2(0.5, 0.65), vec2(0.5, -0.65), s2));
    d = min(d, traceSeg(q, vec2(-0.45, 0.0), vec2(0.45, 0.0), s3));
  } else if (k < 7.0) {
    d = min(d, traceSeg(q, vec2(0.0, 0.78), vec2(0.48, 0.1), s1));
    d = min(d, traceSeg(q, vec2(0.48, 0.1), vec2(0.0, -0.55), s2));
    d = min(d, traceSeg(q, vec2(-0.48, 0.1), vec2(0.0, 0.78), s3));
  } else if (k < 8.0) {
    d = min(d, traceSeg(q, vec2(-0.48, -0.75), vec2(-0.48, 0.75), s1));
    d = min(d, traceSeg(q, vec2(0.48, -0.75), vec2(0.48, 0.75), s2));
    d = min(d, traceSeg(q, vec2(-0.48, 0.15), vec2(0.48, -0.15), s3));
  } else if (k < 9.0) {
    d = min(d, abs(length(q - vec2(0.0, 0.18)) - 0.36) + (1.0 - s1) * 4.0);
    d = min(d, traceSeg(q, vec2(-0.5, -0.58), vec2(0.5, -0.58), s2));
    d = min(d, traceSeg(q, vec2(0.0, -0.2), vec2(0.0, -0.78), s3));
  } else if (k < 10.0) {
    d = min(d, traceSeg(q, vec2(-0.52, 0.7), vec2(0.0, 0.05), s1));
    d = min(d, traceSeg(q, vec2(0.52, 0.7), vec2(0.0, 0.05), s2));
    d = min(d, traceSeg(q, vec2(0.0, 0.05), vec2(0.0, -0.78), s3));
  } else if (k < 11.0) {
    d = min(d, traceSeg(q, vec2(-0.5, -0.7), vec2(-0.15, 0.7), s1));
    d = min(d, traceSeg(q, vec2(-0.15, 0.7), vec2(0.25, -0.25), s2));
    d = min(d, traceSeg(q, vec2(0.25, -0.25), vec2(0.55, 0.55), s3));
  } else {
    d = min(d, traceSeg(q, vec2(-0.52, 0.65), vec2(0.52, 0.65), s1));
    d = min(d, traceSeg(q, vec2(-0.4, 0.0), vec2(0.4, 0.0), s2));
    d = min(d, traceSeg(q, vec2(-0.52, -0.65), vec2(0.52, -0.65), s3));
  }
  return d;
}

// 各元素中央專屬徽章 SDF（1=火, 2=冰, 3=雷, 4=風, 5=土, 6=星劍大招）
float elementCenterGlyph(vec2 p, float elem, float reveal) {
  float r = length(p);
  float a = atan(p.y, p.x);
  float d = 10.0;
  if (elem < 1.5) {
    // 火：太陽烈焰九芒＋雙焰三角
    float t = mod(a + PI / 6.0, TAU / 6.0) - PI / 6.0;
    vec2 v = polar2(abs(t), r);
    d = min(d, traceSeg(v, vec2(0.16, 0.0), vec2(0.32, 0.0), reveal));
    d = min(d, traceSeg(v, vec2(0.32, 0.0), polar2(PI / 6.0, 0.14), reveal));
    d = min(d, abs(r - 0.12));
  } else if (elem < 2.5) {
    // 冰：六芒雪花晶陣（frost-field 技法）
    float t = mod(a + PI / 6.0, TAU / 6.0) - PI / 6.0;
    vec2 v = polar2(abs(t), r);
    d = min(d, traceSeg(v, vec2(0.05, 0.0), vec2(0.33, 0.0), reveal));
    d = min(d, traceSeg(v, vec2(0.18, 0.0), vec2(0.27, 0.085), reveal));
    d = min(d, traceSeg(v, vec2(0.11, 0.0), polar2(PI / 6.0, 0.11), reveal));
    float leaf = 0.24 + 0.065 * cos(a * 6.0);
    d = min(d, abs(r - leaf));
  } else if (elem < 3.5) {
    // 雷：八向鋸齒閃電星紋
    float t = mod(a + PI / 4.0, TAU / 4.0) - PI / 4.0;
    vec2 v = polar2(abs(t), r);
    d = min(d, traceSeg(v, vec2(0.06, 0.0), vec2(0.19, 0.05), reveal));
    d = min(d, traceSeg(v, vec2(0.19, 0.05), vec2(0.34, 0.0), reveal));
    d = min(d, abs(abs(p.x) + abs(p.y) - 0.15) * 0.7071);
  } else if (elem < 4.5) {
    // 風：三旋渦風刃徽紋
    float swirl = abs(r - (0.08 + fract((a / TAU) * 3.0) * 0.24));
    d = min(d, max(swirl, r - 0.33));
    float t = mod(a + PI / 3.0, TAU / 3.0) - PI / 3.0;
    vec2 v = polar2(t, r);
    d = min(d, traceSeg(v, vec2(0.08, 0.0), vec2(0.31, 0.09), reveal));
  } else if (elem < 5.5) {
    // 土：雙三角聚砂六芒封印（quicksand-seal 技法）
    for (int i = 0; i < 3; i++) {
      float ag = float(i) * TAU / 3.0 + PI * 0.5;
      vec2 v0 = polar2(ag, 0.33), v1 = polar2(ag + TAU / 3.0, 0.33);
      d = min(d, traceSeg(p, v0, v1, reveal));
      vec2 w0 = polar2(ag + PI / 3.0, 0.26), w1 = polar2(ag + PI / 3.0 + TAU / 3.0, 0.26);
      d = min(d, traceSeg(p, w0, w1, reveal));
    }
    d = min(d, abs(r - 0.10));
  } else {
    // 大招：聖金八芒星劍紋章（sacred-relic-descent + starblade）
    float t = mod(a + PI / 8.0, TAU / 8.0) - PI / 8.0;
    vec2 v = polar2(abs(t), r);
    d = min(d, traceSeg(v, vec2(0.35, 0.0), polar2(PI / 8.0, 0.13), reveal));
    vec2 dp = rot2(PI * 0.25) * p;
    d = min(d, abs(abs(p.x) + abs(p.y) - 0.22) * 0.7071);
    d = min(d, abs(abs(dp.x) + abs(dp.y) - 0.22) * 0.7071);
    d = min(d, abs(r - 0.09));
  }
  return d;
}
`;

/** 施法者腳下多層反轉法陣（支援下層／上層雙階配置，1 draw call） */
export const GROUND_SIGIL_VERT = /* glsl */ `
uniform float uProgress;
uniform float uCompress;
uniform float uRelease;
uniform float uRadius;
uniform float uTier;
varying vec2 vDisk;
void main() {
  vDisk = position.xy;
  // 開場彈性展開＋尾段內吸壓縮＋釋放瞬間微擴張
  float open = smoothstep(0.0, 0.22, uProgress);
  float pop = (1.0 - pow(1.0 - open, 3.0)) + sin(open * 3.14159265) * 0.12;
  float suction = 1.0 - uCompress * mix(0.16, 0.26, uTier);
  float releaseExpand = 1.0 + uRelease * 0.34;
  float r = uRadius * pop * suction * releaseExpand;
  float lift = mix(0.028, 0.28 + uProgress * 1.45, uTier);
  vec3 p = vec3(position.x * r, lift, position.y * r);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const GROUND_SIGIL_FRAG = SIGIL_COMMON_GLSL + /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uBeat;
uniform float uCompress;
uniform float uRelease;
uniform float uAlpha;
uniform float uElement;
uniform float uTier;
uniform float uDetail;
uniform vec3 uPrimary;
uniform vec3 uInlay;
uniform vec3 uHotCore;
varying vec2 vDisk;

void main() {
  float r = length(vDisk);
  if (r > 1.0 || uAlpha < 0.003) discard;
  float a = atan(vDisk.y, vDisk.x);
  float px = max(length(fwidth(vDisk)) * 0.68, 0.0007);
  float dirSign = uTier > 0.5 ? -1.0 : 1.0;
  float spinBoost = 1.0 + uCompress * 2.8;
  float tSpin = uTime * 0.55 * spinBoost * dirSign;

  // 1) 外框雙軌＋72 刻度（0 -> 0.26 環形掃描顯現）
  float sweepForm = smoothstep(0.0, 0.28, uProgress);
  float sweepMask = smoothstep(-0.04, 0.04, sweepForm * TAU - mod(a + PI * 0.5 + TAU, TAU)) * step(0.001, sweepForm);
  vec2 frame = sigilLine(r - 0.962, 0.0045, px) + sigilLine(r - 0.922, 0.0028, px) * 0.8;
  float tickA = mod(a - tSpin * 0.45 + PI / 72.0, TAU / 72.0) - PI / 72.0;
  vec2 tickP = polar2(tickA, r);
  frame = max(frame, sigilLine(sdSegment(tickP, vec2(0.928, 0.0), vec2(0.955, 0.0)), 0.0018, px) * 0.65);
  frame *= sweepMask;

  // 2) 外符文帶（48 枚符文逐格逐筆展開，順時針旋轉）
  vec2 op = rot2(tSpin * 0.65) * vDisk;
  float oa = mod(atan(op.y, op.x) + TAU, TAU);
  float oSlot = floor(oa / (TAU / 48.0));
  float oLocal = mod(oa, TAU / 48.0) - PI / 48.0;
  vec2 oq = vec2(sin(oLocal) * r, cos(oLocal) * r - 0.858);
  float oProg = clamp((uProgress - (0.06 + oSlot / 48.0 * 0.42)) / 0.22, 0.0, 1.0);
  vec2 outerRunes = vec2(0.0);
  if (abs(r - 0.858) < 0.055 && oProg > 0.01) {
    float gd = runeGlyph(oq / vec2(0.026, 0.036), oSlot * 5.0 + uElement * 3.0 + uTier * 7.0, oProg) * 0.026;
    outerRunes = sigilLine(gd, 0.0022, px) * smoothstep(0.0, 0.15, oProg);
  }
  outerRunes = max(outerRunes, sigilLine(r - 0.802, 0.0025, px) * smoothstep(0.08, 0.36, uProgress) * 0.72);

  // 3) 中層幾何星網（12 頂點逐線繪製）＋ 4 枚軌道徽章（反向旋轉，sacred-relic 技法）
  vec2 wp = rot2(-tSpin * 0.92) * vDisk;
  float webD = 10.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float th = fi * TAU / 6.0;
    float grow = clamp((uProgress - (0.14 + fi * 0.05)) / 0.28, 0.0, 1.0);
    vec2 v0 = polar2(th, 0.785);
    webD = min(webD, traceSeg(wp, v0, polar2(th + TAU / 3.0, 0.785), grow));
    webD = min(webD, traceSeg(wp, v0, polar2(th + TAU / 6.0, 0.785), grow));
  }
  vec2 web = sigilLine(webD, 0.0020, px) * smoothstep(0.36, 0.41, r) * (1.0 - smoothstep(0.55, 0.60, r)) * 0.75;

  // 四枚軌道小封印徽章（含避讓 clearance，僅對大招／土系或高細節強化）
  vec2 bp = rot2(-tSpin * 1.15) * vDisk;
  float ba = atan(bp.y, bp.x);
  float bid = mod(floor((ba + PI * 0.25) / (PI * 0.5)) + 4.0, 4.0);
  vec2 bq = rot2(-bid * PI * 0.5) * bp - vec2(0.655, 0.0);
  float br = length(bq);
  float bReveal = smoothstep(0.32 + bid * 0.08, 0.54 + bid * 0.08, uProgress);
  float badgeD = min(abs(br - 0.105), abs(br - 0.082));
  badgeD = min(badgeD, abs(abs(bq.x) + abs(bq.y) - 0.056) * 0.7071);
  vec2 badge = sigilLine(badgeD, 0.0028, px) * bReveal;
  float clearance = mix(1.0, smoothstep(0.105, 0.118, br), bReveal);

  // 4) 內符文環（32 枚符文，加速反轉）
  vec2 ip = rot2(tSpin * 1.45) * vDisk;
  float ia = mod(atan(ip.y, ip.x) + TAU, TAU);
  float iSlot = floor(ia / (TAU / 32.0));
  float iLocal = mod(ia, TAU / 32.0) - PI / 32.0;
  vec2 iq = vec2(sin(iLocal) * r, cos(iLocal) * r - 0.495);
  float iProg = clamp((uProgress - (0.18 + iSlot / 32.0 * 0.36)) / 0.22, 0.0, 1.0);
  vec2 innerRunes = vec2(0.0);
  if (abs(r - 0.495) < 0.048 && iProg > 0.01) {
    float id = runeGlyph(iq / vec2(0.022, 0.030), iSlot * 7.0 + uElement * 5.0, iProg) * 0.022;
    innerRunes = sigilLine(id, 0.0020, px) * smoothstep(0.0, 0.15, iProg);
  }
  innerRunes = max(innerRunes, (sigilLine(r - 0.545, 0.0024, px) + sigilLine(r - 0.442, 0.0022, px)) * smoothstep(0.14, 0.42, uProgress) * 0.72);

  // 5) 中央元素專屬徽紋
  vec2 cp = rot2(-tSpin * 0.4) * vDisk;
  float cReveal = smoothstep(0.10, 0.52, uProgress);
  float centerD = elementCenterGlyph(cp, uElement, cReveal);
  vec2 center = sigilLine(centerD, 0.0036, px) * smoothstep(0.08, 0.24, uProgress);
  center = max(center, sigilLine(r - 0.365, 0.0028, px) * sweepMask * 0.85);

  // 脈衝波由中心向外掃過法陣（darkchain beat 技法）
  float beatWave = exp(-pow((r - (0.12 + uBeat * 0.88)) * 7.5, 2.0)) * uBeat;
  float coreInk = max(max(frame.x, center.x * 1.15), max(badge.x * 1.1, max(outerRunes.x, max(innerRunes.x, web.x)) * clearance));
  float haloGlow = (frame.y * 0.7 + center.y * 0.95 + badge.y * 0.85 + (outerRunes.y * 0.65 + innerRunes.y * 0.65 + web.y * 0.45) * clearance);
  float baseWash = exp(-r * r * 2.4) * (0.09 + 0.14 * uProgress + 0.14 * uBeat);

  float energy = (coreInk * 1.35 + haloGlow * (0.48 + uBeat * 0.35 + uCompress * 0.45) + beatWave * 0.42 + baseWash) * uDetail;
  // 防過曝壓縮（VISUAL_STANDARD §4：1 - exp(-x)）
  vec3 tint = mix(uPrimary, uInlay, clamp(center.x * 0.65 + badge.x * 0.55 + beatWave * 0.5, 0.0, 1.0));
  vec3 col = mix(tint, uHotCore, clamp(coreInk * 0.52 + uBeat * 0.28 + uRelease * 0.65, 0.0, 0.92));
  vec3 hdr = (1.0 - exp(-col * (1.25 + energy * 1.15))) * (1.35 + uBeat * 0.55 + uRelease * 0.85);
  float alpha = clamp((coreInk * 0.95 + haloGlow * 0.46 + baseWash) * uAlpha * (1.0 - uTier * 0.25), 0.0, 0.98);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(hdr, alpha);
}
`;

/** 角色周身升騰的垂直符文光環（InstancedBufferGeometry 一次繪製 4 環，1 draw call） */
export const VERT_RING_VERT = /* glsl */ `
attribute vec4 aRing; // x=索引(0..3), y=半徑係數, z=轉速方向(+/-), w=初始相位
uniform float uTime;
uniform float uProgress;
uniform float uCompress;
uniform float uBaseRadius;
varying vec2 vUv;
varying float vRingFade;
varying float vRingId;
varying float vSpinDir;

void main() {
  vUv = uv;
  vRingId = aRing.x;
  vSpinDir = aRing.z;
  float delay = aRing.x * 0.14;
  float localP = clamp((uProgress - delay) / max(0.22, 1.0 - delay), 0.0, 1.0);
  // 環由腳底升騰至胸口與頭頂，並於尾段向內緊縮
  float rise = pow(localP, 0.78) * (0.55 + aRing.x * 0.56);
  float r = uBaseRadius * aRing.y * (1.08 - localP * 0.18) * (1.0 - uCompress * 0.32);
  float bandH = (0.14 + aRing.x * 0.035) * (1.0 + uCompress * 0.25);
  float ang = uv.x * 6.28318530718 + uTime * (1.25 + aRing.x * 0.45) * aRing.z + aRing.w;
  vec3 p = vec3(cos(ang) * r, 0.14 + rise + (uv.y - 0.5) * bandH, sin(ang) * r);
  vRingFade = smoothstep(0.0, 0.18, localP) * (1.0 - smoothstep(0.88, 1.0, localP) * 0.15);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const VERT_RING_FRAG = SIGIL_COMMON_GLSL + /* glsl */ `
uniform float uProgress;
uniform float uBeat;
uniform float uAlpha;
uniform float uElement;
uniform vec3 uPrimary;
uniform vec3 uInlay;
uniform vec3 uHotCore;
varying vec2 vUv;
varying float vRingFade;
varying float vRingId;
varying float vSpinDir;

void main() {
  if (vRingFade * uAlpha < 0.004) discard;
  float px = max(fwidth(vUv.y) * 1.1, 0.004);
  float y = vUv.y * 2.0 - 1.0;
  // 上下雙邊框＋中央循環符文帶
  vec2 rails = sigilLine(abs(y) - 0.86, 0.045, px) + sigilLine(abs(y) - 0.68, 0.025, px) * 0.6;
  float count = 20.0 + vRingId * 4.0;
  float cell = fract(vUv.x * count);
  float idx = floor(vUv.x * count);
  vec2 gq = vec2((cell - 0.5) * 1.85, y / 0.58);
  float strokeP = clamp(uProgress * 1.45 - vRingId * 0.12, 0.0, 1.0);
  float gd = runeGlyph(gq, idx * 3.0 + vRingId * 5.0 + uElement * 2.0, strokeP);
  vec2 rune = sigilLine(gd, 0.085, px * 2.6) * step(abs(y), 0.62);
  float ink = max(rails.x, rune.x);
  float glow = rails.y * 0.55 + rune.y * 0.85 + exp(-y * y * 4.5) * 0.22;
  float alpha = clamp((ink * 0.92 + glow * 0.48) * vRingFade * uAlpha, 0.0, 0.95);
  if (alpha < 0.005) discard;
  vec3 tint = mix(uPrimary, uInlay, clamp(rune.x * 0.7 + uBeat * 0.35, 0.0, 1.0));
  vec3 col = mix(tint, uHotCore, clamp(ink * 0.45 + uBeat * 0.3, 0.0, 0.85));
  vec3 hdr = (1.0 - exp(-col * (1.35 + ink + uBeat * 0.6))) * (1.45 + uBeat * 0.55);
  gl_FragColor = vec4(hdr, alpha);
}
`;

/** 遠端地面目標鎖定法陣（土系隕石／大招專用，meteor-strike 鎖定外內環＋箭頭收束） */
export const TARGET_SIGIL_VERT = /* glsl */ `
uniform float uProgress;
uniform float uCompress;
uniform float uRadius;
varying vec2 vDisk;
void main() {
  vDisk = position.xy;
  float open = smoothstep(0.0, 0.24, uProgress);
  float s = (0.48 + 0.52 * (1.0 - pow(1.0 - open, 3.0))) * (1.0 - uCompress * 0.18);
  vec3 p = vec3(position.x * uRadius * s, 0.04, position.y * uRadius * s);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const TARGET_SIGIL_FRAG = SIGIL_COMMON_GLSL + /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uBeat;
uniform float uCompress;
uniform float uAlpha;
uniform float uElement;
uniform vec3 uPrimary;
uniform vec3 uInlay;
uniform vec3 uHotCore;
varying vec2 vDisk;

void main() {
  float r = length(vDisk);
  if (r > 1.0 || uAlpha < 0.003) discard;
  float a = atan(vDisk.y, vDisk.x);
  float px = max(length(fwidth(vDisk)) * 0.7, 0.0008);
  float spin = uTime * (0.75 + uCompress * 3.8);

  // 外圈雙鎖定環＋內反轉環
  vec2 rings = sigilLine(r - 0.96, 0.007, px) + sigilLine(r - 0.90, 0.0035, px) * 0.75;
  rings = max(rings, sigilLine(r - 0.68, 0.0055, px) + sigilLine(r - 0.34, 0.004, px) * 0.8);

  // 8 枚向內收束的鎖定箭標（meteor-strike 預警箭頭技法）
  vec2 cp = rot2(spin * 0.5) * vDisk;
  float ca = mod(atan(cp.y, cp.x) + PI / 8.0, TAU / 8.0) - PI / 8.0;
  vec2 cv = polar2(abs(ca), r);
  float lockR = mix(0.84, 0.44, smoothstep(0.2, 1.0, uProgress));
  float chev = min(
    sdSegment(cv, vec2(lockR - 0.08, 0.0), vec2(lockR + 0.04, 0.055)),
    sdSegment(cv, vec2(lockR + 0.04, 0.055), vec2(lockR + 0.01, 0.0))
  );
  vec2 chevLine = sigilLine(chev, 0.005, px);

  // 倒數進度填滿環（r 由內向外隨 uProgress 推進）
  float fillEdge = 0.06 + uProgress * 0.88;
  float fillMask = smoothstep(fillEdge + 0.02, fillEdge - 0.02, r) * (0.14 + uBeat * 0.14);
  vec2 frontRing = sigilLine(r - fillEdge, 0.006, px);

  // 外環 36 符文（反向旋轉）
  vec2 rp = rot2(-spin * 0.8) * vDisk;
  float ra = mod(atan(rp.y, rp.x) + TAU, TAU);
  float rSlot = floor(ra / (TAU / 36.0));
  float rLocal = mod(ra, TAU / 36.0) - PI / 36.0;
  vec2 rq = vec2(sin(rLocal) * r, cos(rLocal) * r - 0.79);
  vec2 runes = vec2(0.0);
  if (abs(r - 0.79) < 0.055) {
    float rd = runeGlyph(rq / vec2(0.026, 0.036), rSlot * 5.0 + uElement * 4.0, smoothstep(0.05, 0.55, uProgress)) * 0.026;
    runes = sigilLine(rd, 0.0028, px);
  }

  float centerD = elementCenterGlyph(rot2(-spin * 0.45) * vDisk, uElement, smoothstep(0.1, 0.6, uProgress));
  vec2 center = sigilLine(centerD, 0.0045, px);

  float ink = max(max(rings.x, chevLine.x * 1.15), max(frontRing.x * 1.1, max(runes.x, center.x)));
  float glow = rings.y * 0.65 + chevLine.y * 0.8 + frontRing.y * 0.85 + runes.y * 0.55 + center.y * 0.8 + fillMask;
  float alpha = clamp((ink * 0.95 + glow * 0.42) * uAlpha, 0.0, 0.96);
  if (alpha < 0.004) discard;
  vec3 tint = mix(uPrimary, uInlay, clamp(chevLine.x + frontRing.x * 0.7 + uBeat * 0.3, 0.0, 1.0));
  vec3 col = mix(tint, uHotCore, clamp(ink * 0.5 + uCompress * 0.35, 0.0, 0.9));
  vec3 hdr = (1.0 - exp(-col * (1.3 + ink * 1.1 + uBeat * 0.6))) * (1.45 + uBeat * 0.5 + uCompress * 0.55);
  gl_FragColor = vec4(hdr, alpha);
}
`;

/** 釋放瞬間地面擴散衝擊波環（arcane-arrow-release-wave 技法，1 draw call） */
export const SHOCKWAVE_VERT = /* glsl */ `
uniform float uRadius;
varying vec2 vP;
void main() {
  vP = position.xy;
  vec3 p = vec3(position.x * uRadius, 0.045, position.y * uRadius);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const SHOCKWAVE_FRAG = /* glsl */ `
uniform float uReleaseAge;
uniform float uAlpha;
uniform vec3 uPrimary;
uniform vec3 uInlay;
uniform vec3 uHotCore;
varying vec2 vP;

void main() {
  float r = length(vP);
  if (r > 0.99 || uAlpha < 0.003) discard;
  float t = clamp(uReleaseAge, 0.0, 1.0);
  float front = 0.14 + 0.82 * (1.0 - pow(1.0 - t, 2.7));
  float a = atan(vP.y, vP.x + 1e-5);
  front += 0.016 * sin(7.0 * a - 9.0 * t) + 0.008 * sin(15.0 * a + 6.0 * t);
  float d = abs(r - front);
  float ring = 1.0 - smoothstep(0.010, 0.036, d);
  float echo = 1.0 - smoothstep(0.006, 0.022, abs(r - front + 0.085));
  float gate = smoothstep(-0.75, -0.20, cos(6.0 * a - 6.5 * t) + 0.35 * cos(11.0 * a + 3.0 * t));
  float alpha = (ring * gate + 0.62 * echo + 0.45 * exp(-36.0 * d) * gate) * pow(1.0 - t, 1.35) * uAlpha;
  if (alpha < 0.004) discard;
  vec3 col = mix(uPrimary, uInlay, ring * 0.55);
  col = mix(col, uHotCore, clamp(ring * (1.0 - t * 0.6) + echo * 0.5, 0.0, 0.92));
  gl_FragColor = vec4((1.0 - exp(-col * 1.8)) * 1.9, alpha);
}
`;
