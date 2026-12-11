import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Matrix4, Mesh, MeshDepthMaterial,
  MeshStandardMaterial, type Object3D, RGBADepthPacking, Vector3, Vector4,
} from 'three';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { addShaderPatch } from '../../render/ShaderPatches';
import { CHARACTER_SUN_DIR, CHAR_NOISE_GLSL } from './CharacterMaterials';

export interface ShaderClothPalette {
  readonly id: string;
  readonly baseHex: string;
  readonly darkHex: string;
  readonly trimHex: string;
  readonly trimBrightHex: string;
  readonly sashHex: string;
  readonly rimHex: string;
  readonly fillHex: string;
  readonly fillStrength: number;
  /** 是否啟用金邊微閃點（A7 主角完全取消） */
  readonly goldSparkle: boolean;
  /** 是否僅保留披風外側一條幼金邊（取消雙層粗邊與飄帶金邊） */
  readonly thinCapeBorderOnly?: boolean;
  /** 是否包含舊式四片固定袍擺（A7 主角改由三層開衩 HeroRobeSkirt 負責） */
  readonly includeHemPanels?: boolean;
}

export const PLAYER_CLOTH_PALETTE: ShaderClothPalette = {
  id: 'player_cloth_wine',
  baseHex: '#7c1424',
  darkHex: '#420914',
  trimHex: '#c99a3e',
  trimBrightHex: '#e6c678',
  sashHex: '#232846',
  rimHex: '#ffb56c',
  fillHex: '#ffaa6e',
  // 降低視角補光強度，避免披風背面被洗平泛橙
  fillStrength: 0.14,
  goldSparkle: false,
  thinCapeBorderOnly: true,
  includeHemPanels: false,
};

export const OPPONENT_CLOTH_PALETTE: ShaderClothPalette = {
  id: 'opp_cloth',
  baseHex: '#4332a6',
  darkHex: '#1f165c',
  trimHex: '#9fb4de',
  trimBrightHex: '#e8f2ff',
  sashHex: '#37288e',
  rimHex: '#b8d4ff',
  fillHex: '#9eb6ff',
  fillStrength: 0.12,
  goldSparkle: true,
  thinCapeBorderOnly: false,
  includeHemPanels: true,
};

interface ClothVertexSink {
  pos: number[];
  nrm: number[];
  uv: number[];
  data: number[];
  idx: number[];
}

/** 建立可匯入單一 BufferGeometry 的分片布網格（披風／飄帶／分層袍擺共用） */
function appendClothGrid(
  sink: ClothVertexSink,
  cols: number,
  rows: number,
  kind: number,
  phase: number,
  sample: (u: number, v: number) => [number, number, number],
): void {
  const baseVert = sink.pos.length / 3;
  for (let r = 0; r <= rows; r++) {
    const v = r / rows; // 0 = 固定根部，1 = 自由垂尾
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const [x, y, z] = sample(u, v);
      sink.pos.push(x, y, z);
      sink.nrm.push(0, 0, -1);
      sink.uv.push(u, v);
      sink.data.push(kind, v, phase, u * 2 - 1);
    }
  }
  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = baseVert + r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      sink.idx.push(a, d, b, b, d, e);
    }
  }
}

export interface ClothLengthConfig {
  readonly capeLength: number;
  readonly sashLength: number;
  readonly hemLength: number;
  readonly legRadiusScale: number;
  readonly backLimitMax: number;
}

/** 舊版 1.22 m 模型預設布料長度（保留供對手相容） */
export const DEFAULT_CLOTH_LENGTHS: ClothLengthConfig = {
  capeLength: 1.24,
  sashLength: 0.78,
  hemLength: 0.54,
  legRadiusScale: 1.0,
  backLimitMax: 2.2,
};

/** 1.75 m 寫實主角專用布料長度（加長披風、腰帶飄尾與分層袍擺，貼合長腿不穿模） */
export const PLAYER_CLOTH_LENGTHS: ClothLengthConfig = {
  capeLength: 1.66,
  sashLength: 1.12,
  hemLength: 0.84,
  legRadiusScale: 0.92,
  backLimitMax: 2.8,
};

/** 組裝披風＋雙腰帶飄尾（可選四片分層袍擺）成單一幾何體（1 draw call） */
function buildMergedClothGeometry(len: ClothLengthConfig, includeHemPanels: boolean): BufferGeometry {
  const sink: ClothVertexSink = { pos: [], nrm: [], uv: [], data: [], idx: [] };

  // 1) 主長披風（上窄下寬帶立體直褶，掛於肩後 y=+0.26, z=-0.24）
  appendClothGrid(sink, 10, 14, 0, 0.0, (u, v) => {
    const sx = u * 2 - 1;
    const halfW = 0.24 + v * 0.30;
    const x = sx * halfW;
    const y = 0.26 - v * len.capeLength;
    const pleat = Math.cos(sx * Math.PI * 2.5) * 0.036 * v;
    const archBack = -0.24 - v * 0.26 - v * v * 0.08 + pleat;
    return [x, y, archBack];
  });

  // 2) 雙側腰帶飄尾（左右各一條，從腰側後方優雅垂墜並收尖，隨風與轉彎甩動）
  for (const side of [-1, 1]) {
    appendClothGrid(sink, 3, 10, 1, side < 0 ? 1.7 : 3.4, (u, v) => {
      const sx = u * 2 - 1;
      const taper = 1 - v * 0.42;
      const width = 0.085 * taper;
      const x = side * (0.28 + v * 0.14) + sx * width;
      const y = -0.17 - v * len.sashLength + (1 - Math.abs(sx)) * (v > 0.85 ? -0.05 : 0);
      const z = -0.10 - v * 0.15 + Math.sin(v * Math.PI) * 0.03;
      return [x, y, z];
    });
  }

  // 3) 舊版分層下擺袍裙（僅對手保留；A7 主角改由 HeroRobeSkirt 三層開衩長袍負責，避免重疊）
  if (includeHemPanels) {
    const hemAngles = [0.68, -0.68, 2.38, -2.38];
    for (let i = 0; i < hemAngles.length; i++) {
      const centerAng = hemAngles[i]!;
      appendClothGrid(sink, 4, 6, 2, 4.8 + i * 1.15, (u, v) => {
        const a = centerAng + (u - 0.5) * 0.78;
        const rad = 0.35 + v * 0.16;
        const x = Math.sin(a) * rad;
        const z = Math.cos(a) * rad;
        const y = -0.22 - v * len.hemLength;
        return [x, y, z];
      });
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(sink.pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(sink.nrm), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(sink.uv), 2));
  geo.setAttribute('aClothData', new BufferAttribute(new Float32Array(sink.data), 4));
  geo.setIndex(sink.idx);
  geo.computeVertexNormals();
  geo.boundingSphere = null;
  return geo;
}

/** 頂點著色器共用宣告（主材質與陰影深度材質共用，確保陰影跟布料一起郁） */
const CLOTH_VERT_DECL = /* glsl */ `
attribute vec4 aClothData;
uniform float uTime, uBank, uCastPulse, uFlightSpeed, uFloorWorldY, uBackLimit;
uniform vec3 uLocalVel, uUpLocal;
uniform vec4 uLegSph[6];
`;

/**
 * 頂點著色器：painterly-grass 風格風場＋速度／飛行拉平／側傾響應＋身體與雙腿動態防穿模球體約束
 * ＋背後牆面距離限制＋世界座標地面保護。
 */
const CLOTH_VERT_CORE = /* glsl */ `
vec3 cp = transformed;
float cKind = aClothData.x;
float cFlex = aClothData.y;
float cPhase = aClothData.z;
float cSide = aClothData.w;
float bend = cFlex * cFlex;
float speedH = length(uLocalVel.xz);
float fwd = max(0.0, uLocalVel.z);
float fly = clamp(uFlightSpeed, 0.0, 1.5);

// 1) painterly-grass 風格雙頻風場＋飛行高速多頻飄動噪聲
float wWave = sin(cp.x * 3.1 - uTime * (2.8 + fly * 3.2) + cPhase);
float wGust = 0.5 + 0.5 * sin(cp.y * 1.8 - uTime * (1.25 + fly * 1.6) + cPhase * 0.7);
float hiRipple = sin(uTime * (11.5 + fly * 6.0) - cFlex * 9.0 + cSide * 4.2 + cPhase) * (0.022 * fly);
float flutter = sin(uTime * (6.4 + fly * 4.5) - cFlex * 5.0 + cSide * 2.6 + cPhase) * (0.042 + min(0.11, speedH * 0.011) + fly * 0.045) + hiRipple;

if (cKind < 0.5) {
  // 主披風：飛行時隨速度越快越向後拉平，並加上速度感細浪噪聲
  float lift = clamp(0.18 + fwd * 0.055 + speedH * 0.025 + uCastPulse * 0.30 + fly * 0.58 + max(0.0, -uLocalVel.y) * 0.04, 0.16, 1.42);
  float angle = lift * cFlex * 0.96;
  float lenY = max(0.0, 0.26 - cp.y);
  cp.y = 0.26 - lenY * cos(angle) + (wGust * 0.06 + uCastPulse * 0.08 + fly * 0.08) * bend;
  cp.z -= lenY * sin(angle) + (0.08 + fly * 0.16 + wWave * 0.05 + flutter) * bend;
  cp.x += (-uLocalVel.x * 0.045 + uBank * (0.42 + fly * 0.18) + wWave * (0.055 + fly * 0.03)) * bend;
} else if (cKind < 1.5) {
  // 腰帶飄尾：細長高柔度，飛行加速時同步向後拖直
  float drag = clamp(0.12 + speedH * 0.05 + uCastPulse * 0.28 + fly * 0.52, 0.10, 1.25);
  cp.z -= (drag * 0.48 + flutter * 1.15) * bend;
  cp.y += drag * 0.24 * bend + wGust * 0.04 * bend;
  cp.x += (-uLocalVel.x * 0.055 + uBank * 0.52 + sin(uTime * (4.4 + fly * 3.0) - cFlex * 4.2 + cPhase) * (0.09 + fly * 0.03)) * bend;
} else {
  // 分層袍擺：溫和隨步伐與風場外展擺動，永不翻折穿腿
  vec2 radial = normalize(cp.xz + vec2(0.0001, 0.0001));
  float outPush = (0.04 + min(0.12, speedH * 0.014) + wGust * 0.045 + uCastPulse * 0.08) * bend;
  cp.xz += radial * outPush;
  cp.z -= (fwd * 0.018 + flutter * 0.35) * bend;
  cp.x += (uBank * 0.16 - uLocalVel.x * 0.018) * bend;
}

// 2) 背後牆面限制：CPU 以射線量度背後牆距（本地單位），披風與飄尾貼牆而唔會插入石牆
if (cKind < 1.5 && cFlex > 0.04) cp.z = max(cp.z, -uBackLimit);

// 3) 解析式身體防穿模球體約束：胸廓、骨盆固定球＋每幀由大腿／膝／小腿骨位置更新的 6 顆動態球
// 根部（cFlex < 0.04）釘死於領口與腰帶，僅對自由布面套用球體推開避免接縫拉裂
float sphWeight = smoothstep(0.03, 0.16, cFlex);
if (sphWeight > 0.001) {
  vec4 bodySpheres[8];
  bodySpheres[0] = vec4(0.0, 0.04, 0.04, 0.37);
  bodySpheres[1] = vec4(0.0, -0.26, 0.02, 0.38);
  for (int i = 0; i < 6; i++) bodySpheres[i + 2] = uLegSph[i];
  for (int i = 0; i < 8; i++) {
    vec3 d = cp - bodySpheres[i].xyz;
    float r = bodySpheres[i].w;
    float lenD = length(d);
    if (r > 0.001 && lenD < r) {
      vec3 pushDir = lenD > 0.001 ? (d / lenD) : vec3(0.0, 0.0, -1.0);
      if (cKind < 0.5 && pushDir.z > -0.15) pushDir = normalize(vec3(pushDir.x, pushDir.y * 0.3, -0.65));
      vec3 pushed = bodySpheres[i].xyz + pushDir * (r + 0.015);
      cp = mix(cp, pushed, sphWeight);
    }
  }
}

// 4) 世界座標地面保護：低於腳下地面 + 3.5 cm 的頂點沿世界上方向推回（uUpLocal 已含骨骼縮放）
float cWorldY = (modelMatrix * vec4(cp, 1.0)).y;
float cUnder = uFloorWorldY + 0.035 - cWorldY;
if (cUnder > 0.0) cp += uUpLocal * cUnder;
transformed = cp;
`;

/** 產生布料片元著色片段（A7 主角披風只留外側一條幼金邊，飄帶改暗色縫線） */
function buildClothColorInject(thinCapeBorderOnly: boolean): string {
  const trimLogic = thinCapeBorderOnly
    ? `// A7 主角：只喺主披風（cKind < 0.5）兩側與底緣留一條幼金邊；腰帶飄尾用同色暗縫線
float isCapeThinTrim = (cKind < 0.5 && (edgeX < 0.022 || edgeBot < 0.024)) ? 1.0 : 0.0;
float isSashSeam = (cKind >= 0.5 && (edgeX < 0.055 || edgeBot < 0.05)) ? 1.0 : 0.0;
float trimMask = isCapeThinTrim;
float hiStripe = (cKind < 0.5 && (abs(edgeX - 0.011) < 0.005 || abs(edgeBot - 0.012) < 0.005)) ? 1.0 : 0.0;
float innerLine = 0.0;`
    : `float outerBand = cKind < 0.5 ? 0.085 : cKind < 1.5 ? 0.14 : 0.10;
float innerLine = cKind < 0.5 ? (abs(edgeX - 0.125) < 0.018 || abs(edgeBot - 0.13) < 0.022 ? 1.0 : 0.0) : 0.0;
float isOuterTrim = (edgeX < outerBand || edgeBot < (cKind < 0.5 ? 0.095 : 0.12) || (cKind < 0.5 && v < 0.06)) ? 1.0 : 0.0;
float trimMask = max(isOuterTrim, innerLine * 0.85);
float hiStripe = (abs(edgeX - outerBand * 0.45) < 0.018 || abs(edgeBot - 0.048) < 0.02) ? 1.0 : 0.0;
float isSashSeam = 0.0;`;
  return /* glsl */ `
float u = vClothUv.x;
float v = vClothUv.y;
float cKind = vClothData.x;
float edgeX = min(u, 1.0 - u);
float edgeBot = 1.0 - v;
${trimLogic}

// 由上至下輕微變暗（下擺 v=1 最暗），搭配低頻直向布褶噪聲營造柔和層次
vec3 mainCloth = cKind > 0.5 && cKind < 1.5 ? uSashCol : uBaseCol;
vec3 botCloth = cKind > 0.5 && cKind < 1.5 ? uSashCol * 0.58 : uDarkCol * 0.94;
float topToBot = smoothstep(0.06, 1.0, v);
vec3 clothBase = mix(mainCloth * 1.06, botCloth, topToBot * 0.72);
// 12-11 打磨：布褶加深（主褶 3 條＋細褶），上窄下闊
float pleatShade = (sin(u * 18.85 + v * 2.2) * 0.19 + sin(u * 41.0 - v * 3.1) * 0.05) * (0.35 + v * 0.65);
vec3 cp = vClothLocal * 2.4;
float lowDrape = (chNoise(vec3(u * 4.2, v * 1.35, vClothLocal.z * 2.0)) - 0.5) * 0.24;
float weave = chClothWeave(cp) * 0.72;
float wash = (chNoise(cp * 2.0) - 0.5) * 0.12;
clothBase *= 1.0 + pleatShade + lowDrape + weave + wash;
clothBase = mix(clothBase, clothBase * vec3(0.94, 0.92, 1.06), topToBot * 0.45);
clothBase = mix(clothBase, clothBase * 0.72, isSashSeam);

// 12-11 打磨（Gary：主角要好睇啲）：披風背面同色刺繡（A7 規定金色只留幼邊 → 刺繡用深淺紅線，唔用金）
// ① 上背大法陣：雙圓環＋六芒星＋環間符文刻度；② 其餘位置極淡菱形暗花，向下擺淡出
float cEmbroid = 0.0;
if (cKind < 0.5) {
  // 實測：v 方向實際長度約係 u 嘅 2.45 倍（1.45 時法陣變直長橢圓）
  vec2 q = vec2((u - 0.5) * 1.0, (v - 0.27) * 2.45);
  float r = length(q);
  float ang = atan(q.y, q.x);
  float ring1 = smoothstep(0.022, 0.012, abs(r - 0.2));
  float ring2 = smoothstep(0.014, 0.006, abs(r - 0.15));
  // 六芒星：兩個三角形，邊距＝r·cos(角度落喺 60° 扇區內嘅偏差)
  float sector = mod(ang + 3.14159 / 6.0, 3.14159 / 3.0) - 3.14159 / 6.0;
  float star = smoothstep(0.016, 0.007, abs(r * cos(sector) - 0.105)) * step(r, 0.145);
  // 環間符文刻度：24 格，隔格長短
  float seg = floor((ang + 3.14159) / 6.28318 * 24.0);
  float segF = fract((ang + 3.14159) / 6.28318 * 24.0);
  float tick = step(0.35, segF) * step(segF, 0.65) * step(0.158, r) * step(r, 0.188) * (mod(seg, 2.0) < 1.0 ? 1.0 : step(0.17, r));
  float centerDot = smoothstep(0.04, 0.03, r) * (1.0 - smoothstep(0.022, 0.014, r));
  float sigil = clamp(ring1 + ring2 + star + tick * 0.85 + centerDot, 0.0, 1.0);
  // 菱形暗花（低對比）
  vec2 dq = vec2(u * 9.0, v * 11.0);
  vec2 df = abs(fract(dq) - 0.5);
  float diamond = smoothstep(0.05, 0.02, abs(df.x + df.y - 0.42)) * (1.0 - smoothstep(0.2, 0.75, v)) * step(0.26, r);
  cEmbroid = sigil;
  // 刺繡絲線：比底布亮 38%、略帶暖；暗花只亮 10%
  clothBase = mix(clothBase, clothBase * vec3(1.55, 1.38, 1.26), sigil * (1.0 - trimMask));
  clothBase *= 1.0 + diamond * 0.14;
}

vec3 trimCol = mix(uTrimCol, uTrimBrightCol, hiStripe * 0.65 + innerLine * 0.5);
diffuseColor.rgb = mix(clothBase, trimCol, trimMask);
`;
}

interface LegBones {
  readonly thigh: Object3D;
  readonly shin: Object3D;
  readonly foot: Object3D;
}

/**
 * 角色頂點著色器次要動態布料（披風＋腰帶雙飄尾＋分層袍擺，共 1 draw call）：
 * CPU 每幀僅更新平滑 uniform、6 顆動態雙腿球與背後牆面安全距離，並同步陰影深度著色器。
 */
export class ShaderCloth {
  readonly mesh: Mesh;
  private readonly geo: BufferGeometry;
  private readonly mat: MeshStandardMaterial;
  private readonly depthMat: MeshDepthMaterial;
  private readonly uTime = { value: 0 };
  private readonly uLocalVel = { value: new Vector3() };
  private readonly uBank = { value: 0 };
  private readonly uCastPulse = { value: 0 };
  private readonly uFlightSpeed = { value: 0 };
  private readonly uFloorWorldY = { value: -10 };
  private readonly uBackLimit = { value: 2.2 };
  private readonly uUpLocal = { value: new Vector3(0, 1.85, 0) };
  private readonly uLegSph: { value: Vector4[] } = {
    value: Array.from({ length: 6 }, () => new Vector4(0, -0.6, 0, 0)),
  };

  private legBones: LegBones[] = [];
  private smoothVx = 0;
  private smoothVy = 0;
  private smoothVz = 0;
  private smoothBank = 0;
  private smoothPulse = 0;
  private smoothFlight = 0;
  private readonly lenCfg: ClothLengthConfig;
  private smoothBackLimit = 2.2;
  private prevYaw = 0;
  private hasYaw = false;
  private readonly invChest = new Matrix4();
  private readonly tmpA = new Vector3();
  private readonly tmpB = new Vector3();
  private readonly tmpC = new Vector3();
  private readonly tmpMid = new Vector3();
  private readonly tmpChestW = new Vector3();
  private readonly tmpScale = new Vector3();

  constructor(palette: ShaderClothPalette, lengths: ClothLengthConfig = DEFAULT_CLOTH_LENGTHS) {
    this.lenCfg = lengths;
    this.smoothBackLimit = lengths.backLimitMax;
    this.uBackLimit.value = lengths.backLimitMax;
    this.geo = buildMergedClothGeometry(lengths, palette.includeHemPanels !== false);
    this.mat = new MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.78,
      metalness: 0.10,
      side: DoubleSide,
    });
    const baseCol = new Color(palette.baseHex);
    const darkCol = new Color(palette.darkHex);
    const trimCol = new Color(palette.trimHex);
    const trimBrightCol = new Color(palette.trimBrightHex);
    const sashCol = new Color(palette.sashHex);
    const rimCol = new Color(palette.rimHex);
    const fillCol = new Color(palette.fillHex);
    const colorInject = buildClothColorInject(Boolean(palette.thinCapeBorderOnly));
    const sparkleBlock = palette.goldSparkle
      ? `if (trimMask > 0.4) {
                cGlow += uTrimBrightCol * max(0.0, chGoldSparkle(vClothLocal * 2.5, cWN, cWV, uSunDir) - 0.3) * 0.5 * trimMask;
              }`
      : '';

    const bindCommonUniforms = (uniforms: Record<string, { value: unknown }>): void => {
      uniforms['uTime'] = this.uTime;
      uniforms['uLocalVel'] = this.uLocalVel;
      uniforms['uBank'] = this.uBank;
      uniforms['uCastPulse'] = this.uCastPulse;
      uniforms['uFlightSpeed'] = this.uFlightSpeed;
      uniforms['uFloorWorldY'] = this.uFloorWorldY;
      uniforms['uBackLimit'] = this.uBackLimit;
      uniforms['uUpLocal'] = this.uUpLocal;
      uniforms['uLegSph'] = this.uLegSph;
    };

    addShaderPatch(
      this.mat,
      (shader) => {
        bindCommonUniforms(shader.uniforms);
        shader.uniforms['uBaseCol'] = { value: baseCol };
        shader.uniforms['uDarkCol'] = { value: darkCol };
        shader.uniforms['uTrimCol'] = { value: trimCol };
        shader.uniforms['uTrimBrightCol'] = { value: trimBrightCol };
        shader.uniforms['uSashCol'] = { value: sashCol };
        shader.uniforms['uRimCol'] = { value: rimCol };
        shader.uniforms['uFillCol'] = { value: fillCol };
        shader.uniforms['uFillStrength'] = { value: palette.fillStrength };
        shader.uniforms['uSunDir'] = { value: CHARACTER_SUN_DIR };
        shader.vertexShader =
          `${CLOTH_VERT_DECL}\nvarying vec3 vClothLocal, vClothWorldN, vClothWorldV;\nvarying vec4 vClothData;\nvarying vec2 vClothUv;\n` +
          shader.vertexShader
            .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>\nvClothWorldN = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>\n${CLOTH_VERT_CORE}\nvClothLocal = cp;\nvClothData = aClothData;\nvClothUv = uv;`)
            .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvClothWorldV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
        shader.fragmentShader =
          `varying vec3 vClothLocal, vClothWorldN, vClothWorldV;\nvarying vec4 vClothData;\nvarying vec2 vClothUv;\nuniform vec3 uBaseCol, uDarkCol, uTrimCol, uTrimBrightCol, uSashCol, uRimCol, uFillCol, uSunDir;\nuniform float uFillStrength, uCastPulse;\n${CHAR_NOISE_GLSL}\n` +
          shader.fragmentShader
            .replace('#include <color_fragment>', `#include <color_fragment>\n${colorInject}`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.36, trimMask);`)
            .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.62, trimMask);`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
              vec3 cN = normalize(normal);
              vec3 cV = normalize(vViewPosition);
              // DoubleSide 布料須依 gl_FrontFacing 翻轉世界法線，確保內外側方向性輪廓光正確
              vec3 cWN = normalize(vClothWorldN) * (gl_FrontFacing ? 1.0 : -1.0);
              vec3 cWV = normalize(vClothWorldV);
              float cNdv = clamp(abs(dot(cN, cV)), 0.0, 1.0);
              float cRimMask = chDirectionalRimMask(cWN, cWV, uSunDir);
              // 輪廓光強度上限降至原 0.30 的 40%（0.12），冪次升至 4.8，由背後望僅剩向陽側一條幼線
              vec3 cGlow = uRimCol * pow(1.0 - cNdv, 4.8) * 0.12 * cRimMask;
              if (uFillStrength > 0.001) {
                float fNdl = max(dot(cN, normalize(vec3(-0.42, 0.48, 0.77))), 0.0) * 0.65 + 0.35;
                cGlow += diffuseColor.rgb * uFillCol * (fNdl * uFillStrength * 0.55);
              }
              ${sparkleBlock}
              // 12-11 天鵝絨光澤：斜角位用布料本身紅色提亮（唔加橙色輪廓光，避免洗白）
              cGlow += diffuseColor.rgb * pow(1.0 - cNdv, 2.2) * 0.32 * (1.0 - trimMask);
              // 施法時背後法陣刺繡微微發光（暖金，跟施法脈衝）
              cGlow += vec3(1.0, 0.55, 0.22) * cEmbroid * uCastPulse * 0.9;
              totalEmissiveRadiance += vec3(1.0) - exp(-cGlow);`);
      },
      `char_shader_cloth_v9_${palette.id}`,
    );

    // 同步陰影深度材質：確保布料投影與飄動輪廓完全一致，無殘留靜止剪影
    this.depthMat = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
    addShaderPatch(
      this.depthMat,
      (shader) => {
        bindCommonUniforms(shader.uniforms);
        shader.vertexShader =
          `${CLOTH_VERT_DECL}\n` +
          shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${CLOTH_VERT_CORE}`);
      },
      `char_shader_cloth_depth_v3`,
    );

    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.name = 'shaderCloth';
    this.mesh.customDepthMaterial = this.depthMat;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // 頂點由著色器大幅展開飄動，關閉視錐裁剪避免邊緣誤裁
    this.mesh.frustumCulled = false;
  }

  /** 綁定雙腿骨骼，每幀將大腿／膝蓋／小腿即時映射為 chest 本地防穿模球體 */
  bind(model: Object3D): void {
    this.legBones = [];
    for (const side of ['l', 'r'] as const) {
      const thigh = model.getObjectByName(`upperleg${side}`);
      const shin = model.getObjectByName(`lowerleg${side}`);
      const foot = model.getObjectByName(`foot${side}`);
      if (thigh && shin && foot) this.legBones.push({ thigh, shin, foot });
    }
  }

  /** 以指數阻尼平滑更新風場、本地速度、轉彎側傾、動態雙腿球與背後牆距（零彈跳） */
  update(
    dt: number,
    worldVelX: number,
    worldVelY: number,
    worldVelZ: number,
    yaw: number,
    castOrBoost: number,
    floorWorldY = -10,
    physics: PhysicsWorld | null = null,
    flightSpeedFactor = 0,
  ): void {
    if (dt <= 0) return;
    this.uTime.value += dt;
    // 將世界速度轉為 KayKit 本地座標（前 = +Z 對應世界 -Z 朝向，右 = +X）
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const localFwd = worldVelX * fx + worldVelZ * fz;
    const localRight = worldVelX * rx + worldVelZ * rz;

    let yawRate = 0;
    if (this.hasYaw) {
      let dYaw = yaw - this.prevYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      yawRate = Math.max(-5, Math.min(5, dYaw / Math.max(0.004, dt)));
    }
    this.prevYaw = yaw;
    this.hasYaw = true;

    const k = 1 - Math.exp(-9.5 * dt);
    // model.rotation.y = Math.PI，本地 +X 對應角色左側，故本地橫向速度取 -localRight
    this.smoothVx += (-localRight - this.smoothVx) * k;
    this.smoothVy += (worldVelY - this.smoothVy) * k;
    this.smoothVz += (localFwd - this.smoothVz) * k;
    const targetBank = Math.max(-0.65, Math.min(0.65, -yawRate * 0.16 + localRight * 0.04));
    this.smoothBank += (targetBank - this.smoothBank) * (1 - Math.exp(-8.0 * dt));
    this.smoothPulse += (castOrBoost - this.smoothPulse) * (1 - Math.exp(-10.0 * dt));
    this.smoothFlight += (flightSpeedFactor - this.smoothFlight) * (1 - Math.exp(-8.5 * dt));

    this.uLocalVel.value.set(this.smoothVx, this.smoothVy, this.smoothVz);
    this.uBank.value = this.smoothBank;
    this.uCastPulse.value = this.smoothPulse;
    this.uFlightSpeed.value = this.smoothFlight;
    this.uFloorWorldY.value = floorWorldY;
    this.syncBodyAndWall(dt, yaw, physics);
  }

  /** 將雙腿骨節、世界向上向量與背後牆面射線距離轉成 chest 本地空間約束 */
  private syncBodyAndWall(dt: number, yaw: number, physics: PhysicsWorld | null): void {
    const parent = this.mesh.parent;
    if (!parent) return;
    this.invChest.copy(parent.matrixWorld).invert();

    // uUpLocal = invChest 線性部分乘 (0,1,0)，令 modelMatrix * (cp + uUpLocal * dY) 精準上移 dY 公尺
    const e = this.invChest.elements;
    this.uUpLocal.value.set(e[4]!, e[5]!, e[6]!);

    // 6 顆動態雙腿球（左／右各 3 顆：大腿中點、膝蓋、小腿中點）
    const sphs = this.uLegSph.value;
    const rScale = this.lenCfg.legRadiusScale;
    let idx = 0;
    for (const leg of this.legBones) {
      leg.thigh.getWorldPosition(this.tmpA);
      leg.shin.getWorldPosition(this.tmpB);
      leg.foot.getWorldPosition(this.tmpC);
      this.tmpMid.lerpVectors(this.tmpA, this.tmpB, 0.48).applyMatrix4(this.invChest);
      sphs[idx++]?.set(this.tmpMid.x, this.tmpMid.y, this.tmpMid.z, 0.23 * rScale);
      this.tmpMid.copy(this.tmpB).applyMatrix4(this.invChest);
      sphs[idx++]?.set(this.tmpMid.x, this.tmpMid.y, this.tmpMid.z, 0.21 * rScale);
      this.tmpMid.lerpVectors(this.tmpB, this.tmpC, 0.50).applyMatrix4(this.invChest);
      sphs[idx++]?.set(this.tmpMid.x, this.tmpMid.y, this.tmpMid.z, 0.19 * rScale);
    }
    while (idx < sphs.length) sphs[idx++]?.set(0, -0.6, 0, 0);

    // 背後牆距射線（世界後方 = (+sin yaw, 0, +cos yaw)），避免角色背貼石牆時披風插進牆面
    let targetBack = this.lenCfg.backLimitMax;
    if (physics) {
      parent.getWorldPosition(this.tmpChestW);
      parent.getWorldScale(this.tmpScale);
      const scale = Math.max(0.2, (this.tmpScale.x + this.tmpScale.y + this.tmpScale.z) / 3);
      const ray = new physics.R.Ray(
        { x: this.tmpChestW.x, y: this.tmpChestW.y, z: this.tmpChestW.z },
        { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) },
      );
      const hit = physics.world.castRay(
        ray, 1.55, true, physics.R.QueryFilterFlags.EXCLUDE_SENSORS, CollisionGroups.solidEnvQuery,
      );
      if (hit && hit.timeOfImpact > 0.05) {
        const safeWorld = Math.max(0.18, hit.timeOfImpact - 0.06);
        targetBack = Math.max(0.32, Math.min(this.lenCfg.backLimitMax, safeWorld / scale));
      }
    }
    this.smoothBackLimit += (targetBack - this.smoothBackLimit) * (1 - Math.exp(-14 * dt));
    this.uBackLimit.value = this.smoothBackLimit;
  }

  reset(): void {
    this.smoothVx = 0;
    this.smoothVy = 0;
    this.smoothVz = 0;
    this.smoothBank = 0;
    this.smoothPulse = 0;
    this.smoothFlight = 0;
    this.smoothBackLimit = 2.2;
    this.hasYaw = false;
    this.uLocalVel.value.set(0, 0, 0);
    this.uBank.value = 0;
    this.uCastPulse.value = 0;
    this.uFlightSpeed.value = 0;
    this.uBackLimit.value = 2.2;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.depthMat.dispose();
  }
}
