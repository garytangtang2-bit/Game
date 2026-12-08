import { BufferGeometry, Color, ShaderMaterial, Vector3 } from 'three';
import {
  addArchedBridge, addCrenellatedWall, addKeep, addRoundTower, addSquareTower,
} from './distant/CastlePartsGeo';
import { MeshBuilder } from './distant/MeshBuilder';

/** 5 種差異化遠景古堡配置，避免相鄰浮空島重複剪影 */
export type CastleLayoutKind = 'citadel' | 'twin-spires' | 'abbey' | 'fort-viaduct' | 'bastion';

/**
 * 將指定版型的完整古堡群寫入島嶼 MeshBuilder（與岩島共用同一幾何與材質）。
 * radius 為島頂可用半徑（公尺），baseY 為島頂中心基準高度。
 */
export function appendCastleLayout(
  mb: MeshBuilder,
  layout: CastleLayoutKind,
  radius: number,
  baseY: number,
): void {
  const r = radius * 0.72;
  const s = Math.max(0.75, radius / 18);

  if (layout === 'citadel') {
    // 1) 皇城主堡（對照目標圖中央高處主城堡）：中央高主殿＋雙側圓尖塔＋前哨方塔＋雉堞圍牆＋紅旗
    addKeep(mb, 0, baseY, -r * 0.12, 8.4 * s, 7.6 * s, 6.2 * s, 0.08);
    addRoundTower(mb, -r * 0.56, baseY, -r * 0.06, 2.5 * s, 10.6 * s, 5.8 * s, [0.3, 1.0], true);
    addRoundTower(mb, r * 0.54, baseY, -r * 0.18, 2.2 * s, 9.2 * s, 5.2 * s, [-0.2, 1.0], true);
    addSquareTower(mb, r * 0.34, baseY, r * 0.44, 3.6 * s, 7.2 * s, -0.25, false, 0, true);
    addSquareTower(mb, -r * 0.44, baseY, r * 0.42, 3.2 * s, 6.4 * s, 0.22, true, 0, true);
    addCrenellatedWall(mb, -r * 0.52, -r * 0.04, -r * 0.44, r * 0.40, baseY, 4.2 * s, 1.5 * s);
    addCrenellatedWall(mb, -r * 0.42, r * 0.42, r * 0.32, r * 0.44, baseY, 3.8 * s, 1.4 * s);
    addCrenellatedWall(mb, r * 0.34, r * 0.42, r * 0.52, -r * 0.14, baseY, 4.0 * s, 1.4 * s);
    return;
  }

  if (layout === 'twin-spires') {
    // 2) 雙塔高堡：高大雉堞方塔＋細長圓錐尖塔＋連接高牆＋側翼小殿
    addSquareTower(mb, -r * 0.32, baseY, -r * 0.08, 4.6 * s, 11.4 * s, 0.18, false, 0, true);
    addRoundTower(mb, r * 0.42, baseY, -r * 0.14, 2.6 * s, 11.8 * s, 7.2 * s, [0.0, 1.0], true);
    addKeep(mb, 0.06 * r, baseY, r * 0.26, 6.2 * s, 5.4 * s, 4.4 * s, -0.14);
    addRoundTower(mb, -r * 0.58, baseY, r * 0.32, 1.9 * s, 6.8 * s, 4.2 * s, undefined, true);
    addCrenellatedWall(mb, -r * 0.30, -r * 0.08, r * 0.40, -r * 0.14, baseY, 4.8 * s, 1.6 * s);
    addCrenellatedWall(mb, -r * 0.56, r * 0.30, -r * 0.32, -r * 0.06, baseY, 3.6 * s, 1.3 * s);
    return;
  }

  if (layout === 'abbey') {
    // 3) 尖塔聖堂堡：極高中央大尖塔＋三座環繞深青藍尖頂小塔＋迴廊城牆
    addRoundTower(mb, 0, baseY, 0, 3.1 * s, 12.6 * s, 8.6 * s, [0.15, 1.0], true);
    addKeep(mb, -r * 0.32, baseY, r * 0.10, 6.8 * s, 5.8 * s, 4.6 * s, 0.35);
    addRoundTower(mb, -r * 0.62, baseY, -r * 0.12, 1.9 * s, 8.2 * s, 5.0 * s, undefined, true);
    addRoundTower(mb, r * 0.56, baseY, -r * 0.16, 2.0 * s, 8.8 * s, 5.4 * s, [-0.3, 1.0], true);
    addSquareTower(mb, r * 0.36, baseY, r * 0.46, 3.2 * s, 6.2 * s, -0.35, true, undefined, true);
    addCrenellatedWall(mb, -r * 0.58, -r * 0.10, r * 0.52, -r * 0.14, baseY, 3.8 * s, 1.4 * s);
    return;
  }

  if (layout === 'fort-viaduct') {
    // 4) 懸崖要塞與伸出石拱橋翼（呼應目標圖左上角帶拱橋懸崖要塞）
    addSquareTower(mb, -r * 0.20, baseY, -r * 0.08, 4.4 * s, 9.8 * s, 0.12, false, 0, true);
    addRoundTower(mb, -r * 0.62, baseY, r * 0.12, 2.1 * s, 8.4 * s, 4.8 * s, undefined, true);
    addKeep(mb, r * 0.18, baseY, -r * 0.24, 5.4 * s, 5.0 * s, 4.2 * s, -0.2);
    addCrenellatedWall(mb, -r * 0.58, r * 0.10, -r * 0.22, -r * 0.08, baseY, 4.2 * s, 1.4 * s);
    // 伸出島緣之多孔石拱斷橋臂
    addArchedBridge(
      mb,
      r * 0.22, baseY + 1.4 * s, r * 0.18,
      radius * 1.42, baseY + 0.8 * s, r * 0.46,
      2.6 * s, 2, 7.5 * s, true,
    );
    return;
  }

  // 5) 'bastion'：多層階梯堡壘（三座錯落高低塔＋環形雉堞城牆＋中央斜頂堡）
  addKeep(mb, 0, baseY, 0, 7.2 * s, 6.2 * s, 5.6 * s, -0.18);
  addSquareTower(mb, -r * 0.54, baseY, -r * 0.22, 3.8 * s, 9.6 * s, 0.30, true, 0, true);
  addSquareTower(mb, r * 0.56, baseY, r * 0.18, 3.8 * s, 8.6 * s, -0.24, false, 0, true);
  addRoundTower(mb, r * 0.12, baseY, -r * 0.56, 2.1 * s, 9.4 * s, 5.6 * s, undefined, true);
  addCrenellatedWall(mb, -r * 0.52, -r * 0.20, r * 0.10, -r * 0.54, baseY, 4.0 * s, 1.4 * s);
  addCrenellatedWall(mb, r * 0.12, -r * 0.52, r * 0.54, r * 0.16, baseY, 4.0 * s, 1.4 * s);
  addCrenellatedWall(mb, -r * 0.52, -r * 0.18, r * 0.54, r * 0.18, baseY, 3.2 * s, 1.3 * s);
}

/** 向下相容包裝（若有外部呼叫單一剪影幾何時仍能建構完整皇城） */
export function buildDistantCastleSilhouetteGeo(): BufferGeometry {
  const mb = new MeshBuilder();
  appendCastleLayout(mb, 'citadel', 1.2, 0);
  return mb.toGeometry();
}

/**
 * 建立遠景浮空島＋古堡＋拱橋共用風格化材質（支援頂點色、暖金發光拱窗、
 * 距離衰減岩層微紋理、夕陽暖金邊緣光與多層粉紫大氣透視）。
 */
export function createDistantIslandMaterial(sunDir: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'DistantIslandStylised',
    vertexColors: true,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uSunRim: { value: new Color('#ffd196') },
      uFogColor: { value: new Color('#b98fd4') },
      uFogDensity: { value: 0.0020 },
    },
    vertexShader: /* glsl */ `
attribute float aEmissive;

varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying float vEmissive;

void main() {
  vColor = color;
  vEmissive = aEmissive;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunRim;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying float vEmissive;

float ignDither(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5;
}

void main() {
  vec3 n = normalize(vNormalW);
  vec3 s = normalize(uSunDir);
  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 v = toCam / max(camDist, 1e-4);

  // 水平岩層與石砌微變化（隨距離平滑衰減，遠處絕無雜訊閃爍）
  float strataLod = 1.0 - smoothstep(65.0, 210.0, camDist);
  float sideMask = 1.0 - abs(n.y);
  float strataBand = sin(vWorldPos.y * 1.15 + sin(vWorldPos.x * 0.14 + vWorldPos.z * 0.14) * 1.6);
  vec3 baseCol = vColor * (1.0 + strataBand * 0.065 * sideMask * strataLod);

  // 風格化夕陽雙重受光：正面柔暖金光 ＋ 背面冷薰衣草紫陰影
  float ndlRaw = dot(n, s);
  float ndl = smoothstep(-0.18, 0.88, ndlRaw);
  float hemi = n.y * 0.5 + 0.5;
  vec3 ambShadow = mix(vec3(0.24, 0.21, 0.48), vec3(0.76, 0.68, 0.90), hemi);
  vec3 sunDirect = vec3(1.26, 0.84, 0.52) * ndl;
  vec3 lit = baseCol * (ambShadow * 0.62 + sunDirect * 0.92);

  // 夕陽逆光暖金輪廓邊（令塔尖、雉堞、拱橋與懸崖輪廓從紫霧中跳脫）
  float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.5);
  float sunBack = 0.34 + 0.66 * max(dot(-v, s), 0.0);
  vec3 rimCol = uSunRim * fresnel * sunBack * (0.48 + 0.38 * max(n.y, 0.0));

  // 與場景 exposure 1.04 匹配亮度補償（0.58）
  vec3 col = (lit + rimCol) * 0.58;

  // 暖金發光拱窗（具溫和 HDR 亮度，近中景城堡可微微泛起暖暈）
  if (vEmissive > 0.02) {
    vec3 windowGlow = vColor * mix(1.0, 1.85, vEmissive);
    col = mix(col, windowGlow, clamp(vEmissive, 0.0, 1.0));
  }

  // 四層大氣透視：越遠越呈現清透夢幻薰衣草紫，朝太陽方向泛蜜桃金
  float d = max(0.0, camDist - 52.0);
  float expFog = 1.0 - exp(-uFogDensity * uFogDensity * d * d * 1.35);
  // 高度越接近雲海底部（y < 0），紫霧越濃，使島底自然沒入雲海
  float lowMist = smoothstep(8.0, -24.0, vWorldPos.y) * smoothstep(40.0, 130.0, camDist) * 0.45;
  float hazeFactor = clamp(expFog * 0.78 + lowMist * (1.0 - expFog * 0.45), 0.0, 0.84);

  float sunFacing = pow(max(dot(-v, s), 0.0), 2.6);
  vec3 purpleHaze = mix(uFogColor, vec3(0.62, 0.50, 0.84), 0.36);
  vec3 warmHaze = mix(purpleHaze, vec3(0.98, 0.74, 0.72), sunFacing * 0.56);
  // 發光拱窗在大氣透視中保留較多穿透度，遠處亦可見點點星火窗光
  float fogMask = hazeFactor * (1.0 - vEmissive * 0.45);
  col = mix(col, warmHaze * 0.64, fogMask);

  col += ignDither(gl_FragCoord.xy) * (0.8 / 255.0);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`,
  });
}

/** 向下相容別名 */
export function createDistantCastleMaterial(sunDir: Vector3): ShaderMaterial {
  return createDistantIslandMaterial(sunDir);
}
