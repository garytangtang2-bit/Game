import { type Camera, Group, Mesh, ShaderMaterial, Sphere, Vector3 } from 'three';
import type { QualityLevel } from '../../render/Quality';
import createPainterlyGrass, { type PainterlyGrassInstance } from '../../vfx/lib/presets/painterly-grass.js';
import { DESTRUCTIBLE_FOOTPRINTS } from '../destruction/arenaBuildings';
import { createSeededRng } from '../destruction/generators';
import { islandEdgeRadius, sampleIslandHeight } from '../islandGeo';
import type { TerrainDeformEvent } from '../terrain/types';
import { curvedStonePathFactor } from './GroundPathField';

/** 擺放類型：石板路緣、建築牆腳、浮島外緣 */
type GrassZone = 'tileEdge' | 'buildingBase' | 'islandRim';

interface GrassPatchSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scaleXZ: number;
  readonly scaleY: number;
  readonly color: string;
  readonly zone: GrassZone;
}

interface GrassPatchRuntime {
  readonly inst: PainterlyGrassInstance;
  readonly spec: GrassPatchSpec;
  readonly size: number;
  active: boolean;
  destroyed: boolean;
  flattenMul: number;
  lastDensity: number;
}

/** painterly-grass 預設草根分佈半徑（legacyRuntime：root = (seed*2-1) * 1.85） */
const PRESET_ROOT_RADIUS = 1.85;
/** legacyRuntime 中單片草葉理論最高局部高度（1.12 * 1.10）與白花最高局部高度（0.93 * 0.82 修正後） */
const PRESET_GRASS_MAX_H = 1.232;
const PRESET_FLOWER_MAX_H = 0.78;
/** 精選英雄叢數量（由 18 片縮減至 6 片，減少 67% closure 記憶體與 24 draw calls，全島覆蓋交由 GroundMeadowField） */
const ZONE_TARGETS: Readonly<Record<GrassZone, number>> = { tileEdge: 3, buildingBase: 2, islandRim: 1 };
const PATCHES_BY_QUALITY: Readonly<Record<QualityLevel, number>> = { low: 2, medium: 4, high: 6 };
const DENSITY_BY_QUALITY: Readonly<Record<QualityLevel, number>> = { low: 0.40, medium: 0.70, high: 0.85 };
/** 兩片草叢中心最少間距 */
const MIN_PATCH_GAP = 6.0;
/** 主對戰中心半徑內不放草 */
const CENTER_CLEAR_RADIUS = 6.2;

/** 陽光黃綠草色盤（亮面約 #9bb04a、暗面約 #4f6b2e） */
const PATCH_COLORS: readonly string[] = [
  '#9ab548', '#aac150', '#84a83e', '#b3c656', '#8eb044',
];

/**
 * 在不修改 src/vfx/lib/** 第三方原檔的前提下，為 painterly-grass 實例材質加上：
 * 1) 距離鏡頭 2.5 m 內縮矮＋抖色溶解淡出（避免巨型草葉貼近鏡頭遮住主角與準星）
 * 2) 主角／Boss 靠近推開互動（共享 uPlayerPos／uBossPos uniform，零每幀配置）
 * 3) 限制白花高度至 ≤ 0.28 m；草根暗、葉尖亮帶暖色
 */
function patchPainterlyGrassMaterial(
  mat: ShaderMaterial,
  playerUniform: { value: Vector3 },
  bossUniform: { value: Vector3 },
): void {
  if (mat.userData.t12cPatched === true) return;
  mat.uniforms.uPlayerPos = playerUniform;
  mat.uniforms.uBossPos = bossUniform;
  let vs = mat.vertexShader;
  let fs = mat.fragmentShader;

  if (vs.includes('p.xz += root;')) {
    vs = vs
      .replace('varying float vShade, vSeed, vPetal, vGrowth;', 'uniform vec3 uPlayerPos, uBossPos;\nvarying float vShade, vSeed, vPetal, vGrowth, vNearFade;')
      .replace('float height = .48 + seed.z * .45;', 'float height = (.48 + seed.z * .45) * 0.62;')
      .replace(
        'p *= uSize * vGrowth;\n      p.xz += root;',
        `vec3 patchRootW = (modelMatrix * vec4(root.x, 0.0, root.y, 1.0)).xyz;
        float camDist = distance(patchRootW, cameraPosition);
        float nearScale = smoothstep(0.95, 2.50, camDist);
        vNearFade = smoothstep(1.15, 2.50, camDist);
        p *= uSize * vGrowth * mix(0.05, 1.0, nearScale);
        float bendH = clamp(p.y / max(0.25, uSize), 0.0, 1.0);
        bendH *= bendH;
        vec2 pDiff = patchRootW.xz - uPlayerPos.xz;
        float pDist = length(pDiff);
        if (pDist < 1.45 && abs(patchRootW.y - uPlayerPos.y) < 1.85) {
          float pStr = (1.0 - smoothstep(0.18, 1.45, pDist)) * 0.32;
          vec2 pDir = pDist > 0.001 ? pDiff / pDist : vec2(1.0, 0.0);
          p.xz += pDir * pStr * bendH;
          p.y *= 1.0 - pStr * 0.45 * bendH;
        }
        vec2 bDiff = patchRootW.xz - uBossPos.xz;
        float bDist = length(bDiff);
        if (bDist < 3.10 && abs(patchRootW.y - uBossPos.y) < 4.2) {
          float bStr = (1.0 - smoothstep(0.55, 3.10, bDist)) * 0.38;
          vec2 bDir = bDist > 0.001 ? bDiff / bDist : vec2(1.0, 0.0);
          p.xz += bDir * bStr * bendH;
          p.y *= 1.0 - bStr * 0.50 * bendH;
        }
        p.xz += root;`,
      );
  }

  if (fs.includes('if (vGrowth < .002) discard;')) {
    fs = fs
      .replace('varying float vShade, vSeed, vPetal, vGrowth;', 'varying float vShade, vSeed, vPetal, vGrowth, vNearFade;')
      .replace(
        'if (vGrowth < .002) discard;',
        `if (vGrowth < .002) discard;
        if (vNearFade < 0.995) {
          float dither = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
          if (dither > vNearFade) discard;
        }`,
      )
      .replace('color = mix(uColor * .37, uColor * .77, step(.36, light));', 'color = mix(uColor * .48, uColor * .92, step(.34, light));')
      .replace('color = mix(color, uColor * 1.13, step(.57, light));', 'color = mix(color, uColor * 1.18, step(.55, light));')
      .replace('color = mix(color, mix(uColor, vec3(.70,.70,.22), .55), step(.76, light));', 'color = mix(color, mix(uColor, vec3(.84,.86,.28), .60), step(.74, light));');
  }

  mat.vertexShader = vs;
  mat.fragmentShader = fs;
  mat.userData.t12cPatched = true;
  mat.needsUpdate = true;
}

/**
 * 量度草叢覆蓋範圍內「非石板路」地面的高低差並回傳草根高度：
 * 石板走道是墊高脊道（最多 +1.15 m），路上的草葉會被脊道地形遮住，所以只用路外取樣點判斷平坦度。
 * 回傳 null 代表坡度太大（草葉會懸空），棄用此點。
 */
function measurePatchGround(x: number, z: number, radius: number, maxRange: number): number | null {
  let minH = Infinity;
  let maxH = -Infinity;
  let offPath = 0;
  const rings = [0, radius * 0.5, radius * 0.92];
  for (const rr of rings) {
    const n = rr === 0 ? 1 : 8;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + rr * 0.37;
      const sx = x + Math.cos(a) * rr;
      const sz = z + Math.sin(a) * rr;
      if (curvedStonePathFactor(sx, sz) > 0.14) continue;
      const h = sampleIslandHeight(sx, sz);
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
      offPath++;
    }
  }
  if (offPath < 8 || maxH - minH > maxRange) return null;
  // 以最低點微埋入地面，杜絕斜坡側草根懸空飄浮
  return minH - 0.02;
}

/** 候選點基本規則：在主島可走範圍內、避開中心、避開建築內部與石板路中心 */
function isInsideGrassArea(x: number, z: number, rimMargin: number): boolean {
  const r = Math.hypot(x, z);
  if (r < CENTER_CLEAR_RADIUS) return false;
  if (r > islandEdgeRadius(Math.atan2(z, x)) - rimMargin) return false;
  if (curvedStonePathFactor(x, z) > 0.24) return false;
  for (const fp of DESTRUCTIBLE_FOOTPRINTS) {
    if (Math.hypot(x - fp.x, z - fp.z) < fp.radius * 0.8) return false;
  }
  return true;
}

/** 檢查 (x, z) 兩側約 2.6 m 內是否接觸石板路（路緣草） */
function touchesPath(x: number, z: number): boolean {
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    if (curvedStonePathFactor(x + Math.cos(a) * 2.6, z + Math.sin(a) * 2.6) > 0.35) return true;
  }
  return false;
}

/**
 * 以固定種子生成草叢分佈：沿石板路緣、建築牆腳與浮島外緣三類地帶取樣，
 * 每點須通過平坦度與間距檢查；三類交錯排序，令低畫質只取前幾片時仍三類都有。
 */
export function buildSeededPatchLayout(seed: number): GrassPatchSpec[] {
  const rand = createSeededRng(seed);
  const placed: GrassPatchSpec[] = [];
  const byZone: Record<GrassZone, GrassPatchSpec[]> = { tileEdge: [], buildingBase: [], islandRim: [] };

  const tryPlace = (x: number, z: number, zone: GrassZone, rimMargin: number): boolean => {
    if (!isInsideGrassArea(x, z, rimMargin)) return false;
    for (const p of placed) {
      if (Math.hypot(p.x - x, p.z - z) < MIN_PATCH_GAP) return false;
    }
    const scaleXZ = 0.68 + rand() * 0.16;
    const y = measurePatchGround(x, z, PRESET_ROOT_RADIUS * scaleXZ, zone === 'islandRim' ? 0.24 : 0.20);
    if (y === null) return false;
    const spec: GrassPatchSpec = {
      x, y, z, scaleXZ,
      scaleY: 0.44 + rand() * 0.10,
      color: PATCH_COLORS[Math.floor(rand() * PATCH_COLORS.length)] ?? '#9ab548',
      zone,
    };
    placed.push(spec);
    byZone[zone].push(spec);
    return true;
  };

  // 1) 建築牆腳：僅置於面向競技場內側的牆腳（避開建築背面鏡頭不可見區域）
  const footprints = [...DESTRUCTIBLE_FOOTPRINTS];
  for (let tries = 0; tries < 260 && byZone.buildingBase.length < ZONE_TARGETS.buildingBase; tries++) {
    const fp = footprints[tries % footprints.length]!;
    const inward = Math.atan2(-fp.z, -fp.x);
    const a = inward + (rand() - 0.5) * Math.PI * 1.05;
    const d = fp.radius * (0.9 + rand() * 0.25) + 0.8;
    tryPlace(fp.x + Math.cos(a) * d, fp.z + Math.sin(a) * d, 'buildingBase', 2.4);
  }

  // 2) 石板路緣：路外 0.5–2.6 m 內貼著石板邊的草坡
  for (let tries = 0; tries < 900 && byZone.tileEdge.length < ZONE_TARGETS.tileEdge; tries++) {
    const a = rand() * Math.PI * 2;
    const r = 8 + rand() * 20;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (!touchesPath(x, z)) continue;
    tryPlace(x, z, 'tileEdge', 2.4);
  }

  // 3) 浮島外緣：懸崖邊內縮 3–7 m 的草坡
  for (let tries = 0; tries < 1200 && byZone.islandRim.length < ZONE_TARGETS.islandRim; tries++) {
    // 四個象限輪流取樣，令島緣草分佈在四周而唔會集中一邊
    const a = ((tries % 4) + rand()) * Math.PI * 0.5;
    const inset = 3.0 + rand() * 4.0;
    const r = islandEdgeRadius(a) - inset;
    tryPlace(Math.cos(a) * r, Math.sin(a) * r, 'islandRim', 2.2);
  }

  // 三類交錯：路緣 → 牆腳 → 島緣 → 路緣 …
  const out: GrassPatchSpec[] = [];
  const order: readonly GrassZone[] = ['tileEdge', 'buildingBase', 'islandRim'];
  for (let i = 0; out.length < placed.length; i++) {
    for (const zone of order) {
      const s = byZone[zone][i];
      if (s) out.push(s);
    }
  }
  return out;
}

/**
 * 00GameDevs painterly-grass 手繪草地叢管理器：
 * 直接使用 src/vfx/lib/presets/painterly-grass.js（每片約 480 草叢＋32 白花，2 draw calls），
 * 以固定種子沿石板路緣、建築牆腳與島緣擺放，按畫質決定啟用片數同密度。
 */
export class PainterlyGrassField {
  readonly group = new Group();
  private readonly patches: GrassPatchRuntime[] = [];
  private quality: QualityLevel = 'medium';
  private readonly tmpCamPos = new Vector3();
  private readonly tmpCamFwd = new Vector3();
  private readonly lastCamPos = new Vector3(9999, 9999, 9999);
  private readonly lastCamFwd = new Vector3();
  private readonly playerPosUniform = { value: new Vector3(999, -999, 999) };
  private readonly bossPosUniform = { value: new Vector3(999, -999, 999) };

  constructor(seed = 607319, initialQuality: QualityLevel = 'medium') {
    this.group.name = 'painterlyGrassField';
    const layout = buildSeededPatchLayout(seed);
    const rng = createSeededRng(seed ^ 0x51a9);
    const baseDensity = DENSITY_BY_QUALITY[initialQuality];

    for (let i = 0; i < layout.length; i++) {
      const spec = layout[i]!;
      const size = 0.72 + rng() * 0.10;
      const inst = createPainterlyGrass({
        color: spec.color,
        size,
        speed: 0.85 + rng() * 0.20,
        detail: 1.0,
        density: baseDensity,
        seed: seed + i * 1973,
      });
      inst.group.position.set(spec.x, spec.y, spec.z);
      inst.group.rotation.y = rng() * Math.PI * 2;
      inst.group.scale.set(spec.scaleXZ, spec.scaleY, spec.scaleXZ);
      // 補上正確局部包圍球、強制視錐剔除，並套用 2.5 m 近鏡淡出與陽光提亮著色修補
      const patchBound = new Sphere(new Vector3(0, 0.35, 0), PRESET_ROOT_RADIUS + 0.95);
      inst.group.traverse((o) => {
        if (o instanceof Mesh) {
          o.geometry.boundingSphere = patchBound.clone();
          o.frustumCulled = true;
          o.castShadow = false;
          if (o.material instanceof ShaderMaterial) {
            patchPainterlyGrassMaterial(o.material, this.playerPosUniform, this.bossPosUniform);
          }
        }
      });
      // 跳過 0.6 秒萌芽過渡，開局第一幀草地同白花已完全展開
      inst.update(0.85 + rng() * 0.4);
      this.group.add(inst.group);
      this.patches.push({ inst, spec, size, active: true, destroyed: false, flattenMul: 1, lastDensity: baseDensity });
    }
    this.applyQuality(initialQuality);
  }

  /** 已擺放片數（報告／除錯用） */
  get patchCount(): number {
    return this.patches.length;
  }

  /** 回傳目前活躍的 painterly-grass 草葉與白花估算實例數（每片滿密度約 480 草＋32 花） */
  getInstanceStats(): { activePatches: number; grassInstances: number; flowerInstances: number } {
    let activePatches = 0;
    let grassInstances = 0;
    let flowerInstances = 0;
    for (const p of this.patches) {
      if (!p.active || p.destroyed) continue;
      activePatches++;
      grassInstances += Math.round(480 * p.lastDensity);
      flowerInstances += Math.round(32 * p.lastDensity);
    }
    return { activePatches, grassInstances, flowerInstances };
  }

  /** 計算所有手繪草叢實際最大世界高度（草葉與白花，單位：公尺） */
  getMaxHeights(): { grassMaxM: number; flowerMaxM: number } {
    let grassMaxM = 0;
    let flowerMaxM = 0;
    for (const p of this.patches) {
      const gH = PRESET_GRASS_MAX_H * p.size * p.spec.scaleY;
      const fH = PRESET_FLOWER_MAX_H * p.size * p.spec.scaleY;
      if (gH > grassMaxM) grassMaxM = gH;
      if (fH > flowerMaxM) flowerMaxM = fH;
    }
    return { grassMaxM, flowerMaxM };
  }

  /** 估算 painterly-grass 幾何屬性緩衝記憶體（bytes） */
  estimateHeapBytes(): number {
    // 每片約 512 實例 × 4 floats (seed) + 基礎幾何約 16 KB
    return this.patches.length * 24_576;
  }

  /** 依畫質控制啟用片數與單片密度（low 大幅減量） */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    const maxPatches = PATCHES_BY_QUALITY[level];
    const density = DENSITY_BY_QUALITY[level];
    for (let i = 0; i < this.patches.length; i++) {
      const p = this.patches[i]!;
      const show = i < maxPatches;
      p.active = show;
      p.inst.group.visible = show && !p.destroyed;
      if (show && !p.destroyed && Math.abs(p.lastDensity - density) > 0.01) {
        p.inst.setOptions({ density });
        p.lastDensity = density;
      }
    }
    this.lastCamPos.set(9999, 9999, 9999);
  }

  /** 地形變形反應：彈坑內草叢清除隱藏，坑緣外圍草叢壓平並貼合隆起新高度 */
  applyDeformation(ev: TerrainDeformEvent): void {
    const halfLen = ev.length * 0.5;
    for (const p of this.patches) {
      if (p.destroyed) continue;
      const dx = p.spec.x - ev.center.x;
      const dz = p.spec.z - ev.center.z;
      let d: number;
      if (halfLen > 0.01) {
        const along = Math.max(-halfLen, Math.min(halfLen, dx * ev.dirX + dz * ev.dirZ));
        d = Math.hypot(dx - ev.dirX * along, dz - ev.dirZ * along);
      } else {
        d = Math.hypot(dx, dz);
      }
      const patchR = PRESET_ROOT_RADIUS * p.spec.scaleXZ;
      if (d < ev.radius * 0.92 + (ev.depth >= 1.2 ? patchR * 0.35 : 0)) {
        p.destroyed = true;
        p.inst.group.visible = false;
      } else if (d < ev.radius + patchR) {
        // 坑緣草叢壓矮並同步更新貼地高度，避免懸空或穿地
        p.flattenMul = Math.min(p.flattenMul, 0.38);
        const newY = sampleIslandHeight(p.spec.x, p.spec.z) - 0.06;
        p.inst.group.position.y = newY;
        p.inst.group.scale.y = p.spec.scaleY * p.flattenMul;
      }
    }
  }

  /** 對局重開時還原所有被炸毀或壓平的手繪草叢 */
  reset(): void {
    for (const p of this.patches) {
      p.destroyed = false;
      p.flattenMul = 1;
      p.inst.group.position.set(p.spec.x, p.spec.y, p.spec.z);
      p.inst.group.scale.set(p.spec.scaleXZ, p.spec.scaleY, p.spec.scaleXZ);
      p.inst.group.visible = p.active;
    }
    this.lastCamPos.set(9999, 9999, 9999);
  }

  setCharacterPositions(playerPos?: Vector3, bossPos?: Vector3): void {
    if (playerPos) this.playerPosUniform.value.copy(playerPos);
    else this.playerPosUniform.value.set(999, -999, 999);
    if (bossPos) this.bossPosUniform.value.copy(bossPos);
    else this.bossPosUniform.value.set(999, -999, 999);
  }

  /** 依鏡頭視向與距離動態衰減草地密度並剔除鏡頭後方／極遠草叢（近鏡 18 m 內 100% 保留細節） */
  update(dt: number, camera?: Camera): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (camera) {
      this.tmpCamPos.setFromMatrixPosition(camera.matrixWorld);
      camera.getWorldDirection(this.tmpCamFwd);
      const moved = this.tmpCamPos.distanceToSquared(this.lastCamPos) > 0.64
        || this.tmpCamFwd.dot(this.lastCamFwd) < 0.994;
      if (moved) {
        this.lastCamPos.copy(this.tmpCamPos);
        this.lastCamFwd.copy(this.tmpCamFwd);
        const baseD = DENSITY_BY_QUALITY[this.quality];
        const cullDist = this.quality === 'low' ? 28 : this.quality === 'medium' ? 40 : 54;
        for (const p of this.patches) {
          if (!p.active || p.destroyed) {
            p.inst.group.visible = false;
            continue;
          }
          const dx = p.spec.x - this.tmpCamPos.x;
          const dz = p.spec.z - this.tmpCamPos.z;
          const dist = Math.hypot(dx, dz);
          const behind = dist > 6.5 && (dx * this.tmpCamFwd.x + dz * this.tmpCamFwd.z) / dist < -0.28;
          if (behind || dist > cullDist) {
            p.inst.group.visible = false;
            continue;
          }
          p.inst.group.visible = true;
          const distMul = dist <= 18 ? 1.0 : dist <= 29 ? 0.55 : 0.28;
          const targetD = Math.max(0.15, Math.round(baseD * distMul * 20) / 20);
          if (Math.abs(p.lastDensity - targetD) >= 0.05) {
            p.inst.setOptions({ density: targetD });
            p.lastDensity = targetD;
          }
        }
      }
    }
    for (const p of this.patches) {
      if (p.active && !p.destroyed && p.inst.group.visible) p.inst.update(safeDt);
    }
  }

  dispose(): void {
    for (const p of this.patches) p.inst.dispose();
  }
}
