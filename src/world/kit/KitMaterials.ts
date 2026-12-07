import {
  CanvasTexture, ClampToEdgeWrapping, Color, DataTexture, DoubleSide, Vector3, LinearFilter, LinearMipmapLinearFilter, Material, MeshBasicMaterial,
  MeshStandardMaterial, NoColorSpace, RepeatWrapping, RGBAFormat, SRGBColorSpace, type WebGLProgramParametersWithUniforms,
} from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import { windUniforms } from '../Wind';
import type { SignageTextures, TextureLibrary } from './TextureLibrary';

/** 江南場景材質鍵 */
export type KitMatKey =
  | 'plaster' | 'bluestone' | 'paving' | 'stone' | 'woodDark' | 'woodWeathered' | 'bark'
  | 'roof' | 'roofFlat' | 'ridge'
  | 'lattice' | 'glow' | 'iron' | 'ceramic'
  | 'willow' | 'mat' | 'boatWood' | 'interior'
  | 'sign' | 'cloth';

/** 每種材質貼圖覆蓋的公尺數（GeoBatch 以此換算 UV） */
export const KIT_TILES: Record<KitMatKey, number> = {
  plaster: 2.2,
  bluestone: 2.3,
  paving: 8,
  stone: 1.9,
  woodDark: 1.4,
  woodWeathered: 1.6,
  bark: 1.2,
  roof: 1,
  roofFlat: 1,
  ridge: 1,
  lattice: 0.6,
  glow: 1,
  iron: 1,
  ceramic: 1,
  willow: 1,
  mat: 0.5,
  boatWood: 1.6,
  interior: 1.4,
  // 圖集：UV 直接是圖集座標
  sign: 1,
  cloth: 1,
};

/** 水面高度（公尺），石材在此附近有濕痕與青苔 */
export const WATER_LEVEL = -1.55;

// ───────────────────────── 共用 GLSL ─────────────────────────

const NOISE_GLSL = /* glsl */ `
float kHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float kNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(kHash12(i), kHash12(i + vec2(1.0, 0.0)), u.x),
             mix(kHash12(i + vec2(0.0, 1.0)), kHash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

/** 在頂點 shader 加上世界座標與 aux 屬性的 varying */
function patchVertexCommon(shader: WebGLProgramParametersWithUniforms, withAux: boolean): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vKitW;
${withAux ? 'attribute vec2 aux;\nvarying vec2 vKitAux;' : ''}`,
    )
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>
#ifdef USE_INSTANCING
  vKitW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vKitW = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
${withAux ? 'vKitAux = aux;' : ''}`,
    );
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <common>',
    `#include <common>
varying vec3 vKitW;
${withAux ? 'varying vec2 vKitAux;' : ''}
${NOISE_GLSL}`,
  );
}

/**
 * 大尺度色差：以世界座標低頻雜訊微調明暗，打破貼圖重複感。
 * 另外加上水線：WATER_LEVEL 以上 0.6m 內變暗、偏青（濕痕與青苔）。
 */
function macroVariation(waterline: boolean, saturation = 1, withAux = false) {
  return (shader: WebGLProgramParametersWithUniforms): void => {
    patchVertexCommon(shader, withAux);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
{
  ${saturation !== 1 ? `diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, ${saturation.toFixed(2)});` : ''}
  float kv = kNoise(vKitW.xz * 0.23 + vKitW.y * 0.17) * 0.65 + kNoise(vKitW.xz * 1.7 + vKitW.y) * 0.35;
  diffuseColor.rgb *= mix(0.82, 1.1, kv);
  ${waterline ? `
  float kWet = 1.0 - smoothstep(${WATER_LEVEL.toFixed(2)} + 0.15, ${WATER_LEVEL.toFixed(2)} + 0.75 + kv * 0.4, vKitW.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.5, 0.4), kWet);` : ''}
}`,
    );
    if (waterline) {
      // 濕的石頭較光滑
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor *= mix(1.0, 0.55, 1.0 - smoothstep(${WATER_LEVEL.toFixed(2)} + 0.1, ${WATER_LEVEL.toFixed(2)} + 0.6, vKitW.y));`,
      );
    }
  };
}

/**
 * 粉牆：乾淨灰泥與斑駁灰泥兩組貼圖混合。
 * aux.x = 距牆腳高度，aux.y = 距牆頂（簷口）深度，皆為公尺。
 *  - 牆腳返潮：自牆腳往上 1.4m 漸淡，邊緣以雜訊打散
 *  - 雨痕：自牆頂往下的垂直條紋（江南白牆最典型的「水墨」痕跡）
 *  - 簷下陰暗：屋簷擋住天光
 */
function plasterPatch(lib: TextureLibrary) {
  return (shader: WebGLProgramParametersWithUniforms): void => {
    patchVertexCommon(shader, true);
    shader.uniforms.kWornMap = { value: lib.plasterWorn.albedo };
    shader.uniforms.kWornNormal = { value: lib.plasterWorn.normal };
    shader.uniforms.kWornArm = { value: lib.plasterWorn.arm };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D kWornMap;
uniform sampler2D kWornNormal;
uniform sampler2D kWornArm;`,
      )
      .replace(
        '#include <map_fragment>',
        `
vec2 kWornUv = vMapUv * 0.73 + 0.31;
float kN = kNoise(vMapUv * 2.3) * 0.6 + kNoise(vMapUv * 7.1) * 0.4;
float kDamp = 1.0 - smoothstep(0.15, 1.5, vKitAux.x - kN * 0.9 + 0.3);
float kStreakN = kNoise(vec2(vMapUv.x * 11.0, vMapUv.y * 0.4)) * 0.7 + kNoise(vec2(vMapUv.x * 31.0, 0.5)) * 0.3;
float kStreak = smoothstep(0.5, 0.82, kStreakN) * (1.0 - smoothstep(0.0, 3.4, vKitAux.y + kN * 1.2));
float kGrime = clamp(kDamp + kStreak * 0.9 + smoothstep(0.66, 0.92, kN) * 0.3, 0.0, 1.0);
vec4 kCol = mix(texture2D(map, vMapUv), texture2D(kWornMap, kWornUv), kGrime);
kCol.rgb *= mix(0.6, 1.0, smoothstep(0.0, 1.0, vKitAux.y));
diffuseColor *= kCol;`,
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec3 mapN = mix(texture2D(normalMap, vNormalMapUv).xyz, texture2D(kWornNormal, kWornUv).xyz, kGrime) * 2.0 - 1.0;',
      )
      .replace(
        'roughnessFactor *= texelRoughness.g;',
        'roughnessFactor *= mix(texelRoughness.g, texture2D(kWornArm, kWornUv).g, kGrime);',
      );
  };
}

/**
 * 黛瓦（小青瓦）程序化細節。UV：u = 沿屋脊公尺，v = 由簷口往上沿坡面公尺。
 *  - 瓦壟：每 ROOF_P 公尺一組（底瓦凹槽 + 蓋瓦凸壟）；ROOF_FLAT 時以法線模擬，否則幾何已有起伏
 *  - 瓦片層疊：每 ROOF_Q 公尺一層，上層瓦下緣蓋住下層，形成細小台階與陰影線
 *  - 每片瓦明暗、偶有舊瓦、凹槽積青苔
 * 遠處以 fwidth 淡出高頻細節，避免摩爾紋。
 */
function roofPatch(mode: 'geo' | 'flat' | 'ridge') {
  return (shader: WebGLProgramParametersWithUniforms): void => {
    patchVertexCommon(shader, false);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
const float ROOF_P = ${ROOF_TILE_PITCH.toFixed(3)};
const float ROOF_Q = ${ROOF_COURSE.toFixed(3)};`,
      )
      .replace(
        '#include <map_fragment>',
        `
vec2 kRu = vNormalMapUv;
${mode === 'ridge'
    ? `
float kS = fract(kRu.x / 0.055);
float kR = 0.5;
vec2 kCell = vec2(floor(kRu.x / 0.055), floor(kRu.y / 0.4));
float kFade = clamp(1.0 - fwidth(kRu.x / 0.055) * 1.2, 0.0, 1.0);
float kCover = 0.0;`
    : `
float kS = fract(kRu.x / ROOF_P);
float kR = fract(kRu.y / ROOF_Q);
vec2 kCell = vec2(floor(kRu.x / ROOF_P), floor(kRu.y / ROOF_Q));
float kFade = clamp(1.0 - max(fwidth(kRu.y / ROOF_Q), fwidth(kRu.x / ROOF_P)) * 1.3, 0.0, 1.0);
float kCover = smoothstep(0.56, 0.64, kS);`}
float kH1 = kHash12(kCell);
vec3 kTile = vec3(0.075, 0.078, 0.086) * (0.72 + 0.5 * kH1);
kTile = mix(kTile, vec3(0.135, 0.12, 0.105), step(0.94, kHash12(kCell + 17.0)) * 0.85);
kTile *= mix(1.0, 1.22, kCover);
float kM = kNoise(kRu * 0.8 + 3.0) * kNoise(kRu * 2.7 + 11.0);
kTile = mix(kTile, vec3(0.06, 0.075, 0.04), smoothstep(0.22, 0.55, kM) * (1.0 - kCover) * 0.75);
// 瓦片下緣台階的陰影線（kR 接近 1：被上一層瓦蓋住的位置）
float kAo = mix(1.0, 0.42, smoothstep(0.8, 1.0, kR) * kFade);
${mode === 'ridge' ? 'kAo = mix(1.0, 0.55, (1.0 - smoothstep(0.0, 0.18, kS)) * kFade);' : ''}
// 遠距離時細節淡出，以平均值代替
kAo = mix(0.86, kAo, kFade);
diffuseColor.rgb *= kTile * kAo;`,
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        `vec3 mapN = vec3(0.0, 0.0, 1.0);
${mode === 'ridge'
    ? 'mapN.x = (kS - 0.5) * 1.6 * kFade;'
    : `
// 層疊：每片瓦往下緣翹起 → 沿 v 的固定斜率；下緣厚度面朝下坡
mapN.y += (0.07 - (1.0 - smoothstep(0.0, 0.07, kR)) * 1.4) * kFade;
${mode === 'flat'
    ? `
// 瓦壟起伏的導數（與 Roof.ts 的剖面函數一致）
float kDh = kS < 0.6
  ? -0.03 * 3.14159 / 0.6 * cos(3.14159 * kS / 0.6)
  : 0.05 * 3.14159 / 0.4 * cos(3.14159 * (kS - 0.6) / 0.4);
mapN.x -= kDh / ROOF_P * kFade * 0.8;`
    : ''}
mapN.xy += (vec2(kHash12(kCell + 3.0), kHash12(kCell + 5.0)) - 0.5) * 0.12 * kFade;`}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(0.5 + 0.22 * kH1 + smoothstep(0.22, 0.55, kM) * 0.25, 0.0, 1.0);`,
      );
  };
}

/** 瓦壟間距與瓦片層距（Roof.ts 幾何也用同一組數值） */
export const ROOF_TILE_PITCH = 0.24;
export const ROOF_COURSE = 0.2;

/** 1×1 平坦法線貼圖：讓材質啟用切線空間法線路徑，實際法線由 shader 程序化產生 */
function flatNormal(): DataTexture {
  const t = new DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, RGBAFormat);
  t.colorSpace = NoColorSpace;
  t.needsUpdate = true;
  return t;
}

// ───────────────────────── 窗格（程序化貼圖） ─────────────────────────

interface LatticeTextures {
  albedo: CanvasTexture;
  normal: CanvasTexture;
  emissive: CanvasTexture;
}

/**
 * 「步步錦」窗格：木條 + 糊紙。一張貼圖代表 0.6m × 0.6m。
 * 高度圖（木條=1、紙=0）再以 Sobel 求法線，讓木條有立體感。
 */
function createLattice(): LatticeTextures {
  const S = 512;
  const bar = 15; // 木條寬（px）≈ 1.8cm
  const height = document.createElement('canvas');
  height.width = height.height = S;
  const hc = height.getContext('2d', { willReadFrequently: true });
  if (!hc) throw new Error('無法建立 2D canvas');
  hc.fillStyle = '#000';
  hc.fillRect(0, 0, S, S);
  hc.fillStyle = '#fff';
  const rect = (x: number, y: number, w: number, h: number): void => hc.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  // 外框（半寬，與相鄰圖塊拼成完整木條）
  rect(0, 0, S, bar / 2);
  rect(0, S - bar / 2, S, bar / 2);
  rect(0, 0, bar / 2, S);
  rect(S - bar / 2, 0, bar / 2, S);
  // 步步錦：長短木條交錯
  const q = S / 4;
  rect(S / 2 - bar / 2, 0, bar, S * 0.32);
  rect(S / 2 - bar / 2, S * 0.68, bar, S * 0.32);
  rect(0, S / 2 - bar / 2, S * 0.32, bar);
  rect(S * 0.68, S / 2 - bar / 2, S * 0.32, bar);
  rect(q - bar / 2, q * 0.5, bar, q * 1.5);
  rect(q * 3 - bar / 2, q * 2, bar, q * 1.5);
  rect(q * 0.5, q * 3 - bar / 2, q * 1.5, bar);
  rect(q * 2, q - bar / 2, q * 1.5, bar);
  // 中央方框
  rect(S * 0.32, S * 0.32, S * 0.36, bar);
  rect(S * 0.32, S * 0.68 - bar, S * 0.36, bar);
  rect(S * 0.32, S * 0.32, bar, S * 0.36);
  rect(S * 0.68 - bar, S * 0.32, bar, S * 0.36);
  // 卡子花（小方塊）
  for (const [x, y] of [[q, q * 2], [q * 3, q * 2], [q * 2, q], [q * 2, q * 3]] as const) rect(x - bar, y - bar, bar * 2, bar * 2);

  const hData = hc.getImageData(0, 0, S, S).data;
  const hAt = (x: number, y: number): number => (hData[(((y + S) % S) * S + ((x + S) % S)) * 4] ?? 0) / 255;

  // 顏色：木條深褐、紙米白（紙上有些微纖維雜訊）
  const albedo = document.createElement('canvas');
  albedo.width = albedo.height = S;
  const emissive = document.createElement('canvas');
  emissive.width = emissive.height = S;
  const normal = document.createElement('canvas');
  normal.width = normal.height = S;
  const ac = albedo.getContext('2d');
  const ec = emissive.getContext('2d');
  const nc = normal.getContext('2d');
  if (!ac || !ec || !nc) throw new Error('無法建立 2D canvas');
  const aImg = ac.createImageData(S, S);
  const eImg = ec.createImageData(S, S);
  const nImg = nc.createImageData(S, S);
  let seed = 1234;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const h = hAt(x, y);
      const grain = rnd() * 0.08;
      // 木條（含輕微木紋：沿條方向的條紋）
      const wood: [number, number, number] = [52 + grain * 200, 33 + grain * 120, 22 + grain * 80];
      const paper: [number, number, number] = [190 - grain * 160, 172 - grain * 150, 140 - grain * 130];
      aImg.data[i] = paper[0] + (wood[0] - paper[0]) * h;
      aImg.data[i + 1] = paper[1] + (wood[1] - paper[1]) * h;
      aImg.data[i + 2] = paper[2] + (wood[2] - paper[2]) * h;
      aImg.data[i + 3] = 255;
      // 紙透光：靠近木條處較暗（紙張被木條遮擋的陰影）
      const near = Math.max(hAt(x - 6, y), hAt(x + 6, y), hAt(x, y - 6), hAt(x, y + 6));
      const glow = (1 - h) * (1 - near * 0.35) * (0.85 + grain * 1.5);
      eImg.data[i] = eImg.data[i + 1] = eImg.data[i + 2] = Math.round(glow * 255);
      eImg.data[i + 3] = 255;
      // Sobel 法線（木條邊緣圓角）
      const dx = (hAt(x + 1, y - 1) + 2 * hAt(x + 1, y) + hAt(x + 1, y + 1)) - (hAt(x - 1, y - 1) + 2 * hAt(x - 1, y) + hAt(x - 1, y + 1));
      const dy = (hAt(x - 1, y + 1) + 2 * hAt(x, y + 1) + hAt(x + 1, y + 1)) - (hAt(x - 1, y - 1) + 2 * hAt(x, y - 1) + hAt(x + 1, y - 1));
      const k = 1.6;
      const nx = -dx * k;
      const ny = dy * k; // canvas y 向下，OpenGL 法線綠色向上
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nImg.data[i] = Math.round((nx / l * 0.5 + 0.5) * 255);
      nImg.data[i + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
      nImg.data[i + 2] = Math.round((nz / l * 0.5 + 0.5) * 255);
      nImg.data[i + 3] = 255;
    }
  }
  ac.putImageData(aImg, 0, 0);
  ec.putImageData(eImg, 0, 0);
  nc.putImageData(nImg, 0, 0);
  const mk = (c: HTMLCanvasElement, srgb: boolean): CanvasTexture => {
    const t = new CanvasTexture(c);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.anisotropy = 4;
    return t;
  };
  return { albedo: mk(albedo, true), normal: mk(normal, false), emissive: mk(emissive, false) };
}

// ───────────────────────── 柳條與船篷（程序化貼圖） ─────────────────────────

/** 取得 2D context（失敗時直接拋錯，不默默退回） */
function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const g = c.getContext('2d');
  if (!g) throw new Error('無法建立 2D canvas');
  return g;
}

function canvasTexture(c: HTMLCanvasElement, srgb: boolean): CanvasTexture {
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  return t;
}

/**
 * 柳條：一條垂枝（128 × 512 px 代表 0.22m 寬 × 1m 長，沿長度方向無縫重複）。
 * 細長披針形葉片沿枝條左右互生、斜向下垂，顏色由嫩黃綠到深綠，透明背景以 alphaTest 裁切。
 */
function createWillowStrand(): CanvasTexture {
  const W = 128;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = ctx2d(c);
  g.clearRect(0, 0, W, H);
  let seed = 4242;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const stemX = (y: number): number => W / 2 + Math.sin((y / H) * Math.PI * 2) * 5;
  // 葉片：沿 y 每 11px 一片，左右交替；畫在 y-H、y、y+H 三處，保證上下無縫
  const leaves: { x: number; y: number; a: number; l: number; w: number; col: string }[] = [];
  for (let y = 0, side = 1; y < H; y += 9 + rnd() * 5, side = -side) {
    const l = 34 + rnd() * 26;
    const a = side * (0.42 + rnd() * 0.35);
    const t = rnd();
    const r = Math.round(70 + t * 70);
    const gg = Math.round(105 + t * 60);
    const b = Math.round(28 + t * 30);
    leaves.push({ x: stemX(y), y, a, l, w: 4.5 + rnd() * 2.5, col: `rgb(${r},${gg},${b})` });
  }
  const drawLeaf = (x: number, y: number, a: number, l: number, w: number, col: string): void => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = col;
    g.beginPath();
    // 披針形：自葉柄向下，中段最寬，尖端收窄
    g.moveTo(0, 0);
    g.quadraticCurveTo(w, l * 0.35, 0, l);
    g.quadraticCurveTo(-w, l * 0.35, 0, 0);
    g.fill();
    // 中肋稍亮
    g.strokeStyle = 'rgba(200,210,120,0.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, 2);
    g.lineTo(0, l * 0.85);
    g.stroke();
    g.restore();
  };
  for (const dy of [-H, 0, H]) {
    g.strokeStyle = 'rgb(92,84,48)';
    g.lineWidth = 2.2;
    g.beginPath();
    for (let y = 0; y <= H; y += 8) {
      if (y === 0) g.moveTo(stemX(y), y + dy);
      else g.lineTo(stemX(y), y + dy);
    }
    g.stroke();
    for (const lf of leaves) drawLeaf(lf.x, lf.y + dy, lf.a, lf.l, lf.w, lf.col);
  }
  const t = canvasTexture(c, true);
  t.wrapS = ClampToEdgeWrapping;
  return t;
}

/**
 * 烏篷船的竹篾篷：斜紋編織（二上二下），桐油塗黑。256px 代表 0.5m。
 * 回傳顏色與法線（由編織高度求得）。
 */
function createMatWeave(): { albedo: CanvasTexture; normal: CanvasTexture } {
  const S = 256;
  const strip = 8;
  const height = new Float32Array(S * S);
  const shade = new Float32Array(S * S);
  let seed = 99;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const stripTone: number[] = Array.from({ length: (S / strip) * 2 }, () => 0.8 + rnd() * 0.4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = Math.floor(x / strip);
      const j = Math.floor(y / strip);
      // 斜紋：每格依 (i + j) 決定橫篾或直篾在上
      const horizontalOnTop = ((i + j) & 3) < 2;
      const f = horizontalOnTop ? (y % strip) / strip : (x % strip) / strip;
      const bulge = Math.sin(Math.PI * f);
      height[y * S + x] = 0.35 + 0.65 * bulge;
      shade[y * S + x] = (horizontalOnTop ? stripTone[j] ?? 1 : stripTone[(S / strip) + i] ?? 1) * (0.55 + 0.45 * bulge);
    }
  }
  const albedo = document.createElement('canvas');
  const normal = document.createElement('canvas');
  albedo.width = albedo.height = normal.width = normal.height = S;
  const ag = ctx2d(albedo);
  const ng = ctx2d(normal);
  const aImg = ag.createImageData(S, S);
  const nImg = ng.createImageData(S, S);
  const h = (x: number, y: number): number => height[((y + S) % S) * S + ((x + S) % S)] ?? 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      const k = shade[y * S + x] ?? 1;
      aImg.data[o] = Math.round(30 * k);
      aImg.data[o + 1] = Math.round(25 * k);
      aImg.data[o + 2] = Math.round(20 * k);
      aImg.data[o + 3] = 255;
      const dx = h(x + 1, y) - h(x - 1, y);
      const dy = h(x, y + 1) - h(x, y - 1);
      const nx = -dx * 1.5;
      const ny = dy * 1.5;
      const l = Math.hypot(nx, ny, 1);
      nImg.data[o] = Math.round((nx / l * 0.5 + 0.5) * 255);
      nImg.data[o + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
      nImg.data[o + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      nImg.data[o + 3] = 255;
    }
  }
  ag.putImageData(aImg, 0, 0);
  ng.putImageData(nImg, 0, 0);
  return { albedo: canvasTexture(albedo, true), normal: canvasTexture(normal, false) };
}

/**
 * 船隻隨水波起伏（頂點 shader）。aux = 船的中心 (x, z)，以中心雜湊出相位，
 * 讓每艘船節奏不同；以相對中心的位置做出輕微的前後、左右搖擺。
 * 陰影 pass 不做位移（幅度僅數公分，看不出差別）。
 */
function boatBobPatch(shader: WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uTime = windUniforms.uTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
uniform float uTime;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float bPh = fract(sin(dot(aux, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
  vec2 bRel = transformed.xz - aux;
  float bPitch = sin(uTime * 0.8 + bPh) * 0.010;
  float bRoll = sin(uTime * 1.13 + bPh * 1.7) * 0.016;
  transformed.y += sin(uTime * 1.3 + bPh) * 0.022 + bRel.x * bPitch + bRel.y * bRoll;
}`);
}

/**
 * 柳條風動（頂點 shader）。aux.x = 距掛點的垂直距離（公尺），aux.y = 隨機相位。
 * 位移 ∝ 距離²：掛點不動、末梢擺幅最大；加上一陣陣由西向東的陣風。
 * 另在片段 shader 加上逆光透光：視線朝向太陽時，葉片背面泛出暖綠。
 */
function willowPatch(sunDir: Vector3, sunColor: Color) {
  return (shader: WebGLProgramParametersWithUniforms): void => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.uniforms.kSunDir = { value: sunDir };
    shader.uniforms.kSunCol = { value: sunColor };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWindStrength;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float wH = aux.x;
  float wAmp = wH * wH * 0.022 * uWindStrength;
  float wPh = aux.y * 6.2832 + dot(transformed.xz, vec2(0.21, 0.13));
  float wGust = 0.55 + 0.45 * sin(uTime * 0.37 + transformed.x * 0.05);
  vec2 wSway = vec2(sin(uTime * 1.4 + wPh) * 0.7 + wGust * 0.9, cos(uTime * 1.05 + wPh * 1.3) * 0.6);
  transformed.xz += wSway * wAmp;
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 kSunDir;
uniform vec3 kSunCol;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float kBack = pow(max(dot(normalize(vKitW - cameraPosition), kSunDir), 0.0), 4.0);
  totalEmissiveRadiance += diffuseColor.rgb * kSunCol * kBack * 0.55;
}`);
  };
}

/**
 * 布料風動（酒旗、晾曬衣物、布篷）。aux.x = 擺動權重（約為距綁住處的公尺數），aux.y = 相位（0..1）。
 * 位移沿布面法線（布被風吹得一鼓一鼓），兩個不同方向、頻率的波疊加成不規則的飄動，
 * 再加上順風（+x，與柳條相同的西風）的少許偏移；陣風節奏與柳條共用，整個場景的風一致。
 * 片段：逆光時透出布色（薄布透光）。
 */
function clothPatch(sunDir: Vector3, sunColor: Color) {
  return (shader: WebGLProgramParametersWithUniforms): void => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.uniforms.kSunDir = { value: sunDir };
    shader.uniforms.kSunCol = { value: sunColor };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWindStrength;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float cW = min(aux.x, 2.0);
  float cPh = aux.y * 6.2832;
  float cGust = 0.55 + 0.45 * sin(uTime * 0.37 + transformed.x * 0.05);
  float cWave = sin(uTime * 2.3 + cPh + dot(transformed, vec3(1.9, 1.4, 1.7)));
  float cWave2 = sin(uTime * 1.35 + cPh * 1.7 + dot(transformed, vec3(-0.8, 2.2, 0.6)));
  float cAmp = cW * 0.075 * cGust * uWindStrength;
  transformed += normalize(objectNormal) * (cWave * 0.7 + cWave2 * 0.3) * cAmp;
  transformed.x += cAmp * 0.4;
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 kSunDir;
uniform vec3 kSunCol;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float kBack = pow(max(dot(normalize(vKitW - cameraPosition), kSunDir), 0.0), 3.0);
  totalEmissiveRadiance += diffuseColor.rgb * kSunCol * kBack * 0.4;
}`);
  };
}

/**
 * 雨後積水（石板街）：以世界座標雜訊決定低窪處，縫與邊緣（AO 貼圖暗處）先濕。
 *  - 濕潤區：顏色變深、粗糙度降低（濕石的光澤）
 *  - 積水區：再更暗、近乎鏡面，法線拉回幾何法線（水面是平的），映出黃昏天空
 * 積水不受陰影遮擋的環境反射影響，即使在屋簷陰影裏仍會反映天光，與真實雨後街道一致。
 */
function puddlePatch(shader: WebGLProgramParametersWithUniforms): void {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <map_fragment>', `#include <map_fragment>
float kPud = 0.0;
float kDamp = 0.0;
{
  vec2 pw = vKitW.xz;
  float pn = kNoise(pw * 0.11 + 3.7) * 0.6 + kNoise(pw * 0.37 + 9.1) * 0.3 + kNoise(pw * 1.7) * 0.1;
  float cav = 1.0 - texture2D(aoMap, vMapUv).r;
  float wet = pn + cav * 0.3;
  kPud = smoothstep(0.68, 0.73, wet);
  kDamp = smoothstep(0.58, 0.7, wet);
  diffuseColor.rgb *= mix(1.0, 0.62, kDamp) * mix(1.0, 0.7, kPud);
}`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.55, kDamp);
roughnessFactor = mix(roughnessFactor, 0.03, kPud);`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(mix(normal, nonPerturbedNormal, kPud * 0.95));`);
}

// ───────────────────────── 建立材質 ─────────────────────────

/**
 * opengl：法線貼圖為 OpenGL 慣例（綠色朝圖的上方，Poly Haven 皆是）。KTX2 貼圖 flipY = false、
 * 幾何沒有切線屬性時，three.js 以 UV 導數建立切線空間，綠色會被當成 +v（圖的下方），
 * 必須把 normalScale.y 取負（GLTFLoader 遇到同樣情況也是這樣處理），否則凹凸在 v 方向是反的。
 */
function pbr(set: TextureLibrary[keyof TextureLibrary], opts: { color?: Color; roughness?: number; normalScale?: number; opengl?: boolean } = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    map: set.albedo,
    normalMap: set.normal,
    roughnessMap: set.arm,
    aoMap: set.arm,
    aoMapIntensity: 0.8,
    roughness: opts.roughness ?? 1,
    metalness: 0,
    vertexColors: true,
    color: opts.color ?? new Color(1, 1, 1),
  });
  const ns = opts.normalScale ?? 1;
  m.normalScale.set(ns, (opts.opengl ?? true) ? -ns : ns);
  return m;
}

/**
 * 建立江南場景全部材質。sunDir／sunColor 供柳葉逆光透光使用。
 * 每種 shader 修補組合必須有獨立的 cacheKey，否則 three.js 會誤用同一個 program。
 */
export function createKitMaterials(lib: TextureLibrary, signage: SignageTextures, sunDir: Vector3, sunColor: Color): Record<KitMatKey, Material> {
  const flat = flatNormal();
  const lattice = createLattice();
  const weave = createMatWeave();

  const plaster = pbr(lib.plaster, { color: new Color(0.93, 0.91, 0.87) });
  addShaderPatch(plaster, plasterPatch(lib), 'kit-plaster');

  // 青石板：花崗岩石板帶藍灰，稍降飽和
  const bluestone = pbr(lib.bluestone, { color: new Color(0.8, 0.82, 0.86), normalScale: 1.2 });
  addShaderPatch(bluestone, macroVariation(false, 0.55), 'kit-macro-bluestone');

  // 街面石板：自製貼圖（已是想要的青灰色），只加大尺度色差與雨後積水
  const paving = pbr(lib.paving, { opengl: false });
  addShaderPatch(paving, (sh) => {
    macroVariation(false, 0.9)(sh);
    puddlePatch(sh);
  }, 'kit-paving');

  // 條石：原貼圖偏暖褐，大幅降飽和後偏冷，接近江南常見的青灰花崗岩
  const stone = pbr(lib.stoneWall, { color: new Color(0.78, 0.8, 0.82) });
  addShaderPatch(stone, macroVariation(true, 0.3), 'kit-macro-stone');

  const woodDark = pbr(lib.woodDark, { color: new Color(0.62, 0.48, 0.38) });
  addShaderPatch(woodDark, macroVariation(false), 'kit-macro');

  const woodWeathered = pbr(lib.woodWeathered, { color: new Color(0.85, 0.8, 0.74) });
  addShaderPatch(woodWeathered, macroVariation(true), 'kit-macro-wet');

  const bark = pbr(lib.bark, { color: new Color(0.8, 0.76, 0.7), normalScale: 1.4 });

  // 船身：舊木板塗桐油（深、略有光澤），隨水起伏
  const boatWood = pbr(lib.woodWeathered, { color: new Color(0.42, 0.33, 0.26) });
  addShaderPatch(boatWood, (sh) => {
    macroVariation(true, 1, true)(sh);
    boatBobPatch(sh);
  }, 'kit-boat-wood');

  // 烏篷：竹篾編織，塗黑
  const mat = new MeshStandardMaterial({
    map: weave.albedo, normalMap: weave.normal, roughness: 0.62, metalness: 0, vertexColors: true, side: DoubleSide,
  });
  addShaderPatch(mat, (sh) => {
    patchVertexCommon(sh, true);
    boatBobPatch(sh);
  }, 'kit-boat-mat');

  // 柳條：alphaTest 裁切、雙面，陰影 pass 由 three.js 自動沿用 map 與 alphaTest
  const willow = new MeshStandardMaterial({
    map: createWillowStrand(), alphaTest: 0.42, side: DoubleSide, roughness: 0.72, metalness: 0, vertexColors: true,
  });
  addShaderPatch(willow, (sh) => {
    patchVertexCommon(sh, true);
    willowPatch(sunDir, sunColor)(sh);
  }, 'kit-willow');

  const roofMat = (mode: 'geo' | 'flat' | 'ridge'): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0, normalMap: flat, vertexColors: true });
    addShaderPatch(m, roofPatch(mode), `kit-roof-${mode}`);
    return m;
  };

  // 窗格：亮窗與暗窗共用一個材質，透光強度由 aux.x 控制（省一個 draw call）
  const latticeMat = new MeshStandardMaterial({
    map: lattice.albedo,
    normalMap: lattice.normal,
    emissiveMap: lattice.emissive,
    emissive: new Color(1.0, 0.58, 0.28),
    emissiveIntensity: 1.25,
    roughness: 0.82,
    metalness: 0,
    vertexColors: true,
  });
  addShaderPatch(latticeMat, (sh) => {
    patchVertexCommon(sh, true);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
totalEmissiveRadiance *= vKitAux.x;`,
    );
  }, 'kit-lattice');

  // 店內（近景）：木板牆、樓板、地板，由店內油燈照亮。頂點色 = 燈光（HDR 暖色 × 與燈的距離衰減），
  // 以自發光呈現：店內本來就在房屋陰影裏，太陽與天光照不進去。保留木紋貼圖，
  // 漫反射壓到很低，避免環境光把暗角洗成灰。
  const interior = pbr(lib.woodDark, { color: new Color(0.95, 0.85, 0.75) });
  addShaderPatch(interior, (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb;
diffuseColor.rgb *= 0.12;`,
    );
  }, 'kit-interior');

  // 招牌：ARM 圖集的 B 通道標出金字（金屬度 1），其餘為木、漆、石（金屬度 0）
  const sign = new MeshStandardMaterial({
    map: signage.sign.albedo,
    normalMap: signage.sign.normal,
    roughnessMap: signage.sign.arm,
    metalnessMap: signage.sign.arm,
    aoMap: signage.sign.arm,
    aoMapIntensity: 0.8,
    roughness: 1,
    metalness: 1,
    vertexColors: true,
  });

  // 布料：alpha 裁出衣物輪廓；雙面
  const cloth = new MeshStandardMaterial({
    map: signage.cloth, alphaTest: 0.5, side: DoubleSide, roughness: 0.9, metalness: 0, vertexColors: true,
  });
  addShaderPatch(cloth, (sh) => {
    patchVertexCommon(sh, true);
    clothPatch(sunDir, sunColor)(sh);
  }, 'kit-cloth');

  // 燈籠與店內暖光（遠景低模）：不受光照的 HDR 顏色，全部寫在頂點色（燈身中段亮、竹骨暗；店內近光源處亮），交給 bloom 發光
  const glow = new MeshBasicMaterial({ color: new Color(1, 1, 1), vertexColors: true });

  return {
    plaster,
    bluestone,
    paving,
    stone,
    woodDark,
    woodWeathered,
    bark,
    roof: roofMat('geo'),
    roofFlat: roofMat('flat'),
    ridge: roofMat('ridge'),
    lattice: latticeMat,
    glow,
    // 鐵件（門環、纜環）；燈籠吊繩、流蘇也用它，以頂點色調成暗紅
    iron: new MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.6, metalness: 0.55, vertexColors: true }),
    // 釉面陶器（酒罈、缸）：較光滑，顏色由頂點色決定
    ceramic: new MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0, vertexColors: true }),
    willow,
    mat,
    boatWood,
    interior,
    sign,
    cloth,
  };
}
