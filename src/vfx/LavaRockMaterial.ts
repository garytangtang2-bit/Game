import { ShaderMaterial } from 'three';

/**
 * Gary 2026-12-10：「熔岩球好唔似熔岩，好似光球」
 * → 熔岩石殼材質：實心、深色玄武岩外殼（凹凸頂點位移）＋裂縫透出流動嘅橙黃熔岩光＋背光邊緣熱暈。
 * 唔用加色發光（加色先會似光球），不透明寫深度，裂縫靠自發光喺 bloom 入面發亮。
 * 平時跟熔岩球一齊縮到 0.0001 留喺場景，開場預熱已經編譯。
 */
const VERT = /* glsl */ `
uniform float uTime;
varying vec3 vObj;
varying vec3 vNView;
varying vec3 vViewDir;
float h3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y),
    f.z);
}
void main() {
  vObj = position;
  // 凹凸石面：兩層噪聲沿法線推出，輪廓唔再係完美圓球
  float lump = n3(position * 2.3) * 0.16 + n3(position * 5.1) * 0.06;
  vec3 p = position * (0.92 + lump);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vNView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform float uTime;
varying vec3 vObj;
varying vec3 vNView;
varying vec3 vViewDir;
float h3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y),
    f.z);
}
void main() {
  // 裂縫：脊狀噪聲（|n-0.5| 細嘅位置＝裂縫），兩個尺度疊加，熔岩喺裂縫入面慢慢流
  vec3 q = vObj * 3.2 + vec3(0.0, uTime * 0.35, 0.0);
  float r1 = abs(n3(q) - 0.5);
  float r2 = abs(n3(q * 2.3 + 7.1) - 0.5);
  float crack = 1.0 - smoothstep(0.012, 0.05, r1);
  crack = max(crack, (1.0 - smoothstep(0.008, 0.032, r2)) * 0.6);
  // 熔岩光脈動：裂縫亮度隨時間同位置起伏
  float pulse = 0.75 + 0.25 * sin(uTime * 5.0 + n3(vObj * 4.0) * 6.28);
  // 外殼：深啡黑玄武岩，帶少少暗紅（受熱），簡單半蘭伯特打光
  float grain = n3(vObj * 9.0);
  vec3 crust = mix(vec3(0.05, 0.025, 0.02), vec3(0.16, 0.07, 0.04), grain);
  vec3 L = normalize(vec3(0.35, 0.8, 0.45));
  float ndl = clamp(dot(vNView, L) * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = crust * (0.35 + 0.9 * ndl);
  // 裂縫熔岩：深橙 → 黃白（越窄越熱）
  vec3 lava = mix(vec3(1.0, 0.28, 0.03), vec3(1.0, 0.82, 0.35), crack * crack);
  col = mix(col, lava * 2.2 * pulse, crack);
  // 邊緣熱暈：輪廓一圈暗紅熱氣，令佢喺遠處都讀得出「熱」
  float rim = pow(1.0 - clamp(dot(vNView, vViewDir), 0.0, 1.0), 2.5);
  col += vec3(0.9, 0.18, 0.02) * rim * 0.5;
  gl_FragColor = vec4(col, 1.0);
}`;

export function makeLavaRockMat(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    toneMapped: false,
  });
}
