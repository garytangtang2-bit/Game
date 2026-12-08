/**
 * 石拱水道橋面流水著色器（與瀑布水簾共用 3 階 Cel 水色：亮白泡沫 / 淡藍水體 / 淡紫影）：
 * UV.x 沿水道前進方向（0 = 島側源頭，1 = 斷口／出水口）、UV.y 橫跨水道寬度。
 */
export const AQUEDUCT_WATER_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec3 pos = position;
  pos.y += sin(uv.x * 26.0 - uTime * 5.2 + uv.y * 5.0) * 0.025;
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

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vViewDir;

float aqHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float aqNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(aqHash(i), aqHash(i + vec2(1.0, 0.0)), u.x),
    mix(aqHash(i + vec2(0.0, 1.0)), aqHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float aqStep(float edge, float val) {
  float aa = clamp(fwidth(val) * 1.2, 0.015, 0.05);
  return smoothstep(edge - aa, edge + aa, val);
}

void main() {
  float flowT = uTime * 1.65;
  float n1 = aqNoise(vec2(vUv.x * 14.0 - flowT * 1.4, vUv.y * 6.5));
  float n2 = aqNoise(vec2(vUv.x * 28.0 - flowT * 2.2, vUv.y * 12.0 + n1 * 1.4));
  float bankFoam = smoothstep(0.32, 0.49, abs(vUv.y - 0.5)) * 0.65;
  float tipFoam = smoothstep(0.84, 1.0, vUv.x) * 0.55;
  float sig = n1 * 0.52 + n2 * 0.34 + bankFoam + tipFoam;

  vec3 colShadow = vec3(0.49, 0.50, 0.76);
  vec3 colMid    = vec3(0.66, 0.85, 0.97);
  vec3 colWhite  = vec3(0.98, 0.96, 0.99);

  vec3 col = mix(colShadow, colMid, aqStep(0.40, sig));
  col = mix(col, colWhite, aqStep(0.74, sig));

  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  float spec = pow(max(dot(normalize(L + V), vec3(0.0, 1.0, 0.0)), 0.0), 18.0);
  col += vec3(1.0, 0.86, 0.70) * spec * 0.42;

  float camDist = length(vWorldPos - cameraPosition);
  float d = max(0.0, camDist - 52.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d * 0.85);
  col = mix(col, uFogColor * 0.82, clamp(fogF * 0.65, 0.0, 0.72));

  gl_FragColor = vec4(col, 1.0);
}
`;
