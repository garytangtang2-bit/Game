import { BufferAttribute, BufferGeometry, DoubleSide, MeshStandardMaterial, Vector3 } from 'three';
import { KEY_LIGHT_DIR } from '../destruction/StoneSurfacePatch';

/**
 * GR5 試做（Gary 12-10：「點解人哋嘅草地靚咁多」）：網址加 ?grass2 開「逐條幼草」版本。
 * 參考片草地係一張厚草氈：好多條 2–3 cm 闊嘅單條草、高度一致、飽和鮮綠、草根深綠草尖黃綠，睇唔到泥。
 * 舊版每叢係 14 塊闊葉，似一叢叢植物。未經 Gary 批准前預設保持舊版。
 */
export const FINE_GRASS = typeof location !== 'undefined' && new URLSearchParams(location.search).has('grass2');

/** 單簇草叢模型局部最高高度（公尺），供實例縮放與 debugGroundReport 精確換算實際世界高度 */
export const MEADOW_TUFT_MAX_HEIGHT = 0.44;

/**
 * 參考 00GameDevs `objects/plants/grass-clump.js` 多層彎曲草葉條帶寫法：
 * - 14 片分層草葉（內圈 5 片直立較高＋外圈 9 片弧形外展，覆蓋直徑 ~0.95 m），消除稀疏光地感
 * - 葉寬依草葉輪廓先寬後尖（base 0.65 → mid 1.0 → upper 0.58 → 尖端收束）
 * - 頂點色近地暗（根部 AO 0.46）至葉尖暖黃亮色（1.18），配合向上微外張法線對抗背光發黑
 */
export function buildMeadowTuftGeometry(): BufferGeometry {
  if (FINE_GRASS) return buildFineBladeTuftGeometry();
  const bladeCount = 14;
  const segs = 3; // 每片草葉 3 段（5 三角形 × 14 葉 = 70 三角形／簇）
  const widthCurve = [0.68, 1.0, 0.56] as const;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (let b = 0; b < bladeCount; b++) {
    const isInner = b < 5;
    // 黃金角散佈避免草葉成十字平面感
    const ang = b * 2.399963 + (isInner ? 0.25 : 0.72);
    const radial = isInner
      ? (b === 0 ? 0.015 : 0.055 + (b % 3) * 0.028)
      : 0.145 + ((b - 5) % 4) * 0.048;
    const rx = Math.cos(ang) * radial;
    const rz = Math.sin(ang) * radial;
    const yawJitter = ((b * 37) % 11 - 5) * 0.065;
    const dirX = Math.cos(ang + yawJitter);
    const dirZ = Math.sin(ang + yawJitter);
    const sideX = -dirZ;
    const sideZ = dirX;

    // 內圈較高直立（0.28..0.44 m）、外圈較低外展（0.18..0.35 m），嚴格 ≤ MEADOW_TUFT_MAX_HEIGHT
    const h = isInner
      ? 0.28 + ((b * 19) % 5) * 0.04
      : 0.18 + ((b * 23) % 6) * 0.034;
    const lean = isInner
      ? 0.07 + ((b * 13) % 4) * 0.022
      : 0.13 + ((b * 17) % 5) * 0.026;
    const halfW = (isInner ? 0.028 : 0.032) + (b % 3) * 0.0045;
    const baseVert = pos.length / 3;

    // 向上微外張法線：受主光與半球天光均勻照亮，避免垂直面背光成黑影
    const outWeight = isInner ? 0.24 : 0.34;
    const nLen = Math.hypot(dirX * outWeight, 0.94, dirZ * outWeight);
    const nx = (dirX * outWeight) / nLen;
    const ny = 0.94 / nLen;
    const nz = (dirZ * outWeight) / nLen;

    // 每葉獨立微色差（深淺錯落）
    const bladeTone = 0.90 + ((b * 29) % 7) * 0.032;

    for (let s = 0; s < segs; s++) {
      const t = s / segs;
      const w = halfW * widthCurve[s]!;
      const cx = rx + dirX * lean * t * t;
      const cz = rz + dirZ * lean * t * t;
      const cy = h * t;
      // 近地暗（0.46）、中段飽滿、近尖明亮帶暖色
      const shade = (0.46 + t * 0.60) * bladeTone;
      const warmR = 0.94 + t * 0.18;
      const warmG = 1.00 + t * 0.08;
      const warmB = 0.84 - t * 0.04;

      pos.push(cx - sideX * w, cy, cz - sideZ * w);
      norm.push(nx, ny, nz);
      uv.push(0, t);
      col.push(shade * warmR, shade * warmG, shade * warmB);

      pos.push(cx + sideX * w, cy, cz + sideZ * w);
      norm.push(nx, ny, nz);
      uv.push(1, t);
      col.push(shade * warmR, shade * warmG, shade * warmB);
    }
    // 葉尖單頂點（暖黃受光高光）
    pos.push(rx + dirX * lean, h, rz + dirZ * lean);
    norm.push(nx, ny, nz);
    uv.push(0.5, 1.0);
    col.push(1.22 * bladeTone, 1.18 * bladeTone, 0.86 * bladeTone);

    for (let s = 0; s < segs - 1; s++) {
      const v0 = baseVert + s * 2;
      idx.push(v0, v0 + 1, v0 + 3, v0, v0 + 3, v0 + 2);
    }
    const topPair = baseVert + (segs - 1) * 2;
    const tipIdx = baseVert + segs * 2;
    idx.push(topPair, topPair + 1, tipIdx);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.setIndex(idx);
  return geo;
}

/**
 * 逐條幼草草叢：44 條單條草（每條 2 段＋尖 = 3 三角形），散佈喺半徑約 0.3 m 圓內，
 * 高度集中 0.30–0.44 m（似剪齊嘅草氈），輕微向外同隨機方向彎；草根深綠 → 草尖黃綠
 */
function buildFineBladeTuftGeometry(): BufferGeometry {
  const bladeCount = 44;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  // 固定種子亂數（每叢形狀一樣，靠實例旋轉／縮放變化）
  let seed = 917331;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let b = 0; b < bladeCount; b++) {
    // 均勻圓盤分佈（黃金角＋平方根半徑），中間密外圈疏少少
    const ang = b * 2.399963 + rnd() * 0.4;
    const radial = 0.3 * Math.sqrt((b + 0.5) / bladeCount);
    const rx = Math.cos(ang) * radial;
    const rz = Math.sin(ang) * radial;
    // 草葉面向隨機（唔好全部對住中心，避免放射狀）
    const face = rnd() * Math.PI * 2;
    const sideX = Math.cos(face);
    const sideZ = Math.sin(face);
    // 彎向：大致向外＋隨機
    const lean = 0.05 + rnd() * 0.09;
    const leanA = ang + (rnd() - 0.5) * 1.6;
    const lx = Math.cos(leanA) * lean;
    const lz = Math.sin(leanA) * lean;
    const h = 0.3 + rnd() * 0.14;
    const halfW = 0.0105 + rnd() * 0.0045;
    const baseVert = pos.length / 3;
    const nLen = Math.hypot(lx * 1.8, 0.95, lz * 1.8);
    const nx = (lx * 1.8) / nLen;
    const ny = 0.95 / nLen;
    const nz = (lz * 1.8) / nLen;
    const tone = 0.9 + rnd() * 0.2;
    const ts = [0, 0.55] as const;
    const ws = [1.0, 0.72] as const;
    for (let s2 = 0; s2 < 2; s2++) {
      const t = ts[s2]!;
      const w = halfW * ws[s2]!;
      const cx = rx + lx * t * t;
      const cz = rz + lz * t * t;
      const cy = h * t;
      // 草根深綠（0.42）→ 中段飽滿綠
      const sh = (0.42 + t * 0.62) * tone;
      pos.push(cx - sideX * w, cy, cz - sideZ * w, cx + sideX * w, cy, cz + sideZ * w);
      norm.push(nx, ny, nz, nx, ny, nz);
      uv.push(0, t, 1, t);
      col.push(sh * 0.86, sh, sh * 0.7, sh * 0.86, sh, sh * 0.7);
    }
    // 草尖：黃綠受光
    pos.push(rx + lx, h, rz + lz);
    norm.push(nx, ny, nz);
    uv.push(0.5, 1);
    col.push(1.16 * tone, 1.2 * tone, 0.62 * tone);
    idx.push(baseVert, baseVert + 1, baseVert + 3, baseVert, baseVert + 3, baseVert + 2, baseVert + 2, baseVert + 3, baseVert + 4);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.setIndex(idx);
  return geo;
}

export interface MeadowMaterialBundle {
  readonly material: MeshStandardMaterial;
  update(elapsed: number): void;
  setSunDirection(dir: Vector3): void;
  setFadeRange(startM: number, endM: number): void;
  setCharacterPositions(playerPos?: Vector3, bossPos?: Vector3): void;
  dispose(): void;
}

/**
 * 參考 00GameDevs `painterly-grass.js` 與 `grass-clump.js`（createVegetationMaterial）：
 * - MeshStandardMaterial + onBeforeCompile：GPU 風場擺動＋主角／Boss 靠近推開彎伏互動
 * - 近鏡 2.5 m 淡出＋遠距按畫質平滑縮矮抖色溶解淡出（不引入半透明排序）
 * - 近地暗（草根 AO）、中段多尺度陽光草坡色斑、葉尖暖黃受光透射
 */
export function createMeadowGrassMaterial(): MeadowMaterialBundle {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new Vector3(-0.35, 0.45, -0.82).normalize() },
    uKeyDir: { value: KEY_LIGHT_DIR.clone().normalize() },
    uPlayerPos: { value: new Vector3(999, -999, 999) },
    uBossPos: { value: new Vector3(999, -999, 999) },
    uFadeStart: { value: 42.0 },
    uFadeEnd: { value: 58.0 },
  };
  const material = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    side: DoubleSide,
  });
  material.customProgramCacheKey = () => 't12c-meadow-grass-v3';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `uniform float uTime;\nuniform vec3 uPlayerPos;\nuniform vec3 uBossPos;\nuniform float uFadeStart;\nuniform float uFadeEnd;\nvarying float vBladeH;\nvarying float vNearFade;\nvarying vec3 vBladeWorld;\n` +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float bladeH = clamp(position.y / ${MEADOW_TUFT_MAX_HEIGHT.toFixed(3)}, 0.0, 1.0);
          vBladeH = bladeH;
          vec3 instOrigin = vec3(0.0);
          vec3 instAxisX = vec3(1.0, 0.0, 0.0);
          vec3 instAxisZ = vec3(0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
            instAxisX = instanceMatrix[0].xyz;
            instAxisZ = instanceMatrix[2].xyz;
          #endif
          vec3 instWorld = (modelMatrix * vec4(instOrigin, 1.0)).xyz;
          // 近鏡 2.5 m 淡出＋遠距按畫質縮矮溶解淡出
          float camDist = distance(instWorld, cameraPosition);
          float nearScale = smoothstep(0.90, 2.50, camDist);
          float nearFade = smoothstep(1.15, 2.50, camDist);
          float farFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, camDist);
          vNearFade = nearFade * farFade;
          transformed *= mix(0.04, 1.0, nearScale * mix(0.25, 1.0, farFade));
          // 風場波浪擺動（根部完全鎖定，葉尖幅度受限不飛點）
          float bend = bladeH * bladeH;
          float gust = sin(uTime * 1.75 + instWorld.x * 0.24 + instWorld.z * 0.21) * 0.058
                     + sin(uTime * 3.05 + instWorld.x * 0.58 - instWorld.z * 0.44) * 0.024;
          gust = clamp(gust, -0.085, 0.085) * nearScale;
          vec2 pushW = vec2(gust, gust * 0.62);
          float pressDown = abs(gust) * 0.14;
          // 角色靠近推開互動（主角半徑 1.45 m、Boss 半徑 3.1 m）
          vec2 pDiff = instWorld.xz - uPlayerPos.xz;
          float pDist = length(pDiff);
          if (pDist < 1.45 && abs(instWorld.y - uPlayerPos.y) < 1.85) {
            float pStr = (1.0 - smoothstep(0.18, 1.45, pDist)) * 0.28;
            vec2 pDir = pDist > 0.001 ? pDiff / pDist : vec2(1.0, 0.0);
            pushW += pDir * pStr;
            pressDown += pStr * 0.55;
          }
          vec2 bDiff = instWorld.xz - uBossPos.xz;
          float bDist = length(bDiff);
          if (bDist < 3.10 && abs(instWorld.y - uBossPos.y) < 4.2) {
            float bStr = (1.0 - smoothstep(0.55, 3.10, bDist)) * 0.34;
            vec2 bDir = bDist > 0.001 ? bDiff / bDist : vec2(1.0, 0.0);
            pushW += bDir * bStr;
            pressDown += bStr * 0.60;
          }
          vec3 pushVec = vec3(pushW.x, 0.0, pushW.y);
          float sx2 = max(1e-4, dot(instAxisX, instAxisX));
          float sz2 = max(1e-4, dot(instAxisZ, instAxisZ));
          transformed.x += (dot(instAxisX, pushVec) / sx2) * bend;
          transformed.z += (dot(instAxisZ, pushVec) / sz2) * bend;
          transformed.y -= min(pressDown * bend, transformed.y * 0.68);`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 mdWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            mdWp = instanceMatrix * mdWp;
          #endif
          vBladeWorld = (modelMatrix * mdWp).xyz;`,
        );

    shader.fragmentShader =
      `uniform vec3 uSunDir;\nuniform vec3 uKeyDir;\nvarying float vBladeH;\nvarying float vNearFade;\nvarying vec3 vBladeWorld;\n` +
      shader.fragmentShader
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          if (vNearFade < 0.995) {
            float dither = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
            if (dither > vNearFade) discard;
          }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          // 世界空間大／中尺度陽光草坡色斑＋近地暗、葉尖暖亮三階明暗
          float macroWave = sin(vBladeWorld.x * 0.09 + cos(vBladeWorld.z * 0.08) * 1.8) * 0.5 + 0.5;
          float patchWave = sin(vBladeWorld.x * 0.21 + cos(vBladeWorld.z * 0.19) * 1.45) * 0.5 + 0.5;
          float sunPatch = smoothstep(0.22, 0.86, patchWave * 0.62 + macroWave * 0.38);
          float rootDark = mix(0.76, 1.14, smoothstep(0.08, 0.78, vBladeH));
          diffuseColor.rgb *= rootDark * (0.88 + sunPatch * 0.22);
          vec3 warmTip = vec3(0.16, 0.16, 0.02) * smoothstep(0.36, 1.0, vBladeH);
          diffuseColor.rgb += warmTip * (0.50 + 0.50 * sunPatch);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          // 背光暖黃透光（translucency）＋柔和草葉散射，根部保持陰影、尖端亮透
          vec3 bladeView = normalize(cameraPosition - vBladeWorld);
          float backSun = pow(clamp(dot(-bladeView, normalize(uSunDir)), 0.0, 1.0), 2.4);
          float backKey = pow(clamp(dot(-bladeView, normalize(uKeyDir)), 0.0, 1.0), 2.2);
          float rimMask = smoothstep(0.26, 1.0, vBladeH);
          vec3 sssFill = diffuseColor.rgb * (0.10 + 0.18 * vBladeH);
          vec3 transGlow = vec3(0.34, 0.35, 0.06) * rimMask * (0.20 + 0.58 * max(backSun, backKey * 0.85));
          totalEmissiveRadiance += vec3(1.0) - exp(-(sssFill + transGlow));`,
        );
  };

  return {
    material,
    update(elapsed: number): void {
      uniforms.uTime.value = elapsed;
    },
    setSunDirection(dir: Vector3): void {
      uniforms.uSunDir.value.copy(dir).normalize();
    },
    setFadeRange(startM: number, endM: number): void {
      uniforms.uFadeStart.value = startM;
      uniforms.uFadeEnd.value = endM;
    },
    setCharacterPositions(playerPos?: Vector3, bossPos?: Vector3): void {
      if (playerPos) uniforms.uPlayerPos.value.copy(playerPos);
      else uniforms.uPlayerPos.value.set(999, -999, 999);
      if (bossPos) uniforms.uBossPos.value.copy(bossPos);
      else uniforms.uBossPos.value.set(999, -999, 999);
    },
    dispose(): void {
      material.dispose();
    },
  };
}
