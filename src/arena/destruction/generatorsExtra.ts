import { createSeededRng, pickBrickLook, toWorld } from './generators';
import type { BannerSpec, BrickSpec, BuildingData, StaticBoxSpec, TowerWaterfallSpec } from './types';

/**
 * 城牆（含拱門與頂部城牆走道、雉堞、紅旗，約 260–340 塊磚）。
 * 局部座標：沿 X 軸延伸長度 length，厚度為 Z 軸。
 */
export function generateWallWithArch(
  id: number,
  name: string,
  cx: number,
  baseY: number,
  cz: number,
  yaw: number,
  length = 13.5,
  height = 6.2,
  thickness = 2.0,
): BuildingData {
  const rand = createSeededRng(2000 + id * 83);
  const bricks: BrickSpec[] = [];
  const colliders: StaticBoxSpec[] = [];
  const banners: BannerSpec[] = [];

  const brickW = 0.88;
  const brickH = 0.72;
  const brickD = 0.72;
  const cols = Math.round(length / brickW);
  const layers = Math.round(height / brickH);
  const archHalfW = 1.9;
  const archH = 3.6;

  const pushWallBrick = (
    lx: number, ly: number, lz: number, layer: number, isTrim: boolean, scaleX = 1, scaleY = 1, scaleZ = 1,
  ): void => {
    const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lx + (rand() - 0.5) * 0.06, ly, lz + (rand() - 0.5) * 0.06);
    const mossBias = layer < 3 ? 0.34 : layer >= layers - 2 ? 0.38 : 0.10;
    const look = pickBrickLook(rand, isTrim, mossBias);
    bricks.push({
      buildingId: id,
      x: wx, y: wy, z: wz, yaw: yaw + (rand() - 0.5) * 0.06,
      sx: brickW * scaleX * (0.88 + rand() * 0.22),
      sy: brickH * scaleY * (0.90 + rand() * 0.16),
      sz: brickD * scaleZ * (0.88 + rand() * 0.22),
      material: look.material,
      color: look.color,
      layer,
    });
  };

  for (let ly = 0; ly < layers; ly++) {
    const isTop = ly === layers - 1;
    const isWalk = ly === layers - 2;
    const yPos = (ly + 0.5) * brickH;
    const rowShift = (ly & 1) * (brickW * 0.45);

    for (let ci = 0; ci < cols; ci++) {
      const lx = (ci - (cols - 1) * 0.5) * brickW + rowShift * 0.5;
      if (Math.abs(lx) < archHalfW && yPos < archH) {
        const dy = Math.max(0, yPos - (archH - archHalfW));
        if (Math.hypot(lx, dy) < archHalfW) continue;
      }
      if (isTop) {
        // 前側雉堞垛口與後側石欄杆矮柱（帶少許風化殘缺）
        if ((ci & 1) === 0 && rand() > 0.14) {
          pushWallBrick(lx, yPos, thickness * 0.38, ly, true, 0.92, 1.15, 0.72);
          pushWallBrick(lx, yPos, -thickness * 0.38, ly, true, 0.92, 1.15, 0.72);
        } else if (rand() > 0.25) {
          // 垛口之間的矮石欄杆
          pushWallBrick(lx, yPos - brickH * 0.28, thickness * 0.38, ly, true, 0.85, 0.48, 0.42);
          pushWallBrick(lx, yPos - brickH * 0.28, -thickness * 0.38, ly, true, 0.85, 0.48, 0.42);
        }
      } else if (isWalk) {
        // 城牆頂部石板走道與凸出簷口邊石
        pushWallBrick(lx, yPos, -thickness * 0.38, ly, true, 1.0, 0.95, 0.95);
        if (rand() > 0.06) pushWallBrick(lx, yPos, 0, ly, false);
        pushWallBrick(lx, yPos, thickness * 0.38, ly, true, 1.0, 0.95, 0.95);
      } else {
        if (ly >= layers - 3 && rand() < 0.06) continue;
        pushWallBrick(lx, yPos, thickness * 0.32, ly, false);
        pushWallBrick(lx, yPos, -thickness * 0.32, ly, false);
      }
    }
  }

  // 簡化靜態碰撞體：拱門左段、右段、上方過樑（保留拱門可通行）
  const sideLen = (length - archHalfW * 2) * 0.5;
  const sideOffset = archHalfW + sideLen * 0.5;
  for (const sign of [-1, 1]) {
    const [sx, sy, sz] = toWorld(cx, baseY, cz, yaw, sign * sideOffset, height * 0.5, 0);
    colliders.push({
      buildingId: id, x: sx, y: sy, z: sz,
      hx: sideLen * 0.5, hy: height * 0.5, hz: thickness * 0.5,
      yaw, minLayer: 0, maxLayer: layers - 1,
    });
  }
  const topH = Math.max(1.2, height - archH);
  const [tx, ty, tz] = toWorld(cx, baseY, cz, yaw, 0, archH + topH * 0.5, 0);
  colliders.push({
    buildingId: id, x: tx, y: ty, z: tz,
    hx: archHalfW, hy: topH * 0.5, hz: thickness * 0.5,
    yaw, minLayer: Math.floor(archH / brickH), maxLayer: layers - 1,
  });

  // 拱門兩側各掛一面紅色旗幡
  for (const sign of [-1, 1]) {
    const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, sign * (archHalfW + 1.5), height * 0.72, thickness * 0.58);
    banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 1.05, height: 2.6 });
  }
  return { id, name, bricks, colliders, banners, waterfalls: [] };
}

/**
 * 石拱橋生成器：橋墩、拱券、橋面石板與矮護欄（約 220–280 塊磚）。
 * 局部座標：橋身沿 X 軸延伸 length，寬度沿 Z 軸。
 */
export function generateStoneBridge(
  id: number,
  name: string,
  cx: number,
  baseY: number,
  cz: number,
  yaw: number,
  length = 11.2,
  width = 3.8,
  deckY = 3.1,
): BuildingData {
  const rand = createSeededRng(3000 + id * 71);
  const bricks: BrickSpec[] = [];
  const colliders: StaticBoxSpec[] = [];
  const banners: BannerSpec[] = [];

  const brickW = 0.88;
  const brickH = 0.68;
  const brickD = 0.86;
  const cols = Math.round(length / brickW);
  const rows = Math.max(4, Math.round(width / brickD));
  // 加寬並提高清晰圓拱跨度，令拱橋底部拱形一目了然（對照目標圖）
  const archSpan = length * 0.41;
  const archRise = Math.max(2.4, deckY - 0.55);
  const deckLayer = Math.round(deckY / brickH);

  const addBrick = (
    lx: number, ly: number, lz: number, layer: number, isTrim: boolean, scaleY = 1, scaleZ = 1,
  ): void => {
    const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lx + (rand() - 0.5) * 0.05, ly, lz + (rand() - 0.5) * 0.05);
    const mossBias = layer < 2 ? 0.38 : layer >= deckLayer ? 0.25 : 0.12;
    const look = pickBrickLook(rand, isTrim, mossBias);
    bricks.push({
      buildingId: id, x: wx, y: wy, z: wz, yaw: yaw + (rand() - 0.5) * 0.05,
      sx: brickW * (0.88 + rand() * 0.20),
      sy: brickH * scaleY * (0.90 + rand() * 0.16),
      sz: brickD * scaleZ * (0.88 + rand() * 0.20),
      material: look.material, color: look.color, layer,
    });
  };

  // 橋墩與明顯弧形拱腹（底部拱圈空透，讓下方雲海穿過拱洞可見）
  for (let ly = 0; ly < deckLayer; ly++) {
    const yPos = (ly + 0.5) * brickH;
    for (let ci = 0; ci < cols; ci++) {
      const lx = (ci - (cols - 1) * 0.5) * brickW;
      const nx = lx / archSpan;
      const archCurve = Math.abs(nx) < 1 ? Math.sqrt(Math.max(0, 1 - nx * nx)) * archRise : 0;
      if (Math.abs(lx) < archSpan && yPos < archCurve) continue;
      // 拱圈內緣以深一階拱券石勾出明顯拱形輪廓
      const isArchRim = Math.abs(lx) < archSpan && yPos < archCurve + brickH * 1.15;
      for (const zSide of [-width * 0.4, width * 0.4]) {
        addBrick(lx, yPos, zSide, ly, isArchRim, 1.0, isArchRim ? 1.12 : 0.96);
      }
    }
  }

  // 橋面石板與兩側石欄杆＋每隔 3 格石欄墩
  for (let ci = 0; ci < cols; ci++) {
    const lx = (ci - (cols - 1) * 0.5) * brickW;
    for (let ri = 0; ri < rows; ri++) {
      const lz = (ri - (rows - 1) * 0.5) * brickD;
      addBrick(lx, (deckLayer + 0.5) * brickH, lz, deckLayer, ri === 0 || ri === rows - 1);
    }
    if (rand() > 0.10) {
      // 矮石欄杆
      addBrick(lx, (deckLayer + 1.25) * brickH, -width * 0.44, deckLayer + 1, true, 0.72, 0.45);
      addBrick(lx, (deckLayer + 1.25) * brickH, width * 0.44, deckLayer + 1, true, 0.72, 0.45);
      // 每隔 3 格立高石欄柱，呼應目標圖拱橋石墩與雉堞感
      if (ci % 3 === 0) {
        addBrick(lx, (deckLayer + 2.0) * brickH, -width * 0.44, deckLayer + 2, true, 0.95, 0.62);
        addBrick(lx, (deckLayer + 2.0) * brickH, width * 0.44, deckLayer + 2, true, 0.95, 0.62);
      }
    }
  }

  // 簡化碰撞：橋面一片 + 兩側橋墩
  const [dx, dy, dz] = toWorld(cx, baseY, cz, yaw, 0, (deckLayer + 0.5) * brickH, 0);
  colliders.push({
    buildingId: id, x: dx, y: dy, z: dz,
    hx: length * 0.5, hy: brickH * 0.65, hz: width * 0.5,
    yaw, minLayer: deckLayer, maxLayer: deckLayer + 1,
  });
  const pierLen = (length - archSpan * 2) * 0.5;
  for (const sign of [-1, 1]) {
    const [px, py, pz] = toWorld(cx, baseY, cz, yaw, sign * (archSpan + pierLen * 0.5), deckY * 0.5, 0);
    colliders.push({
      buildingId: id, x: px, y: py, z: pz,
      hx: pierLen * 0.5, hy: deckY * 0.5, hz: width * 0.5,
      yaw, minLayer: 0, maxLayer: deckLayer - 1,
    });
  }
  const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, 0, deckY + 0.1, width * 0.52);
  banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 0.95, height: 2.2 });
  return { id, name, bricks, colliders, banners, waterfalls: [] };
}

/**
 * 方形鐘樓生成器：似設定圖中央古堡主塔，有方形塔身、鐘室拱窗、雉堞頂、雙面紅旗與細瀑布（約 400–520 塊磚）。
 */
export function generateClockTower(
  id: number,
  name: string,
  cx: number,
  baseY: number,
  cz: number,
  yaw: number,
  width = 5.6,
  height = 15.2,
): BuildingData {
  const rand = createSeededRng(4000 + id * 61);
  const bricks: BrickSpec[] = [];
  const colliders: StaticBoxSpec[] = [];
  const banners: BannerSpec[] = [];
  const waterfalls: TowerWaterfallSpec[] = [];

  const brickW = 0.88;
  const brickH = 0.76;
  const brickD = 0.74;
  const layers = Math.round(height / brickH);
  const perSide = Math.max(5, Math.round(width / brickW));
  const half = (perSide - 1) * brickW * 0.5;

  const pushSide = (
    lx: number, ly: number, lz: number, localYaw: number, layer: number, isTrim: boolean,
  ): void => {
    const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lx + (rand() - 0.5) * 0.06, ly, lz + (rand() - 0.5) * 0.06);
    const mossBias = layer < 4 ? 0.36 : layer >= layers - 2 ? 0.38 : 0.10;
    const look = pickBrickLook(rand, isTrim, mossBias);
    bricks.push({
      buildingId: id, x: wx, y: wy, z: wz, yaw: yaw + localYaw + (rand() - 0.5) * 0.06,
      sx: brickW * (0.88 + rand() * 0.22),
      sy: brickH * (0.90 + rand() * 0.16),
      sz: brickD * (0.88 + rand() * 0.22),
      material: look.material, color: look.color, layer,
    });
  };

  for (let ly = 0; ly < layers; ly++) {
    const isTop = ly === layers - 1;
    const isCornice = ly === layers - 2;
    const isBelfry = ly >= layers - 7 && ly <= layers - 4;
    const isDoor = ly <= 4;
    const yPos = (ly + 0.5) * brickH;
    const expand = isTop || isCornice ? 0.24 : 0;
    const hEdge = half + expand;

    for (let side = 0; side < 4; side++) {
      const sYaw = side * (Math.PI * 0.5);
      const cs = Math.cos(sYaw);
      const sn = Math.sin(sYaw);
      for (let i = 0; i < perSide - 1; i++) {
        // 雉堞頂隔塊留空並帶廢墟殘缺；鐘室四面中央留大拱窗；正面底層留入口
        const centerDist = Math.abs(i - (perSide - 2) * 0.5);
        if (isTop && ((i & 1) === 1 || rand() < 0.18)) continue;
        if (isCornice && rand() < 0.08) continue;
        if (isBelfry && centerDist < 1.1) continue;
        if (isDoor && side === 0 && centerDist < 1.0) continue;

        const along = -hEdge + (i + 0.5) * ((hEdge * 2) / (perSide - 1));
        const lx = along * cs + hEdge * sn;
        const lz = -along * sn + hEdge * cs;
        pushSide(lx, yPos, lz, sYaw, ly, isTop || isCornice);
      }
    }
  }

  // 每 5 層一個簡化靜態碰撞盒
  const stepL = 5;
  for (let ly = 0; ly < layers; ly += stepL) {
    const endL = Math.min(layers - 1, ly + stepL - 1);
    const h = (endL - ly + 1) * brickH;
    colliders.push({
      buildingId: id, x: cx, y: baseY + ly * brickH + h * 0.5, z: cz,
      hx: width * 0.5 + 0.2, hy: h * 0.5, hz: width * 0.5 + 0.2,
      yaw, minLayer: ly, maxLayer: endL,
    });
  }

  // 正面紅旗與兩側細瀑布
  const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, 0, height * 0.72, half + 0.55);
  banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 1.35, height: 3.6 });
  const [fx, fy, fz] = toWorld(cx, baseY, cz, yaw, half + 0.45, height * 0.66, 0);
  waterfalls.push({ buildingId: id, x: fx, y: fy, z: fz, yaw: yaw + Math.PI * 0.5, width: 1.25, height: height * 0.68 });
  return { id, name, bricks, colliders, banners, waterfalls };
}
