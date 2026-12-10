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
  // 凹凸石面：三層噪聲沿法線推出——低頻大起伏令輪廓似一嚿唔規則石塊，唔再似一粒波
  float lump = n3(position * 1.3 + 3.7) * 0.42 + n3(position * 3.1) * 0.14 + n3(position * 7.3) * 0.05;
  vec3 p = position * (0.74 + lump);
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
  // 裂縫芯（窄、黃白）＋裂縫餘熱（闊、暗紅滲入石殼）——Gary「仲未夠似」：之前得平均幼線，似爆殼蛋
  float crackCore = 1.0 - smoothstep(0.008, 0.03, r1);
  crackCore = max(crackCore, (1.0 - smoothstep(0.006, 0.022, r2)) * 0.55);
  float crackGlow = 1.0 - smoothstep(0.03, 0.16, r1);
  // 大片熔化區：低頻噪聲決定邊幾塊仲係液態熔岩（大約兩成表面），慢慢流動
  float molten = smoothstep(0.63, 0.78, n3(vObj * 1.5 + vec3(uTime * 0.12, -uTime * 0.2, 0.0)));
  // 熔岩表面紋理：流動波紋，橙 ↔ 黃
  float flow = n3(vObj * 5.5 + vec3(0.0, -uTime * 0.9, uTime * 0.3));
  vec3 lava = mix(vec3(1.0, 0.24, 0.02), vec3(1.0, 0.72, 0.18), flow);
  lava = mix(lava, vec3(1.0, 0.92, 0.6), crackCore * 0.6);
  float pulse = 0.8 + 0.2 * sin(uTime * 4.0 + n3(vObj * 3.0) * 6.28);
  // 外殼：灰黑玄武岩（冷卻咗嘅熔岩），半蘭伯特打光
  float grain = n3(vObj * 11.0);
  vec3 crust = mix(vec3(0.035, 0.03, 0.03), vec3(0.11, 0.085, 0.075), grain);
  vec3 L = normalize(vec3(0.35, 0.8, 0.45));
  float ndl = clamp(dot(vNView, L) * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = crust * (0.3 + 1.0 * ndl);
  // 裂縫附近石殼被燒到暗紅
  col += vec3(0.55, 0.07, 0.01) * crackGlow * crackGlow * 0.9;
  // 熔化區同裂縫芯：自發光熔岩（喺 bloom 入面發亮）
  float hot = max(crackCore, molten);
  col = mix(col, lava * 2.1 * pulse, hot);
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
