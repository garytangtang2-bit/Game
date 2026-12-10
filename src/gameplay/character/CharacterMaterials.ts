import {
  Box3, BufferAttribute, Color, Mesh, MeshStandardMaterial, NearestFilter, type Object3D, Vector2, Vector4,
} from 'three';
import { computeKeyLightDirection } from '../../render/Atmosphere';
import { addShaderPatch } from '../../render/ShaderPatches';

/**
 * 角色主光方向：統一使用場景實際 DirectionalLight（keyLightDir: elevation 33°, azimuth 306°），
 * 約 (-0.68, 0.54, 0.49)，與場景受光／陰影一致，避免再錯用背景天空太陽圓盤 sunDiscDir。
 */
export const CHARACTER_SUN_DIR = computeKeyLightDirection();

/** 主角長袍下擺 GPU 擺動 uniform（零新材質／零額外 draw call） */
export interface RobeSwayUniforms {
  readonly time: { value: number };
  /** (localVelX, localFwd, flightFactor, speedH) */
  readonly flow: { value: Vector4 };
}

/** 角色材質細節與夕陽輪廓光參數 */
export interface CharacterMaterialStyle {
  readonly id: string;
  readonly rimHex: string;
  readonly rimStrength: number;
  readonly rimPower: number;
  readonly fillHex: string;
  readonly fillStrength: number;
  readonly sparkleHex: string;
  readonly gemHex: string;
  /** 是否啟用金邊微閃點（A7 主角完全取消閃點，對手維持） */
  readonly goldSparkle: boolean;
  /** 是否套用 A7 主角分色重塑（內袍深靛藍、兜帽／外襟深酒紅、皮革啡、兜帽深影面） */
  readonly restylePlayer?: boolean;
}

export const PLAYER_CHAR_STYLE: CharacterMaterialStyle = {
  id: 'player_wine_indigo',
  rimHex: '#ffaa62',
  // 強度上限壓至原本 0.34 的約 38%（0.13），並提高冪次令背視只剩幼細向陽線
  rimStrength: 0.13,
  rimPower: 4.8,
  fillHex: '#ffae74',
  // 降低視角補光，避免將長袍與面部洗平為單一橘紅平色
  fillStrength: 0.15,
  sparkleHex: '#fff0a8',
  gemHex: '#ff8a2b',
  goldSparkle: false,
  restylePlayer: true,
};

export const OPPONENT_CHAR_STYLE: CharacterMaterialStyle = {
  id: 'opp_indigo_silver',
  rimHex: '#b8d4ff',
  rimStrength: 0.12,
  rimPower: 4.8,
  fillHex: '#9cb4ff',
  fillStrength: 0.14,
  sparkleHex: '#e8f4ff',
  gemHex: '#7c6eff',
  goldSparkle: true,
};

/** 00GameDevs stone-arch.js 風格 3D 雜訊與布紋／皮革／金飾微閃共用 GLSL 函式 */
export const CHAR_NOISE_GLSL = /* glsl */ `
float chHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float chNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(chHash(i), chHash(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(chHash(i + vec3(0.0, 1.0, 0.0)), chHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(chHash(i + vec3(0.0, 0.0, 1.0)), chHash(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(chHash(i + vec3(0.0, 1.0, 1.0)), chHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}
float chClothWeave(vec3 p) {
  float warp = sin(p.x * 115.0 + sin(p.y * 28.0) * 0.6);
  float weft = sin(p.y * 115.0 + p.z * 45.0);
  float fibre = chNoise(p * vec3(24.0, 96.0, 32.0)) - 0.5;
  return (warp * weft) * 0.055 + fibre * 0.11;
}
float chLeatherGrain(vec3 p) {
  float cell = chNoise(p * 44.0);
  float fine = chNoise(p * 96.0);
  return (cell - 0.5) * 0.22 + (fine - 0.5) * 0.14;
}
float chGoldSparkle(vec3 p, vec3 nrm, vec3 viewDir, vec3 sunDir) {
  vec3 cell = floor(p * 68.0);
  float rnd = chHash(cell);
  vec3 h = normalize(viewDir + sunDir);
  float spec = pow(max(dot(nrm, h), 0.0), 22.0);
  float glint = smoothstep(0.76, 0.98, rnd) * (0.35 + spec * 1.45);
  return glint;
}
/** 方向性輪廓光遮罩：只喺向住太陽一側亮起，並保留極微弱逆光透邊，避免背光成圈發光 */
float chDirectionalRimMask(vec3 worldN, vec3 worldViewDir, vec3 sunDir) {
  float ndl = dot(worldN, sunDir);
  float sunFace = smoothstep(0.08, 0.65, ndl);
  float backView = smoothstep(0.25, 0.90, dot(-worldViewDir, sunDir));
  float backEdge = backView * 0.18 * smoothstep(-0.25, 0.35, ndl);
  return clamp(sunFace + backEdge, 0.0, 1.0);
}
`;

/** 模型載入時量度嘅綁定空間高度範圍（供長袍上下漸暗與面部陰影使用，零魔術常數） */
interface CharacterMeshBounds {
  /** (下擺底 Y, 兜帽頂 Y) */
  readonly robeBounds: Vector2;
  /** (下巴/頸底 Y, 額頭頂 Y, 臉頰最大 |X|, 保留) */
  readonly faceBounds: Vector4;
}

const DEFAULT_ROBE_BOUNDS = new Vector2(0.0, 2.2);
const DEFAULT_FACE_BOUNDS = new Vector4(1.42, 1.88, 0.28, 0.0);

/** 掃描模型幾何一次，精準統計長袍總高（含加長下擺餘量）與頭部膚色頂點範圍 */
function measureCharacterMeshBounds(root: Object3D): CharacterMeshBounds {
  const box = new Box3();
  let bodyMinY = Infinity;
  let bodyMaxY = -Infinity;
  let headMinY = Infinity;
  let headMaxY = -Infinity;
  let faceMinY = Infinity;
  let faceMaxY = -Infinity;
  let faceMaxAbsX = 0;

  root.traverse((obj) => {
    if (!(obj instanceof Mesh) || obj.name === 'Rogue_Cape') return;
    const geo = obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    geo.computeBoundingBox();
    if (geo.boundingBox) {
      box.copy(geo.boundingBox);
      if (/head/i.test(obj.name)) {
        headMinY = Math.min(headMinY, box.min.y);
        headMaxY = Math.max(headMaxY, box.max.y);
      } else {
        bodyMinY = Math.min(bodyMinY, box.min.y);
        bodyMaxY = Math.max(bodyMaxY, box.max.y);
      }
    }
    // 僅掃描頭部網格中的膚色頂點（對應 detectKayKitRole: c.y < 0.5 && c.x < 2.5）
    if (/head/i.test(obj.name)) {
      const uv = geo.getAttribute('uv');
      if (uv) {
        for (let i = 0; i < pos.count; i++) {
          const cx = Math.floor(uv.getX(i) * 8.0);
          const cy = Math.floor(uv.getY(i) * 4.0);
          if (cy < 0.5 && cx < 2.5) {
            const y = pos.getY(i);
            const ax = Math.abs(pos.getX(i));
            if (y < faceMinY) faceMinY = y;
            if (y > faceMaxY) faceMaxY = y;
            if (ax > faceMaxAbsX) faceMaxAbsX = ax;
          }
        }
      }
    }
  });

  const hasBody = Number.isFinite(bodyMinY) && Number.isFinite(bodyMaxY);
  const hasHead = Number.isFinite(headMinY) && Number.isFinite(headMaxY);
  const bodySpan = hasBody ? Math.max(0.1, bodyMaxY - bodyMinY) : 1.2;
  // 預留 0.36 * bodySpan 涵蓋 HeroRobeSkirt 加長下擺，令最底端最暗
  const robeBotY = hasBody ? bodyMinY - 0.36 * bodySpan : DEFAULT_ROBE_BOUNDS.x;
  const robeTopY = hasHead ? headMaxY : hasBody ? bodyMaxY : DEFAULT_ROBE_BOUNDS.y;

  const hasFace = Number.isFinite(faceMinY) && Number.isFinite(faceMaxY) && faceMaxY - faceMinY > 0.02;
  const faceBounds = hasFace
    ? new Vector4(faceMinY, faceMaxY, Math.max(0.08, faceMaxAbsX), 0)
    : hasHead
      ? new Vector4(headMinY, headMinY + (headMaxY - headMinY) * 0.62, 0.28, 0)
      : DEFAULT_FACE_BOUNDS.clone();

  return { robeBounds: new Vector2(robeBotY, Math.max(robeBotY + 0.2, robeTopY)), faceBounds };
}

/** A7 主角分色常數（內袍深靛藍、兜帽／外襟深酒紅、皮革啡、兜帽深影面） */
const HERO_PAL = {
  indigoMain: new Color('#1f2440'),
  indigoDark: new Color('#12162b'),
  indigoSeam: new Color('#293052'),
  wineMain: new Color('#7c1424'),
  wineDark: new Color('#420914'),
  wineSeam: new Color('#4c0d19'),
  leatherMain: new Color('#4a3122'),
  leatherDark: new Color('#2b1b12'),
  faceShadow: new Color('#0c0812'),
} as const;

/**
 * 載入時一次過為主角 KayKit 網格寫入分區屬性與修順肩部：
 * - `aCharZone`：0=深靛藍內袍與袖／腿，1=深酒紅兜帽，2=兜帽內部深影面（#0c0812）
 * - `aSkirtFlex`：基礎網格固定為 0，長袍下擺（HeroRobeSkirt）寫入 0..1 驅動擺動
 * - 順手收窄 `Rogue_Body` 上方外側四方肩角頂點，配合垂落布披肩令肩線柔和
 */
function preparePlayerMeshAttributes(root: Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof Mesh) || obj.name === 'Rogue_Cape') return;
    const geo = obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const uv = geo.getAttribute('uv');
    const isHead = /head/i.test(obj.name);
    const isBody = /body/i.test(obj.name);

    // 1) 收柔 Rogue_Body 上部外側四方肩甲頂點（保留原骨架權重與動畫，零新網格）
    if (isBody) {
      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      if (bb) {
        const spanY = Math.max(0.1, bb.max.y - bb.min.y);
        const halfX = Math.max(0.1, Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x)));
        const shoulderY0 = bb.min.y + spanY * 0.70;
        let touched = false;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const y = pos.getY(i);
          const ax = Math.abs(x);
          if (y > shoulderY0 && ax > halfX * 0.64) {
            const ty = Math.min(1, (y - shoulderY0) / (spanY * 0.28));
            const tx = Math.min(1, (ax - halfX * 0.64) / (halfX * 0.36));
            const k = ty * tx;
            pos.setX(i, x * (1 - 0.22 * k));
            pos.setY(i, y - spanY * 0.055 * k);
            touched = true;
          }
        }
        if (touched) {
          pos.needsUpdate = true;
          geo.computeVertexNormals();
        }
      }
    }

    // 2) 寫入 aCharZone 與 aSkirtFlex（頭部額外掃描膚色開口，連同眉眼五官一併壓入深影）
    const zones = new Float32Array(pos.count);
    const flex = new Float32Array(pos.count);
    if (isHead && uv) {
      let fMinY = Infinity;
      let fMaxY = -Infinity;
      let fMaxX = 0;
      let fMinZ = Infinity;
      for (let i = 0; i < pos.count; i++) {
        const cx = Math.floor(uv.getX(i) * 8.0);
        const cy = Math.floor(uv.getY(i) * 4.0);
        if (cy < 0.5 && cx < 2.5) {
          fMinY = Math.min(fMinY, pos.getY(i));
          fMaxY = Math.max(fMaxY, pos.getY(i));
          fMaxX = Math.max(fMaxX, Math.abs(pos.getX(i)));
          fMinZ = Math.min(fMinZ, pos.getZ(i));
        }
      }
      const hasFace = Number.isFinite(fMinY);
      for (let i = 0; i < pos.count; i++) {
        const cx = Math.floor(uv.getX(i) * 8.0);
        const cy = Math.floor(uv.getY(i) * 4.0);
        const isSkin = cy < 0.5 && cx < 2.5;
        const isCloth = Math.abs(cy - 1.0) < 0.5 && cx < 2.5;
        const inFaceBox = hasFace && !isCloth
          && pos.getZ(i) > fMinZ - 0.02
          && Math.abs(pos.getX(i)) <= fMaxX * 1.08
          && pos.getY(i) >= fMinY - 0.02
          && pos.getY(i) <= fMaxY + 0.04;
        zones[i] = isSkin || inFaceBox ? 2.0 : 1.0;
      }
    } else {
      zones.fill(isHead ? 1.0 : 0.0);
    }
    geo.setAttribute('aCharZone', new BufferAttribute(zones, 1));
    geo.setAttribute('aSkirtFlex', new BufferAttribute(flex, 1));
  });
}

/** 產生 KayKit 8×4 圖集分區辨識 GLSL：精準區分布料(0)、金銀飾(1)、皮革(2)、膚色(3) */
const KAYKIT_ROLE_GLSL = /* glsl */ `
float detectKayKitRole(vec2 uv) {
  vec2 c = floor(uv * vec2(8.0, 4.0));
  if (c.y < 0.5 && (abs(c.x - 5.0) < 0.5 || abs(c.x - 3.0) < 0.5)) return 1.0;
  if (c.y < 0.5 && c.x < 2.5) return 3.0;
  if ((c.y < 0.5 && c.x > 5.5) || (abs(c.y - 1.0) < 0.5 && c.x > 6.5) || (abs(c.y - 2.0) < 0.5 && (abs(c.x - 3.0) < 0.5 || abs(c.x - 5.0) < 0.5))) return 2.0;
  return 0.0;
}
`;

/**
 * 為 KayKit 基礎角色材質注入 00GameDevs 標準表面細節著色器（免新貼圖）：
 * - 布料區：織紋、水彩濃淡褶皺、邊緣磨損
 * - 金銀飾區：拉絲金屬質感、降粗糙度、夕陽高光微閃（sparkle）
 * - 皮革區：壓紋顆粒與縫線磨邊
 * - 夕陽方向性輪廓光＋視空間跟隨暖／冷補光（經 1-exp(-x) 壓縮防過曝）
 */
export function patchKayKitDetailMaterial(
  mat: MeshStandardMaterial,
  style: CharacterMaterialStyle,
  bounds?: CharacterMeshBounds,
  sway?: RobeSwayUniforms,
): void {
  const rimCol = new Color(style.rimHex);
  const fillCol = new Color(style.fillHex);
  const sparkleCol = new Color(style.sparkleHex);
  const robeBounds = bounds?.robeBounds ?? DEFAULT_ROBE_BOUNDS;
  const faceBounds = bounds?.faceBounds ?? DEFAULT_FACE_BOUNDS;
  const isPlayer = Boolean(style.restylePlayer);
  const useSparkle = style.goldSparkle;

  // 玩家分色改色分支與擺動頂點著色器片段（非玩家對手沿用原本路徑）
  const vertExtraDecl = isPlayer
    ? `attribute float aCharZone;\nattribute float aSkirtFlex;\nvarying float vCharZone;\nuniform float uRobeTime;\nuniform vec4 uRobeFlow;\n`
    : '';
  const vertExtraBegin = isPlayer
    ? `vCharZone = aCharZone;\n`
    : '';
  const vertExtraSkinned = isPlayer
    ? `if (aSkirtFlex > 0.001) {\n  float skF = aSkirtFlex;\n  float fly = clamp(uRobeFlow.z, 0.0, 1.5);\n  float spd = clamp(uRobeFlow.w, 0.0, 12.0);\n  float w1 = sin(uRobeTime * (2.6 + fly * 3.4) + transformed.x * 7.2 - transformed.y * 3.6);\n  float w2 = cos(uRobeTime * (4.1 + fly * 4.2) + transformed.z * 6.0);\n  vec2 rad = normalize(transformed.xz + vec2(0.0001, 0.0001));\n  float outFlare = (0.014 + min(0.065, spd * 0.0065) + fly * 0.036 + w2 * 0.011) * skF;\n  transformed.xz += rad * outFlare;\n  transformed.z -= (clamp(uRobeFlow.y, 0.0, 14.0) * 0.014 + fly * 0.22 + w1 * (0.018 + fly * 0.026)) * skF;\n  transformed.x += (-uRobeFlow.x * 0.012 + w1 * 0.016) * skF;\n  transformed.y += fly * 0.075 * skF;\n}\n`
    : '';

  const fragExtraDecl = isPlayer
    ? `varying float vCharZone;\nuniform vec3 uIndigoMain, uIndigoDark, uIndigoSeam, uWineMain, uWineDark, uWineSeam, uLeatherMain, uLeatherDark, uFaceShadowCol;\n`
    : '';

  const fragColorBody = isPlayer
    ? `float texL = clamp(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
            float texShade = smoothstep(0.05, 0.46, sqrt(texL));
            float chLeatherG = 0.0;
            bool isFaceVoid = vCharZone > 1.5 || (vCharZone > 0.5 && chRole > 2.5);
            if (isFaceVoid) {
              // 兜帽內部面孔深陰影（#0c0812 略帶冷紫，徹底隱去卡通五官貼圖）
              diffuseColor.rgb = uFaceShadowCol;
            } else if (chRole < 0.5) {
              vec3 baseCloth = vCharZone > 0.5
                ? mix(uWineDark, uWineMain, 0.24 + texShade * 0.76)
                : mix(uIndigoDark, uIndigoMain, 0.22 + texShade * 0.78);
              float robeH = clamp((vCharLocal.y - uRobeBounds.x) / max(0.01, uRobeBounds.y - uRobeBounds.x), 0.0, 1.0);
              float vertGrad = mix(0.72, 1.08, smoothstep(0.0, 0.90, robeH));
              float lowFold = (chNoise(vCharLocal * vec3(2.8, 0.95, 2.8) + vec3(0.0, chDrift * 0.25, 0.0)) - 0.5) * 0.26;
              float hemiShade = mix(0.88, 1.06, chLN.y * 0.5 + 0.5);
              float weave = chClothWeave(chP) * 0.70;
              float fold = (chPool - 0.5) * 0.15 - chRidge * 0.06;
              diffuseColor.rgb = baseCloth * vertGrad * hemiShade * (1.0 + lowFold + weave + fold);
              diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.93, 0.91, 1.06), diffuseColor.rgb, smoothstep(0.0, 0.55, robeH));
            } else if (chRole < 1.5) {
              // 原 KayKit 塊狀金邊改為同色系暗色縫線，保留清爽三條程序化幼金邊
              vec3 seamCol = vCharZone > 0.5 ? uWineSeam : uIndigoSeam;
              diffuseColor.rgb = seamCol * (0.90 + 0.22 * texShade + (chPool - 0.5) * 0.08);
            } else if (chRole < 2.5) {
              // 皮革啡（#4a3122）＋顆粒壓紋
              float lShade = smoothstep(0.09, 0.54, sqrt(texL));
              chLeatherG = chLeatherGrain(chP);
              diffuseColor.rgb = mix(uLeatherDark, uLeatherMain, 0.20 + lShade * 0.80) * (1.0 + chLeatherG - chRidge * 0.07);
            } else {
              diffuseColor.rgb *= 0.86;
            }`
    : `if (chRole < 0.5) {
              float robeH = clamp((vCharLocal.y - uRobeBounds.x) / max(0.01, uRobeBounds.y - uRobeBounds.x), 0.0, 1.0);
              float vertGrad = mix(0.70, 1.08, smoothstep(0.0, 0.90, robeH));
              float lowFold = (chNoise(vCharLocal * vec3(2.8, 0.95, 2.8) + vec3(0.0, chDrift * 0.25, 0.0)) - 0.5) * 0.28;
              float hemiShade = mix(0.88, 1.06, chLN.y * 0.5 + 0.5);
              float weave = chClothWeave(chP) * 0.72;
              float fold = (chPool - 0.5) * 0.16 - chRidge * 0.07;
              float edgeWear = smoothstep(0.48, 0.92, chNoise(chP * 6.5)) * 0.06;
              diffuseColor.rgb *= vertGrad * hemiShade * (1.0 + lowFold + weave + fold);
              diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.94, 0.92, 1.06), diffuseColor.rgb, smoothstep(0.0, 0.55, robeH));
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.14 + vec3(0.03, 0.02, 0.015), edgeWear);
            } else if (chRole < 1.5) {
              float brush = sin(chP.y * 90.0 + chP.x * 35.0) * 0.05;
              diffuseColor.rgb *= 1.06 + brush + (chPool - 0.5) * 0.10;
            } else if (chRole < 2.5) {
              float grain = chLeatherGrain(chP);
              diffuseColor.rgb *= 1.0 + grain - chRidge * 0.08;
            } else {
              float isHeadSkin = smoothstep(uFaceBounds.x - 0.12, uFaceBounds.x - 0.02, vCharLocal.y);
              float faceT = clamp((vCharLocal.y - uFaceBounds.x) / max(0.01, uFaceBounds.y - uFaceBounds.x), 0.0, 1.0);
              float cheekX = clamp(abs(vCharLocal.x) / max(0.01, uFaceBounds.z), 0.0, 1.0);
              float hoodShade = smoothstep(0.54, 0.96, faceT) + smoothstep(0.55, 1.0, cheekX) * smoothstep(0.35, 0.85, faceT) * 0.18;
              float cheekBand = smoothstep(0.18, 0.48, faceT) * (1.0 - smoothstep(0.54, 0.80, faceT));
              float cheekWarm = cheekBand * (0.45 + 0.55 * smoothstep(0.12, 0.55, cheekX) * (1.0 - smoothstep(0.75, 1.05, cheekX)));
              float chinAO = clamp((1.0 - smoothstep(0.0, 0.28, faceT)) * 0.72 + smoothstep(0.15, -0.55, chLN.y) * 0.45, 0.0, 1.0);
              vec3 faceCol = diffuseColor.rgb;
              faceCol = mix(faceCol, faceCol * vec3(0.74, 0.68, 0.78), clamp(hoodShade, 0.0, 1.0) * 0.78);
              faceCol = mix(faceCol, faceCol * vec3(1.09, 0.96, 0.91) + vec3(0.032, 0.009, 0.004), cheekWarm * 0.65);
              faceCol = mix(faceCol, faceCol * vec3(0.72, 0.66, 0.74), chinAO * 0.82);
              diffuseColor.rgb = mix(diffuseColor.rgb, faceCol, isHeadSkin);
            }`;
  const fragRoughBody = isPlayer
    ? `if (isFaceVoid) roughnessFactor = 0.98;
            else if (chRole > 0.5 && chRole < 1.5) roughnessFactor = 0.84;
            else if (chRole > 1.5 && chRole < 2.5) roughnessFactor = clamp(0.56 + chLeatherG * 0.45, 0.42, 0.74);`
    : `if (chRole > 0.5 && chRole < 1.5) roughnessFactor = min(roughnessFactor, 0.28);
            else if (chRole > 1.5 && chRole < 2.5) roughnessFactor = mix(roughnessFactor, 0.54, 0.55);`;
  const fragMetalBody = isPlayer
    ? `if (isFaceVoid || (chRole > 0.5 && chRole < 1.5)) metalnessFactor = 0.0;`
    : `if (chRole > 0.5 && chRole < 1.5) metalnessFactor = max(metalnessFactor, 0.78);`;
  const fragSparkleBlock = useSparkle
    ? `if (chRole > 0.5 && chRole < 1.5) {
              float spk = chGoldSparkle(vCharLocal * 2.1, chWN, chWV, uSunDir);
              extraGlow += uSparkleColor * spk * 0.85;
            }`
    : '';
  const fragVoidGuard = isPlayer ? `if (isFaceVoid) extraGlow = vec3(0.0);` : '';

  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uRimColor'] = { value: rimCol };
      shader.uniforms['uRimStrength'] = { value: style.rimStrength };
      shader.uniforms['uRimPower'] = { value: style.rimPower };
      shader.uniforms['uFillColor'] = { value: fillCol };
      shader.uniforms['uFillStrength'] = { value: style.fillStrength };
      shader.uniforms['uSparkleColor'] = { value: sparkleCol };
      shader.uniforms['uSunDir'] = { value: CHARACTER_SUN_DIR };
      shader.uniforms['uRobeBounds'] = { value: robeBounds };
      shader.uniforms['uFaceBounds'] = { value: faceBounds };
      if (isPlayer) {
        shader.uniforms['uRobeTime'] = sway?.time ?? { value: 0 };
        shader.uniforms['uRobeFlow'] = sway?.flow ?? { value: new Vector4() };
        shader.uniforms['uIndigoMain'] = { value: HERO_PAL.indigoMain };
        shader.uniforms['uIndigoDark'] = { value: HERO_PAL.indigoDark };
        shader.uniforms['uIndigoSeam'] = { value: HERO_PAL.indigoSeam };
        shader.uniforms['uWineMain'] = { value: HERO_PAL.wineMain };
        shader.uniforms['uWineDark'] = { value: HERO_PAL.wineDark };
        shader.uniforms['uWineSeam'] = { value: HERO_PAL.wineSeam };
        shader.uniforms['uLeatherMain'] = { value: HERO_PAL.leatherMain };
        shader.uniforms['uLeatherDark'] = { value: HERO_PAL.leatherDark };
        shader.uniforms['uFaceShadowCol'] = { value: HERO_PAL.faceShadow };
      }
      shader.vertexShader =
        `${vertExtraDecl}varying vec3 vCharLocal;\nvarying vec3 vCharLocalN;\nvarying vec3 vCharWorldN;\nvarying vec3 vCharWorldV;\n` +
        shader.vertexShader
          .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>\nvCharWorldN = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertExtraBegin}vCharLocal = position;\nvCharLocalN = normalize(normal);`)
          .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${vertExtraSkinned}`)
          .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvCharWorldV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader =
        `${fragExtraDecl}varying vec3 vCharLocal;\nvarying vec3 vCharLocalN;\nvarying vec3 vCharWorldN;\nvarying vec3 vCharWorldV;\nuniform vec3 uRimColor, uFillColor, uSparkleColor, uSunDir;\nuniform vec2 uRobeBounds;\nuniform vec4 uFaceBounds;\nuniform float uRimStrength, uRimPower, uFillStrength;\n${CHAR_NOISE_GLSL}\n${KAYKIT_ROLE_GLSL}\n` +
        shader.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
            float chRole = 0.0;
            #ifdef USE_MAP
              chRole = detectKayKitRole(vMapUv);
            #endif
            vec3 chP = vCharLocal * 2.1;
            vec3 chLN = normalize(vCharLocalN);
            float chDrift = chNoise(chP * 1.1) * 1.4;
            float chPool = chNoise(chP * 2.2 + vec3(chDrift, chDrift * 0.5, 0.0));
            float chRidge = 1.0 - smoothstep(0.03, 0.14, abs(chPool - 0.5));
            ${fragColorBody}`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${fragRoughBody}`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${fragMetalBody}`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            vec3 chN = normalize(normal);
            vec3 chV = normalize(vViewPosition);
            vec3 chWN = normalize(vCharWorldN);
            vec3 chWV = normalize(vCharWorldV);
            float ndv = clamp(abs(dot(chN, chV)), 0.0, 1.0);
            float rimMask = chDirectionalRimMask(chWN, chWV, uSunDir);
            float rimF = pow(1.0 - ndv, uRimPower) * rimMask;
            float skinDamp = chRole > 2.5 ? 0.30 : 1.0;
            vec3 extraGlow = uRimColor * rimF * uRimStrength * skinDamp;
            if (uFillStrength > 0.001 && chRole < 2.5) {
              vec3 fillDir = normalize(vec3(-0.42, 0.48, 0.77));
              float fillNdl = max(dot(chN, fillDir), 0.0) * 0.65 + 0.35;
              float peak = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
              extraGlow += diffuseColor.rgb * uFillColor * (fillNdl * (uFillStrength / (peak + 0.22)));
            }
            ${fragSparkleBlock}
            ${fragVoidGuard}
            totalEmissiveRadiance += vec3(1.0) - exp(-extraGlow);`);
    },
    `char_kaykit_detail_v4_${style.id}`,
  );
}

/** 套用細節著色器至 KayKit 模型並隱藏原本僵硬的靜態 Rogue_Cape（改由 ShaderCloth 取代防穿模） */
export function styleKayKitCharacter(root: Object3D, style: CharacterMaterialStyle): RobeSwayUniforms {
  const sway: RobeSwayUniforms = { time: { value: 0 }, flow: { value: new Vector4() } };
  if (style.restylePlayer) preparePlayerMeshAttributes(root);
  const bounds = measureCharacterMeshBounds(root);
  const patched = new Set<MeshStandardMaterial>();
  root.traverse((obj) => {
    if (obj.name === 'Rogue_Cape') {
      obj.visible = false;
      return;
    }
    if (!(obj instanceof Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof MeshStandardMaterial) || patched.has(m)) continue;
      patched.add(m);
      if (m.map) {
        m.map.magFilter = NearestFilter;
        m.map.needsUpdate = true;
      }
      m.roughness = Math.max(0.68, m.roughness);
      patchKayKitDetailMaterial(m, style, bounds, sway);
    }
  });
  return sway;
}

/**
 * 配件共用細節材質（依頂點屬性 aPartRole 區分 0=布料、1=金銀飾微閃、2=皮革壓紋、3=法杖魔晶發光）：
 * 讓 assembleObject 風格拼合的多零件（肩披、衣擺、腰包、兜帽金邊、法杖）共用同一材質，壓低 draw call。
 */
export function createAccessoryDetailMaterial(
  style: CharacterMaterialStyle,
): { material: MeshStandardMaterial; timeUniform: { value: number } } {
  const mat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
  });
  const rimCol = new Color(style.rimHex);
  const fillCol = new Color(style.fillHex);
  const sparkleCol = new Color(style.sparkleHex);
  const gemCol = new Color(style.gemHex);
  const timeUniform = { value: 0 };

  const useSparkle = style.goldSparkle;
  const accSparkleBlock = useSparkle
    ? `if (vPartRole > 0.5 && vPartRole < 1.5) {
              accGlow += uSparkleColor * chGoldSparkle(vAccLocal * 2.8, accWN, accWV, uSunDir) * 0.92;
            } else `
    : '';

  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uRimColor'] = { value: rimCol };
      shader.uniforms['uRimStrength'] = { value: style.rimStrength };
      shader.uniforms['uRimPower'] = { value: style.rimPower };
      shader.uniforms['uFillColor'] = { value: fillCol };
      shader.uniforms['uFillStrength'] = { value: style.fillStrength * 0.75 };
      shader.uniforms['uSparkleColor'] = { value: sparkleCol };
      shader.uniforms['uGemColor'] = { value: gemCol };
      shader.uniforms['uSunDir'] = { value: CHARACTER_SUN_DIR };
      shader.uniforms['uTime'] = timeUniform;
      shader.vertexShader =
        `attribute float aPartRole;\nvarying float vPartRole;\nvarying vec3 vAccLocal;\nvarying vec3 vAccWorldN;\nvarying vec3 vAccWorldV;\n` +
        shader.vertexShader
          .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>\nvAccWorldN = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPartRole = aPartRole;\nvAccLocal = position;`)
          .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvAccWorldV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader =
        `varying float vPartRole;\nvarying vec3 vAccLocal;\nvarying vec3 vAccWorldN;\nvarying vec3 vAccWorldV;\nuniform vec3 uRimColor, uFillColor, uSparkleColor, uGemColor, uSunDir;\nuniform float uRimStrength, uRimPower, uFillStrength, uTime;\n${CHAR_NOISE_GLSL}\n` +
        shader.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec3 accP = vAccLocal * 2.8;
            float accPool = chNoise(accP * 2.4 + vec3(chNoise(accP) * 1.2));
            float accRidge = 1.0 - smoothstep(0.03, 0.14, abs(accPool - 0.5));
            float accLeatherG = 0.0;
            if (vPartRole < 0.5) {
              // 配件布料（披肩、兜帽暗邊）：由上至下微暗＋低頻褶皺層次
              float accVert = mix(0.78, 1.06, clamp((vAccLocal.y + 0.45) / 0.85, 0.0, 1.0));
              float accLowFold = (chNoise(vAccLocal * vec3(3.2, 1.1, 3.2)) - 0.5) * 0.22;
              diffuseColor.rgb *= accVert * (1.0 + accLowFold + chClothWeave(accP) * 0.72 + (accPool - 0.5) * 0.14 - accRidge * 0.06);
            } else if (vPartRole < 1.5) {
              diffuseColor.rgb *= 1.04 + sin(accP.y * 85.0 + accP.x * 32.0) * 0.05 + (accPool - 0.5) * 0.08;
            } else if (vPartRole < 2.5) {
              accLeatherG = chLeatherGrain(accP);
              diffuseColor.rgb *= 1.0 + accLeatherG - accRidge * 0.08;
            } else {
              diffuseColor.rgb = mix(diffuseColor.rgb, uGemColor * 1.25, 0.55);
            }`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            if (vPartRole > 0.5 && vPartRole < 1.5) roughnessFactor = 0.28;
            else if (vPartRole > 1.5 && vPartRole < 2.5) roughnessFactor = clamp(0.56 + accLeatherG * 0.42, 0.42, 0.72);
            else if (vPartRole >= 2.5) roughnessFactor = 0.16;`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
            if (vPartRole > 0.5 && vPartRole < 1.5) metalnessFactor = 0.80;
            else if (vPartRole >= 2.5) metalnessFactor = 0.15;`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            vec3 accN = normalize(normal);
            vec3 accV = normalize(vViewPosition);
            vec3 accWN = normalize(vAccWorldN);
            vec3 accWV = normalize(vAccWorldV);
            float ndv = clamp(abs(dot(accN, accV)), 0.0, 1.0);
            float rimMask = chDirectionalRimMask(accWN, accWV, uSunDir);
            vec3 accGlow = uRimColor * pow(1.0 - ndv, uRimPower) * uRimStrength * rimMask;
            if (uFillStrength > 0.001 && vPartRole < 2.5) {
              float fillNdl = max(dot(accN, normalize(vec3(-0.42, 0.48, 0.77))), 0.0) * 0.62 + 0.38;
              accGlow += diffuseColor.rgb * uFillColor * (fillNdl * uFillStrength * 0.48);
            }
            ${accSparkleBlock}if (vPartRole >= 2.5) {
              float pulse = 0.82 + 0.28 * sin(uTime * 3.8 + vAccLocal.y * 6.0);
              accGlow += uGemColor * (1.25 + (1.0 - ndv) * 1.1) * pulse;
            }
            totalEmissiveRadiance += vec3(1.0) - exp(-accGlow);`);
    },
    `char_acc_detail_v4_${style.id}`,
  );
  return { material: mat, timeUniform };
}
