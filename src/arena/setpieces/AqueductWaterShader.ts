/**
 * 石拱水道橋面流水著色器（與瀑布水簾同一套 Cel 水色寫法，參考 WaterfallCurtainShader 嘅條紋 + styleStep）：
 * - uv.x = 沿水道前進距離（米，0 = 島側源頭）；uv.y = 橫跨水道 0..1（1 = 側槽溢流嗰邊）
 * - aChan.x = 距斷口出水口（米）；aChan.y = 距側槽溢流點沿水道距離（米，有正負）；aChan.zw = 水流方向 XZ
 * 水體半透明（邊緣淺水透出槽底濕石），流紋全部由 uTime 推動，冇螢幕抖色。
 */
export const AQUEDUCT_WATER_VERT = /* glsl */ `
attribute vec4 aChan;
uniform float uTime;
varying vec2 vUv;
varying vec4 vChan;
varying vec3 vWorldPos;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vChan = aChan;
  vec3 pos = position;
  // 細微順流起伏：中央最大、貼石檻位置歸零（水面唔會穿出槽壁）
  float acr = uv.y * 2.0 - 1.0;
  float edgeDamp = 1.0 - acr * acr;
  pos.y += sin(uv.x * 2.6 - uTime * 4.2 + acr * 1.3) * 0.010 * edgeDamp;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const AQUEDUCT_WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uColDeep;
uniform vec3 uColBody;
uniform vec3 uColPale;
uniform vec3 uColFoam;
uniform vec3 uGlintGold;
uniform vec3 uGlintPink;

varying vec2 vUv;
varying vec4 vChan;
varying vec3 vWorldPos;
varying vec3 vViewDir;

const float HALF_W = 0.65;   // 水面半寬（米）
const float FLOW_MAIN = 0.95; // 主流紋速度（米/秒）
const float FLOW_FINE = 1.60; // 細流紋速度（米/秒）

float aqHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float aqNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(aqHash(i), aqHash(i + vec2(1.0, 0.0)), u.x),
             mix(aqHash(i + vec2(0.0, 1.0)), aqHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float aqRidge(vec2 p) {
  float r = 1.0 - abs(aqNoise(p) * 2.0 - 1.0);
  return r * r;
}
float styleStep(float edge, float val) {
  float aa = clamp(fwidth(val) * 1.25, 0.014, 0.05);
  return smoothstep(edge - aa, edge + aa, val);
}
// 水面高度場（沿流向拉長；用嚟推法線做反光，唔改幾何）
float aqHeight(vec2 p, float t) {
  return aqNoise(vec2((p.x - t * FLOW_MAIN) * 1.1, p.y * 6.0)) * 0.7
       + aqNoise(vec2((p.x - t * FLOW_FINE) * 2.3, p.y * 11.0 + 4.0)) * 0.3;
}

void main() {
  float t = uTime;
  float acr = vUv.y * 2.0 - 1.0;
  float edgeM = (1.0 - abs(acr)) * HALF_W;            // 距石檻距離（米）
  float slow = mix(0.55, 1.0, smoothstep(0.0, 0.35, edgeM)); // 貼邊邊界層流得慢啲
  vec2 p = vec2(vUv.x, acr * HALF_W);

  // 1) 順流拉長條紋：低頻沿水道、高頻橫跨（流紋方向 = 水道方向）
  float warp = (aqNoise(vec2(p.x * 0.8 - t * 0.6, p.y * 3.0)) - 0.5) * 0.35;
  float streakA = aqRidge(vec2((p.x - t * FLOW_MAIN * slow) * 0.9, (p.y + warp * 0.3) * 9.0));
  float streakB = aqRidge(vec2((p.x - t * FLOW_FINE * slow) * 1.7 + 3.1, (p.y - warp * 0.2) * 17.0 + 5.7));
  float bodyN = aqNoise(vec2((p.x - t * 0.7) * 0.45, p.y * 2.5 + 9.0));

  // 2) 3 階 Cel 水色：深青 → 青藍水體 → 淡水綠流紋亮線
  vec3 col = mix(uColDeep, uColBody, styleStep(0.42, bodyN * 0.55 + streakA * 0.45));
  float shallow = 1.0 - smoothstep(0.04, 0.30, edgeM);
  col = mix(col, uColPale, shallow * 0.35);
  col = mix(col, uColPale, styleStep(0.80, streakB) * 0.65);

  // 3) 白沫只喺：貼石檻細邊、斷口出水口、側槽溢流位
  float nF = aqNoise(vec2((p.x - t * FLOW_MAIN * 0.6) * 3.2, p.y * 14.0));
  float edgeFoam = 1.0 - smoothstep(0.015, 0.06 + nF * 0.06, edgeM);
  float tipFoam = (1.0 - smoothstep(0.0, 0.85, vChan.x)) * (0.55 + 0.6 * nF);
  float spillFoam = exp(-vChan.y * vChan.y * 2.2) * smoothstep(0.35, 0.95, acr) * (0.5 + 0.7 * nF);
  float foam = styleStep(0.55, max(edgeFoam * (0.7 + 0.5 * nF), max(tipFoam, spillFoam)));
  col = mix(col, uColFoam, foam);

  // 4) 夕陽高光：有限差分推法線 → 暖金／粉紅細碎掠光（cel 門檻，穩定唔閃）
  float eps = 0.06;
  float hC = aqHeight(p, t);
  float gX = (aqHeight(p + vec2(eps, 0.0), t) - hC) / eps;
  float gY = (aqHeight(p + vec2(0.0, eps), t) - hC) / eps;
  vec3 T = normalize(vec3(vChan.z, 0.0, vChan.w));
  vec3 B = vec3(-T.z, 0.0, T.x);
  vec3 N = normalize(vec3(0.0, 1.0, 0.0) - (T * gX + B * gY) * 0.09);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  vec3 glintCol = mix(uGlintGold, uGlintPink, clamp(fresnel * 1.6, 0.0, 1.0));
  float sheen = pow(ndh, 14.0) * 0.16;
  float glint = styleStep(0.45, pow(ndh, 90.0)) * 0.45 * (1.0 - foam);
  col = mix(col, uFogColor, fresnel * 0.22); // 天色反射（霞霧紫粉）
  col += glintCol * (sheen + glint);

  // 5) 遠距大氣透視（同瀑布一致）
  float camDist = length(vWorldPos - cameraPosition);
  float d = max(0.0, camDist - 52.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d * 0.85);
  col = mix(col, uFogColor * 0.82, clamp(fogF * 0.65, 0.0, 0.72));

  // 6) 半透明：中央 0.82、近邊淺水 0.55 透出槽底石；白沫同斜視反光較實
  float alpha = mix(0.82, 0.55, shallow);
  alpha = max(alpha + fresnel * 0.12, foam * 0.94);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
}
`;
