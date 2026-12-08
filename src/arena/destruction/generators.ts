import { Color } from 'three';
import type {
  ArchPartSpec, BannerSpec, BrickMaterialKind, BrickSpec, BuildingData, StaticBoxSpec, TowerWaterfallSpec,
} from './types';

/** 固定種子 RNG，確保每次生成建築外觀一致 */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 建築部位角色（決定石色、青苔機率與污漬層次） */
export type MasonryRole = 'wall' | 'plinth' | 'quoin' | 'trim' | 'buttress';

const tmpColor = new Color();
/** 主光源水平來向（對應 tuning.light.keyLightDir azimuth 306°：左後上方照入） */
const KEY_LIGHT_X = -0.809;
const KEY_LIGHT_Z = 0.588;

/** 舊介面相容：挑選磚塊材質與色調 */
export function pickBrickLook(
  rand: () => number,
  isTrim: boolean,
  mossBias: number,
): { material: BrickMaterialKind; color: number } {
  if (rand() < mossBias) {
    tmpColor.set('#5a9036').offsetHSL((rand() - 0.5) * 0.025, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.11);
    return { material: 'moss', color: tmpColor.getHex() };
  }
  if (isTrim) {
    tmpColor.set('#c4b29c').offsetHSL((rand() - 0.5) * 0.015, (rand() - 0.5) * 0.03, (rand() - 0.5) * 0.12);
    return { material: 'trim', color: tmpColor.getHex() };
  }
  const baseHex = rand() < 0.5 ? '#c9b7a2' : '#d4c1ab';
  tmpColor.set(baseHex).offsetHSL((rand() - 0.5) * 0.018, (rand() - 0.5) * 0.035, (rand() - 0.5) * 0.14);
  return { material: 'stone', color: tmpColor.getHex() };
}

/**
 * 依據部位角色、層高與朝向主光的背光程度挑選石材外觀：
 * - 青苔與潮濕污漬明顯集中於牆腳（底 3 層）及背光面
 * - 轉角石（quoin）顏色較淺暖，基石（plinth）較沉厚，壓頂（trim）帶淺灰冷調
 */
export function pickMasonryLook(
  rand: () => number,
  role: MasonryRole,
  layer: number,
  totalLayers: number,
  worldNormalX: number,
  worldNormalZ: number,
): { material: BrickMaterialKind; color: number } {
  const nLen = Math.hypot(worldNormalX, worldNormalZ) || 1;
  const sunDot = (worldNormalX / nLen) * KEY_LIGHT_X + (worldNormalZ / nLen) * KEY_LIGHT_Z;
  // 背光係數：0 = 正對夕陽主光，1 = 完全背光陰影面
  const shade = Math.max(0, Math.min(1, (0.45 - sunDot) * 0.72));
  const nearBase = layer <= 2 ? (3 - layer) / 3 : 0;
  const nearTop = layer >= totalLayers - 2 ? 0.45 : 0;

  // 青苔集中於牆腳、背光面與少許頂簷潮濕處；轉角石維持乾淨少苔
  const mossChance = role === 'quoin'
    ? nearBase * 0.16 + shade * 0.08
    : nearBase * (0.28 + shade * 0.34) + shade * 0.22 + nearTop * (0.12 + shade * 0.18);

  if (rand() < mossChance) {
    const mossHex = shade > 0.55 ? '#4c7e31' : '#5e923a';
    tmpColor.set(mossHex).offsetHSL((rand() - 0.5) * 0.024, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.09);
    return { material: 'moss', color: tmpColor.getHex() };
  }

  // 牆腳與背光面的潮濕污漬降明度係數＋00GameDevs 風格逐塊石材 tone 變化（0.86..1.12）
  const grimeDarken = -(nearBase * 0.08 + shade * 0.06);
  const stoneToneJitter = (rand() - 0.5) * 0.15;
  if (role === 'quoin') {
    tmpColor.set('#e2d4bf').offsetHSL((rand() - 0.5) * 0.016, (rand() - 0.5) * 0.035, stoneToneJitter * 0.65 + grimeDarken * 0.45);
    return { material: 'trim', color: tmpColor.getHex() };
  }
  if (role === 'plinth' || role === 'buttress') {
    tmpColor.set('#a89889').offsetHSL((rand() - 0.5) * 0.020, (rand() - 0.5) * 0.04, stoneToneJitter * 0.8 + grimeDarken);
    return { material: 'trim', color: tmpColor.getHex() };
  }
  if (role === 'trim') {
    tmpColor.set('#c6b5a0').offsetHSL((rand() - 0.5) * 0.018, (rand() - 0.5) * 0.035, stoneToneJitter * 0.85 + grimeDarken * 0.55);
    return { material: 'trim', color: tmpColor.getHex() };
  }
  const palette = ['#c7b49e', '#d6c3ac', '#bfb0a1', '#cfbca4'];
  const baseHex = palette[Math.floor(rand() * palette.length)] ?? '#c9b7a2';
  tmpColor.set(baseHex).offsetHSL((rand() - 0.5) * 0.022, (rand() - 0.5) * 0.045, stoneToneJitter + grimeDarken);
  return { material: 'stone', color: tmpColor.getHex() };
}

/** 局部座標轉世界座標（繞 Y 軸旋轉 yaw） */
export function toWorld(
  cx: number, cy: number, cz: number, yaw: number, lx: number, ly: number, lz: number,
): [number, number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c];
}

/** 將局部水平法線依建築 yaw 轉成世界水平法線（計算背光青苔用） */
export function normalToWorldXZ(yaw: number, lnx: number, lnz: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [lnx * c + lnz * s, -lnx * s + lnz * c];
}

/** 生成每層高度略有變化的砌石層高序列（底層基石較厚、中層錯落厚薄變化） */
export function buildCourseHeights(
  targetHeight: number,
  avgH: number,
  rand: () => number,
): { heights: number[]; yCenters: number[]; totalH: number } {
  const heights: number[] = [];
  const yCenters: number[] = [];
  let y = 0;
  let idx = 0;
  while (y < targetHeight - avgH * 0.45) {
    let h = avgH;
    if (idx === 0) h = avgH * 1.24; // 底層厚重基石
    else if (idx === 1) h = avgH * 1.10;
    else h = avgH * (0.82 + rand() * 0.34); // 每層高度變化 ±17%
    heights.push(h);
    yCenters.push(y + h * 0.5);
    y += h;
    idx++;
  }
  return { heights, yCenters, totalH: y };
}

/**
 * 圓塔生成器：
 * - 牆腳厚大基石與 4 向斜坡扶壁、每層高度與石寬錯落變化之錯縫砌法
 * - 真正凹入牆身的半圓拱窗（窗框石＋窗台＋部分暖光窗）
 * - 屋簷突出壓頂與下方托架石、深石板藍圓錐尖頂＋鍛鐵尖刺（皆可破壞倒塌）
 */
export function generateRoundTower(
  id: number,
  name: string,
  cx: number,
  baseY: number,
  cz: number,
  yaw: number,
  radius = 3.0,
  height = 13.5,
  withWaterfall = true,
): BuildingData {
  const rand = createSeededRng(1000 + id * 97);
  const bricks: BrickSpec[] = [];
  const colliders: StaticBoxSpec[] = [];
  const banners: BannerSpec[] = [];
  const waterfalls: TowerWaterfallSpec[] = [];
  const parts: ArchPartSpec[] = [];

  const avgH = 0.76;
  const brickD = 0.72;
  const { heights, yCenters, totalH } = buildCourseHeights(height, avgH, rand);
  const layers = heights.length;

  // 預定義 2 層 4 方向半圓拱窗的方位角與對應層範圍
  const winBands: readonly { minL: number; maxL: number; offset: number }[] = [
    { minL: 5, maxL: 7, offset: 0 },
    { minL: Math.max(9, layers - 6), maxL: Math.max(11, layers - 4), offset: Math.PI * 0.25 },
  ];
  const isInWindowCutout = (ly: number, ang: number): boolean => {
    for (const wb of winBands) {
      if (ly < wb.minL || ly > wb.maxL) continue;
      for (let k = 0; k < 4; k++) {
        const wa = wb.offset + k * Math.PI * 0.5;
        let diff = Math.abs(((ang - wa + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diff < 0.26) return true;
      }
    }
    return false;
  };

  for (let ly = 0; ly < layers; ly++) {
    const ch = heights[ly]!;
    const yPos = yCenters[ly]!;
    const isPlinth = ly <= 1;
    const isTop = ly === layers - 1;
    const isCornice = ly === layers - 2;
    const isCorbel = ly === layers - 3;
    const r = isPlinth ? radius + 0.22 - ly * 0.08 : isCornice || isTop ? radius + 0.28 : radius;

    // 依圓周長以隨機石塊長度（0.68–1.25 m）緊密錯縫排砌
    const circ = Math.PI * 2 * r;
    const angOffset = (ly & 1) * 0.21 + (rand() - 0.5) * 0.06;
    let arc = 0;
    let bi = 0;
    while (arc < circ - 0.35) {
      const targetW = isPlinth ? 1.05 + rand() * 0.28 : 0.68 + rand() * 0.44;
      const remain = circ - arc;
      const w = remain < 1.35 ? remain : Math.min(targetW, remain - 0.55);
      const ang = ((arc + w * 0.5) / circ) * Math.PI * 2 + angOffset;
      arc += w;
      bi++;

      if (isTop && (bi & 1) === 1) continue; // 塔頂簷口齒狀垛口
      if (isInWindowCutout(ly, ang)) continue;

      const lnx = Math.cos(ang);
      const lnz = Math.sin(ang);
      const [wnx, wnz] = normalToWorldXZ(yaw, lnx, lnz);
      const role = isPlinth ? 'plinth' : isTop || isCornice ? 'trim' : 'wall';
      const look = pickMasonryLook(rand, role, ly, layers, wnx, wnz);
      const jitterR = (rand() - 0.5) * 0.04;
      const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lnx * (r + jitterR), yPos, lnz * (r + jitterR));
      bricks.push({
        buildingId: id,
        x: wx, y: wy, z: wz,
        yaw: yaw - ang + Math.PI * 0.5 + (rand() - 0.5) * 0.03,
        sx: w * 0.99,
        sy: ch * (0.96 + rand() * 0.05),
        sz: (isPlinth ? brickD * 1.24 : isCornice ? brickD * 1.18 : brickD) * (0.94 + rand() * 0.10),
        material: look.material,
        color: look.color,
        layer: ly,
      });

      // 屋簷壓頂正下方每隔一塊加設凸出托架石（corbel）
      if (isCorbel && (bi & 1) === 0) {
        const cr = radius + 0.34;
        const [cx2, cy2, cz2] = toWorld(cx, baseY, cz, yaw, lnx * cr, yPos + ch * 0.14, lnz * cr);
        const cLook = pickMasonryLook(rand, 'trim', ly, layers, wnx, wnz);
        bricks.push({
          buildingId: id, x: cx2, y: cy2, z: cz2, yaw: yaw - ang + Math.PI * 0.5,
          sx: 0.36, sy: ch * 0.72, sz: 0.54, material: cLook.material, color: cLook.color, layer: ly,
        });
      }
    }
  }

  // 牆腳 4 向斜坡扶壁（由底層向上收窄至第 5 層）
  const butMaxL = Math.min(5, layers - 4);
  for (let k = 0; k < 4; k++) {
    const ang = k * Math.PI * 0.5 + Math.PI * 0.25;
    const lnx = Math.cos(ang), lnz = Math.sin(ang);
    const [wnx, wnz] = normalToWorldXZ(yaw, lnx, lnz);
    for (let ly = 0; ly <= butMaxL; ly++) {
      const t = ly / Math.max(1, butMaxL);
      const protrude = 0.78 * (1 - t * 0.68);
      const brR = radius + 0.22 + protrude * 0.5;
      const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lnx * brR, yCenters[ly]!, lnz * brR);
      const look = pickMasonryLook(rand, 'buttress', ly, layers, wnx, wnz);
      bricks.push({
        buildingId: id, x: wx, y: wy, z: wz, yaw: yaw - ang + Math.PI * 0.5,
        sx: 0.96 - t * 0.28, sy: heights[ly]! * 0.99, sz: 0.62 + protrude,
        material: look.material, color: look.color, layer: ly,
      });
    }
  }

  // 半圓拱窗（窗框石＋窗台＋凹入暗窗／暖色發光窗）
  for (const wb of winBands) {
    const winBot = yCenters[wb.minL]! - heights[wb.minL]! * 0.5;
    const winTop = yCenters[wb.maxL]! + heights[wb.maxL]! * 0.5;
    const winH = winTop - winBot;
    const winCy = (winBot + winTop) * 0.5;
    for (let k = 0; k < 4; k++) {
      const ang = wb.offset + k * Math.PI * 0.5;
      const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, Math.cos(ang) * (radius + 0.04), winCy, Math.sin(ang) * (radius + 0.04));
      const wYaw = yaw - ang + Math.PI * 0.5;
      parts.push({
        buildingId: id, kind: 'archFrame', x: wx, y: wy, z: wz, yaw: wYaw,
        sx: 1.25, sy: winH, sz: 0.76, color: 0xd9cbb6, supportLayer: wb.minL,
      });
      const isGlow = rand() < 0.45;
      parts.push({
        buildingId: id, kind: isGlow ? 'windowGlow' : 'windowDark', x: wx, y: wy, z: wz, yaw: wYaw,
        sx: 1.25, sy: winH, sz: 0.76, color: isGlow ? 0xffc66e : 0x222436, supportLayer: wb.minL,
      });
    }
  }

  // 深石板藍圓錐尖頂與頂部鍛鐵尖刺（整件依附於屋簷層，塔頂失支撐即成件傾翻掉落再碎）
  const roofH = Math.max(4.4, radius * 1.95);
  const roofDiam = (radius + 0.68) * 2;
  const roofCy = baseY + totalH - heights[layers - 1]! * 0.35 + roofH * 0.5;
  parts.push({
    buildingId: id, kind: 'roofCone', x: cx, y: roofCy, z: cz, yaw,
    sx: roofDiam, sy: roofH, sz: roofDiam, color: 0xdce4f4, supportLayer: layers - 2, isRoof: true,
  });
  parts.push({
    buildingId: id, kind: 'roofFinial', x: cx, y: roofCy + roofH * 0.5 + 0.65, z: cz, yaw,
    sx: 0.55, sy: 1.55, sz: 0.55, color: 0x3b4250, supportLayer: layers - 2, isRoof: true,
  });

  // 屋簷四向石雕排水槽（drain spouts）＋懸垂常春藤（ivy strands）
  const corniceY = yCenters[layers - 2]!;
  for (let k = 0; k < 4; k++) {
    const ang = k * Math.PI * 0.5 + (withWaterfall ? 0 : Math.PI * 0.25);
    const [sx, sy, sz] = toWorld(cx, baseY, cz, yaw, Math.cos(ang) * (radius + 0.55), corniceY, Math.sin(ang) * (radius + 0.55));
    parts.push({
      buildingId: id, kind: 'stoneDetail', x: sx, y: sy, z: sz, yaw: yaw - ang + Math.PI * 0.5,
      sx: 0.78, sy: 0.68, sz: 0.95, color: 0xcabaa5, supportLayer: layers - 2,
    });
  }
  for (let k = 0; k < 5; k++) {
    const ang = k * 1.26 + 0.35 + rand() * 0.28;
    const ivyH = 2.0 + rand() * 1.9;
    const ivyY = totalH * (0.28 + rand() * 0.44);
    const [ix, iy, iz] = toWorld(cx, baseY, cz, yaw, Math.cos(ang) * (radius + 0.42), ivyY, Math.sin(ang) * (radius + 0.42));
    parts.push({
      buildingId: id, kind: 'ivyStrand', x: ix, y: iy, z: iz, yaw: yaw - ang + Math.PI * 0.5,
      sx: 0.95 + rand() * 0.35, sy: ivyH, sz: 0.75, color: 0x9ec072, supportLayer: Math.max(1, Math.floor((ivyY / totalH) * layers)),
    });
  }

  // 精準圓柱靜態碰撞體（每 3 層一段，緊貼圓塔基石與主牆半徑，避免雙盒旋轉產生星形空氣牆）
  for (let ly = 0; ly < layers; ly += 3) {
    const endL = Math.min(layers - 1, ly + 2);
    const bot = yCenters[ly]! - heights[ly]! * 0.5;
    const top = yCenters[endL]! + heights[endL]! * 0.5;
    const baseExpand = ly <= 2 ? 0.60 : 0.36;
    const cylR = radius + baseExpand;
    const cyMid = baseY + (bot + top) * 0.5;
    const hy = (top - bot) * 0.5 + 0.02;
    colliders.push({
      buildingId: id, x: cx, y: cyMid, z: cz,
      hx: cylR, hy, hz: cylR, yaw, minLayer: ly, maxLayer: endL, shape: 'cylinder',
    });
  }
  // 4 向斜坡扶壁低層獨立碰撞盒（僅包覆扶壁本體，不向主牆面外凸）
  const butColMaxL = Math.min(3, butMaxL);
  const butColTop = yCenters[butColMaxL]! + heights[butColMaxL]! * 0.5;
  for (let k = 0; k < 4; k++) {
    const ang = k * Math.PI * 0.5 + Math.PI * 0.25;
    const brR = radius + 0.68;
    const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, Math.cos(ang) * brR, butColTop * 0.5, Math.sin(ang) * brR);
    colliders.push({
      buildingId: id, x: bx, y: by, z: bz,
      hx: 0.46, hy: butColTop * 0.5 + 0.02, hz: 0.56,
      yaw: yaw - ang + Math.PI * 0.5, minLayer: 0, maxLayer: butColMaxL,
    });
  }

  // 紅旗與配套壁掛鍛鐵旗桿托架
  const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, 0, totalH * 0.65, radius + 0.64);
  banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 1.15, height: 3.1 });
  const [px, py, pz] = toWorld(cx, baseY, cz, yaw, 0, totalH * 0.65 - 0.10, radius + 0.50);
  parts.push({
    buildingId: id, kind: 'ironBracket', x: px, y: py, z: pz, yaw,
    sx: 1.24, sy: 0.86, sz: 0.92, color: 0x3b4250, supportLayer: Math.floor(layers * 0.62),
  });
  if (withWaterfall) {
    const [fx, fy, fz] = toWorld(cx, baseY, cz, yaw, radius + 0.42, totalH * 0.60, 0);
    waterfalls.push({ buildingId: id, x: fx, y: fy, z: fz, yaw: yaw + Math.PI * 0.5, width: 1.05, height: totalH * 0.64 });
  }
  return { id, name, bricks, colliders, banners, waterfalls, parts };
}
