import {
  buildCourseHeights, createSeededRng, normalToWorldXZ, pickMasonryLook, toWorld, type MasonryRole,
} from './generators';
import type {
  ArchPartSpec, BannerSpec, BrickSpec, BuildingData, StaticBoxSpec, TowerWaterfallSpec,
} from './types';

/**
 * 城牆生成器（含半圓石拱城門、雙扇重型木門、齒狀雉堞、扶壁、基石與轉角石）：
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
  const parts: ArchPartSpec[] = [];

  const { heights, yCenters, totalH } = buildCourseHeights(height, 0.72, rand);
  const layers = heights.length;
  const archHalfW = 1.85;
  const archSpringY = 1.95;
  const archTopY = archSpringY + archHalfW;

  const pushBrick = (
    lx: number, ly: number, lz: number, sx: number, sy: number, sz: number,
    layer: number, role: MasonryRole, lnx: number, lnz: number, localYaw = 0,
  ): void => {
    const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lx, ly, lz);
    const [wnx, wnz] = normalToWorldXZ(yaw, lnx, lnz);
    const look = pickMasonryLook(rand, role, layer, layers, wnx, wnz);
    bricks.push({
      buildingId: id, x: wx, y: wy, z: wz, yaw: yaw + localYaw + (rand() - 0.5) * 0.025,
      sx, sy, sz, material: look.material, color: look.color, layer,
    });
  };

  for (let ly = 0; ly < layers; ly++) {
    const ch = heights[ly]!;
    const yPos = yCenters[ly]!;
    const isPlinth = ly <= 1;
    const isTop = ly === layers - 1;
    const isWalk = ly === layers - 2;
    const zOff = isPlinth ? thickness * 0.36 : thickness * 0.34;
    const brickD = isPlinth ? 0.86 : 0.72;

    // 左右牆端交錯轉角石（大少少、淺少少）
    if (!isTop) {
      const qLong = (ly & 1) === 0 ? 1.12 : 0.84;
      for (const sideSign of [-1, 1]) {
        const qx = sideSign * (length * 0.5 - qLong * 0.45);
        pushBrick(qx, yPos, 0, qLong, ch * 1.02, thickness * 1.06, ly, 'quoin', sideSign, 0);
      }
    }

    // 沿牆長以錯縫隨機長度排砌（避開兩端轉角石與中央拱門洞）
    const halfSpan = length * 0.5 - 0.96;
    const shift = (ly & 1) * 0.42;
    let xCur = -halfSpan + (isTop ? 0 : shift * 0.5);
    let idx = 0;
    while (xCur < halfSpan - 0.25) {
      const w = isTop ? 0.92 : Math.min(0.68 + rand() * 0.52, halfSpan - xCur);
      const lx = xCur + w * 0.5;
      xCur += w;
      idx++;

      // 拱門開口剔除
      if (Math.abs(lx) < archHalfW && yPos < archTopY) {
        const dy = Math.max(0, yPos - archSpringY);
        if (Math.hypot(lx, dy) < archHalfW - 0.05) continue;
      }

      if (isTop) {
        // 清晰齒狀雉堞垛口（偶數塊為高垛口＋壓頂石，奇數塊為低矮胸牆）
        for (const zSign of [-1, 1]) {
          const zPos = zSign * (thickness * 0.40);
          if ((idx & 1) === 0) {
            pushBrick(lx, yPos + ch * 0.08, zPos, w * 0.92, ch * 1.12, 0.54, ly, 'trim', 0, zSign);
            pushBrick(lx, yPos + ch * 0.72, zPos, w * 1.02, 0.20, 0.64, ly, 'trim', 0, zSign);
          } else {
            pushBrick(lx, yPos - ch * 0.24, zPos, w * 0.94, ch * 0.46, 0.42, ly, 'trim', 0, zSign);
          }
        }
      } else if (isWalk) {
        // 頂層突出簷口壓頂石＋中央走道石板
        pushBrick(lx, yPos, thickness * 0.44, w * 0.99, ch * 0.96, 0.76, ly, 'trim', 0, 1);
        pushBrick(lx, yPos, 0, w * 0.98, ch * 0.88, 0.78, ly, 'wall', 0, 0.3);
        pushBrick(lx, yPos, -thickness * 0.44, w * 0.99, ch * 0.96, 0.76, ly, 'trim', 0, -1);
      } else {
        const nearGateJamb = Math.abs(Math.abs(lx) - archHalfW) < 0.72 && yPos < archSpringY + 0.3;
        const role: MasonryRole = isPlinth ? 'plinth' : nearGateJamb ? 'quoin' : 'wall';
        pushBrick(lx, yPos, zOff, w * 0.99, ch * (0.97 + rand() * 0.05), brickD, ly, role, 0, 1);
        pushBrick(lx, yPos, -zOff, w * 0.99, ch * (0.97 + rand() * 0.05), brickD, ly, role, 0, -1);
      }
    }
  }

  // 半圓拱門立體拱券石環（9 塊楔形門框石，頂部鎖石略大）
  const archLayer = Math.min(layers - 2, Math.floor(archTopY / 0.72));
  for (let i = 0; i < 9; i++) {
    const ang = Math.PI * (1 - (i + 0.5) / 9);
    const isKey = i === 4;
    const ax = Math.cos(ang) * (archHalfW + 0.14);
    const ay = archSpringY + Math.sin(ang) * (archHalfW + 0.14);
    for (const zSign of [-1, 1]) {
      pushBrick(
        ax, ay, zSign * (thickness * 0.40),
        isKey ? 0.56 : 0.48, isKey ? 0.62 : 0.46, 0.62,
        archLayer, 'quoin', 0, zSign,
      );
    }
  }

  // 牆腳斜坡扶壁（拱門兩側與牆尾外側，強化古堡穩重基座）
  const butXs = [-length * 0.36, -archHalfW - 0.65, archHalfW + 0.65, length * 0.36];
  const butMaxL = Math.min(3, layers - 3);
  for (const bx of butXs) {
    for (const zSign of [-1, 1]) {
      for (let ly = 0; ly <= butMaxL; ly++) {
        const t = ly / Math.max(1, butMaxL);
        const depth = 0.76 * (1 - t * 0.62);
        pushBrick(bx, yCenters[ly]!, zSign * (thickness * 0.5 + depth * 0.42), 0.96 - t * 0.24, heights[ly]!, depth + 0.34, ly, 'buttress', 0, zSign);
      }
    }
  }

  // 城門雙扇重型木門（橡木板紋＋橫鍛鐵條＋鐵釘，微向內半掩約 22°，可炸碎並隨門框倒塌）
  const gateH = archSpringY + archHalfW * 0.78;
  const leafW = archHalfW * 0.94;
  for (const sideSign of [-1, 1]) {
    const swing = sideSign * 0.38;
    const pivotX = sideSign * (archHalfW - 0.08);
    const gx = pivotX - sideSign * Math.cos(swing) * (leafW * 0.5);
    const gz = -Math.sin(Math.abs(swing)) * (leafW * 0.5);
    const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, gx, gateH * 0.5, gz);
    parts.push({
      buildingId: id, kind: 'woodGate', x: wx, y: wy, z: wz, yaw: yaw + swing,
      sx: leafW, sy: gateH, sz: 0.24, color: 0xe6d6c2, supportLayer: 1,
    });
  }

  // 城牆細部配件：拱頂鎖石外突雕飾、城簷排水槽、懸垂常春藤與旗桿鍛鐵支架
  const walkY = yCenters[layers - 2]!;
  for (const sign of [-1, 1]) {
    for (const zSign of [-1, 1]) {
      const [dx, dy, dz] = toWorld(cx, baseY, cz, yaw, sign * (length * 0.32), walkY, zSign * (thickness * 0.56));
      parts.push({
        buildingId: id, kind: 'stoneDetail', x: dx, y: dy, z: dz, yaw: yaw + (zSign < 0 ? Math.PI : 0),
        sx: 0.72, sy: 0.62, sz: 0.88, color: 0xcabaa5, supportLayer: layers - 2,
      });
    }
    const ivyH = 1.9 + rand() * 1.4;
    const [ix, iy, iz] = toWorld(cx, baseY, cz, yaw, sign * (archHalfW + 0.55), totalH * 0.58, thickness * 0.56);
    parts.push({
      buildingId: id, kind: 'ivyStrand', x: ix, y: iy, z: iz, yaw,
      sx: 1.0, sy: ivyH, sz: 0.72, color: 0x99ba6c, supportLayer: Math.max(1, archLayer - 1),
    });
  }

  // 分段靜態碰撞盒：左右城牆各分為下／上兩層段（厚實貼合基石與牆體，保留中央拱門順暢通行）
  const sideLen = (length - archHalfW * 2) * 0.5;
  const sideOffset = archHalfW + sideLen * 0.5;
  const splitY = Math.min(totalH * 0.55, archTopY);
  const splitLayer = Math.max(1, Math.min(layers - 2, archLayer));
  for (const sign of [-1, 1]) {
    const [sx1, sy1, sz1] = toWorld(cx, baseY, cz, yaw, sign * sideOffset, splitY * 0.5, 0);
    colliders.push({
      buildingId: id, x: sx1, y: sy1, z: sz1,
      hx: sideLen * 0.5 + 0.08, hy: splitY * 0.5 + 0.02, hz: thickness * 0.62,
      yaw, minLayer: 0, maxLayer: splitLayer - 1,
    });
    const upH = Math.max(0.8, totalH - splitY);
    const [sx2, sy2, sz2] = toWorld(cx, baseY, cz, yaw, sign * sideOffset, splitY + upH * 0.5, 0);
    colliders.push({
      buildingId: id, x: sx2, y: sy2, z: sz2,
      hx: sideLen * 0.5 + 0.08, hy: upH * 0.5 + 0.02, hz: thickness * 0.56,
      yaw, minLayer: splitLayer, maxLayer: layers - 1,
    });
  }
  const topH = Math.max(1.2, totalH - archTopY);
  const [tx, ty, tz] = toWorld(cx, baseY, cz, yaw, 0, archTopY + topH * 0.5, 0);
  colliders.push({
    buildingId: id, x: tx, y: ty, z: tz,
    hx: archHalfW + 0.06, hy: topH * 0.5 + 0.02, hz: thickness * 0.56,
    yaw, minLayer: archLayer, maxLayer: layers - 1,
  });

  for (const sign of [-1, 1]) {
    const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, sign * (archHalfW + 1.5), totalH * 0.72, thickness * 0.68);
    banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 1.05, height: 2.6 });
    const [px, py, pz] = toWorld(cx, baseY, cz, yaw, sign * (archHalfW + 1.5), totalH * 0.72 - 0.10, thickness * 0.54);
    parts.push({
      buildingId: id, kind: 'ironBracket', x: px, y: py, z: pz, yaw,
      sx: 1.14, sy: 0.80, sz: 0.88, color: 0x3b4250, supportLayer: Math.max(1, layers - 3),
    });
  }
  return { id, name, bricks, colliders, banners, waterfalls: [], parts };
}

/**
 * 石拱橋生成器：厚重橋墩基石與斜坡扶壁、高圓拱券石、錯縫橋面石板與雉堞石柱護欄。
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
  const parts: ArchPartSpec[] = [];

  const brickW = 0.88;
  const brickH = 0.68;
  const brickD = 0.86;
  const cols = Math.round(length / brickW);
  const rows = Math.max(4, Math.round(width / brickD));
  const archSpan = length * 0.41;
  const archRise = Math.max(2.4, deckY - 0.55);
  const deckLayer = Math.round(deckY / brickH);

  const addBrick = (
    lx: number, ly: number, lz: number, sx: number, sy: number, sz: number,
    layer: number, role: MasonryRole, lnx: number, lnz: number,
  ): void => {
    const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lx, ly, lz);
    const [wnx, wnz] = normalToWorldXZ(yaw, lnx, lnz);
    const look = pickMasonryLook(rand, role, layer, deckLayer + 3, wnx, wnz);
    bricks.push({
      buildingId: id, x: wx, y: wy, z: wz, yaw: yaw + (rand() - 0.5) * 0.03,
      sx, sy, sz, material: look.material, color: look.color, layer,
    });
  };

  // 橋墩與弧形拱腹（牆腳與拱下背光面自然集結青苔，拱內緣勾出淺亮拱券石）
  for (let ly = 0; ly < deckLayer; ly++) {
    const ch = ly === 0 ? brickH * 1.18 : brickH * (0.90 + rand() * 0.16);
    const yPos = (ly + 0.5) * brickH;
    const shift = (ly & 1) * (brickW * 0.38);
    for (let ci = 0; ci < cols; ci++) {
      const lx = (ci - (cols - 1) * 0.5) * brickW + shift * 0.4;
      const nx = lx / archSpan;
      const archCurve = Math.abs(nx) < 1 ? Math.sqrt(Math.max(0, 1 - nx * nx)) * archRise : 0;
      if (Math.abs(lx) < archSpan && yPos < archCurve) continue;
      const isArchRim = Math.abs(lx) < archSpan && yPos < archCurve + brickH * 1.15;
      const isCorner = ci === 0 || ci === cols - 1;
      const role: MasonryRole = ly === 0 ? 'plinth' : isArchRim || isCorner ? 'quoin' : 'wall';
      for (const zSign of [-1, 1]) {
        const zSide = zSign * width * 0.40;
        addBrick(lx, yPos, zSide, brickW * (0.94 + rand() * 0.12), ch, isArchRim ? 0.98 : 0.84, ly, role, 0, zSign);
      }
    }
  }

  // 橋墩兩端斜坡扶壁（強化石拱橋厚實感）
  for (const xSign of [-1, 1]) {
    const px = xSign * (archSpan + 1.05);
    for (const zSign of [-1, 1]) {
      for (let ly = 0; ly < Math.min(3, deckLayer); ly++) {
        const t = ly / 3;
        addBrick(px, (ly + 0.5) * brickH, zSign * (width * 0.5 + 0.38 * (1 - t * 0.5)), 1.05 - t * 0.2, brickH * 1.05, 0.72 * (1 - t * 0.35), ly, 'buttress', 0, zSign);
      }
    }
  }

  // 橋面錯縫石板＋兩側護欄＋帶壓頂石柱
  for (let ci = 0; ci < cols; ci++) {
    const lx = (ci - (cols - 1) * 0.5) * brickW;
    for (let ri = 0; ri < rows; ri++) {
      const lz = (ri - (rows - 1) * 0.5) * brickD;
      const edge = ri === 0 || ri === rows - 1;
      addBrick(lx, (deckLayer + 0.5) * brickH, lz, brickW * 0.98, brickH * 0.92, brickD * 0.98, deckLayer, edge ? 'trim' : 'wall', 0, ri === 0 ? -1 : 1);
    }
    for (const zSign of [-1, 1]) {
      const zPos = zSign * width * 0.45;
      addBrick(lx, (deckLayer + 1.24) * brickH, zPos, brickW * 0.95, brickH * 0.68, 0.42, deckLayer + 1, 'trim', 0, zSign);
      if (ci % 3 === 0) {
        addBrick(lx, (deckLayer + 1.98) * brickH, zPos, 0.68, brickH * 0.94, 0.56, deckLayer + 2, 'quoin', 0, zSign);
        addBrick(lx, (deckLayer + 2.52) * brickH, zPos, 0.80, 0.18, 0.68, deckLayer + 2, 'trim', 0, zSign);
      }
    }
  }

  // 石橋細部配件：橋面排水槽、橋墩垂掛常春藤與旗桿鐵架
  const deckMidY = (deckLayer + 0.5) * brickH;
  for (const xSign of [-1, 1]) {
    for (const zSign of [-1, 1]) {
      const [sx, sy, sz] = toWorld(cx, baseY, cz, yaw, xSign * (archSpan * 0.45), deckMidY + 0.08, zSign * (width * 0.50));
      parts.push({
        buildingId: id, kind: 'stoneDetail', x: sx, y: sy, z: sz, yaw: yaw + (zSign < 0 ? Math.PI : 0),
        sx: 0.65, sy: 0.55, sz: 0.80, color: 0xc8b8a2, supportLayer: deckLayer,
      });
    }
    const [ix, iy, iz] = toWorld(cx, baseY, cz, yaw, xSign * (archSpan + 0.55), deckLayer * brickH * 0.62, width * 0.50);
    parts.push({
      buildingId: id, kind: 'ivyStrand', x: ix, y: iy, z: iz, yaw,
      sx: 0.92, sy: 1.85, sz: 0.70, color: 0x90b664, supportLayer: Math.max(0, deckLayer - 2),
    });
  }

  // 靜態碰撞盒：橋面與左右橋墩無縫銜接（橋墩頂端齊平橋面底緣，並加兩側護欄防穿牆盒）
  const deckBotY = deckLayer * brickH;
  const [dx, dy, dz] = toWorld(cx, baseY, cz, yaw, 0, deckMidY, 0);
  colliders.push({
    buildingId: id, x: dx, y: dy, z: dz,
    hx: length * 0.5 + 0.08, hy: brickH * 0.50, hz: width * 0.54, yaw, minLayer: deckLayer, maxLayer: deckLayer + 2,
  });
  for (const zSign of [-1, 1]) {
    const [rx, ry, rz] = toWorld(cx, baseY, cz, yaw, 0, (deckLayer + 1.35) * brickH, zSign * width * 0.45);
    colliders.push({
      buildingId: id, x: rx, y: ry, z: rz,
      hx: length * 0.5, hy: brickH * 0.55, hz: 0.30, yaw, minLayer: deckLayer + 1, maxLayer: deckLayer + 2,
    });
  }
  const pierLen = (length - archSpan * 2) * 0.5;
  for (const sign of [-1, 1]) {
    const [px, py, pz] = toWorld(cx, baseY, cz, yaw, sign * (archSpan + pierLen * 0.5), deckBotY * 0.5, 0);
    colliders.push({
      buildingId: id, x: px, y: py, z: pz,
      hx: pierLen * 0.5 + 0.08, hy: deckBotY * 0.5 + 0.04, hz: width * 0.55, yaw, minLayer: 0, maxLayer: deckLayer - 1,
    });
  }
  const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, 0, deckMidY + 0.35, width * 0.62);
  banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 0.95, height: 2.2 });
  const [ipx, ipy, ipz] = toWorld(cx, baseY, cz, yaw, 0, deckMidY + 0.25, width * 0.48);
  parts.push({
    buildingId: id, kind: 'ironBracket', x: ipx, y: ipy, z: ipz, yaw,
    sx: 1.04, sy: 0.72, sz: 0.80, color: 0x3b4250, supportLayer: deckLayer,
  });
  return { id, name, bricks, colliders, banners, waterfalls: [], parts };
}

/**
 * 方形鐘樓生成器：
 * - 厚重基石與四角階梯狀扶壁、交錯淺色大塊轉角石（quoins）、錯縫多變砌石
 * - 中層窄拱窗與鐘室四面大拱窗（真正凹入牆身、具窗框石＋窗台＋部分暖色發光）
 * - 正面底層拱門嵌古堡木門、屋簷突出壓頂＋托架石、深石板藍八角錐尖頂＋鍛鐵尖刺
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
  const parts: ArchPartSpec[] = [];

  const { heights, yCenters, totalH } = buildCourseHeights(height, 0.76, rand);
  const layers = heights.length;
  const half = width * 0.5;
  const brickD = 0.74;

  const midWinMin = Math.max(5, Math.floor(layers * 0.36));
  const midWinMax = midWinMin + 2;
  const belfryMin = Math.max(midWinMax + 2, layers - 6);
  const belfryMax = layers - 4;
  const doorMaxL = Math.min(3, midWinMin - 2);

  const pushSide = (
    lx: number, ly: number, lz: number, sx: number, sy: number, sz: number,
    localYaw: number, layer: number, role: MasonryRole, lnx: number, lnz: number,
  ): void => {
    const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lx, ly, lz);
    const [wnx, wnz] = normalToWorldXZ(yaw, lnx, lnz);
    const look = pickMasonryLook(rand, role, layer, layers, wnx, wnz);
    bricks.push({
      buildingId: id, x: wx, y: wy, z: wz, yaw: yaw + localYaw + (rand() - 0.5) * 0.025,
      sx, sy, sz, material: look.material, color: look.color, layer,
    });
  };

  for (let ly = 0; ly < layers; ly++) {
    const ch = heights[ly]!;
    const yPos = yCenters[ly]!;
    const isPlinth = ly <= 1;
    const isTop = ly === layers - 1;
    const isCornice = ly === layers - 2;
    const isCorbel = ly === layers - 3;
    const expand = isPlinth ? 0.20 - ly * 0.08 : isTop || isCornice ? 0.30 : 0;
    const hEdge = half + expand;

    // 四角交錯大型淺色轉角石（quoins，奇偶層長邊互換）
    if (!isTop) {
      const qA = (ly & 1) === 0 ? 1.16 : 0.88;
      const qB = (ly & 1) === 0 ? 0.88 : 1.16;
      for (const sxSign of [-1, 1]) {
        for (const szSign of [-1, 1]) {
          const qx = sxSign * (hEdge - qA * 0.36);
          const qz = szSign * (hEdge - qB * 0.36);
          pushSide(qx, yPos, qz, qA, ch * 1.01, qB, 0, ly, isPlinth ? 'plinth' : 'quoin', sxSign, szSign);
        }
      }
    }

    // 四面牆身以錯縫可變寬石塊排砌（避開轉角石與窗門洞）
    for (let side = 0; side < 4; side++) {
      const sYaw = side * Math.PI * 0.5;
      const cs = Math.cos(sYaw), sn = Math.sin(sYaw);
      const spanHalf = isTop ? hEdge - 0.15 : hEdge - 0.78;
      const shift = (ly & 1) * 0.34;
      let cur = -spanHalf + (isTop ? 0 : shift * 0.45);
      let idx = 0;
      while (cur < spanHalf - 0.22) {
        const w = isTop ? 0.90 : Math.min(0.64 + rand() * 0.46, spanHalf - cur);
        const along = cur + w * 0.5;
        cur += w;
        idx++;

        if (isTop && (idx & 1) === 1) continue;
        if (ly >= belfryMin && ly <= belfryMax && Math.abs(along) < 0.82) continue;
        if (ly >= midWinMin && ly <= midWinMax && Math.abs(along) < 0.56) continue;
        if (ly <= doorMaxL && side === 0 && Math.abs(along) < 0.88) continue;

        const lx = along * cs + hEdge * sn;
        const lz = -along * sn + hEdge * cs;
        const role: MasonryRole = isPlinth ? 'plinth' : isTop || isCornice ? 'trim' : 'wall';
        const d = isPlinth ? brickD * 1.18 : isCornice ? brickD * 1.24 : brickD;
        pushSide(lx, yPos, lz, w * 0.99, ch * (0.97 + rand() * 0.05), d, sYaw, ly, role, sn, cs);

        // 屋簷壓頂下方托架石（corbel）
        if (isCorbel && (idx & 1) === 0) {
          const cx2 = along * cs + (half + 0.34) * sn;
          const cz2 = -along * sn + (half + 0.34) * cs;
          pushSide(cx2, yPos + ch * 0.15, cz2, 0.34, ch * 0.68, 0.54, sYaw, ly, 'trim', sn, cs);
        }
      }
    }
  }

  // 牆腳四角階梯狀斜坡扶壁（由底層向上收窄至第 5 層）
  const butMaxL = Math.min(5, layers - 5);
  for (const sxSign of [-1, 1]) {
    for (const szSign of [-1, 1]) {
      for (let ly = 0; ly <= butMaxL; ly++) {
        const t = ly / Math.max(1, butMaxL);
        const prot = 0.88 * (1 - t * 0.66);
        const bx = sxSign * (half + 0.16 + prot * 0.45);
        const bz = szSign * (half + 0.16 + prot * 0.45);
        pushSide(bx, yCenters[ly]!, bz, 0.92 + prot * 0.6, heights[ly]!, 0.92 + prot * 0.6, Math.PI * 0.25, ly, 'buttress', sxSign, szSign);
      }
    }
  }

  // 四面凹入半圓拱窗（中層窄拱窗 + 鐘室大拱窗，部分窗面暖色發光）
  const addWindowBand = (minL: number, maxL: number, winW: number, glowProb: number): void => {
    const bot = yCenters[minL]! - heights[minL]! * 0.5;
    const top = yCenters[maxL]! + heights[maxL]! * 0.5;
    const winH = top - bot;
    const winCy = (bot + top) * 0.5;
    for (let side = 0; side < 4; side++) {
      const sYaw = side * Math.PI * 0.5;
      const sn = Math.sin(sYaw), cs = Math.cos(sYaw);
      const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, (half + 0.04) * sn, winCy, (half + 0.04) * cs);
      const wYaw = yaw + sYaw;
      parts.push({
        buildingId: id, kind: 'archFrame', x: wx, y: wy, z: wz, yaw: wYaw,
        sx: winW, sy: winH, sz: 0.78, color: 0xdccdb8, supportLayer: minL,
      });
      const isGlow = rand() < glowProb;
      parts.push({
        buildingId: id, kind: isGlow ? 'windowGlow' : 'windowDark', x: wx, y: wy, z: wz, yaw: wYaw,
        sx: winW, sy: winH, sz: 0.78, color: isGlow ? 0xffc66e : 0x202234, supportLayer: minL,
      });
    }
  };
  addWindowBand(midWinMin, midWinMax, 1.15, 0.45);
  addWindowBand(belfryMin, belfryMax, 1.65, 0.65);

  // 正面底層入口木門（雙扇厚重橡木門＋拱形門框石）
  const doorTopY = yCenters[doorMaxL]! + heights[doorMaxL]! * 0.5;
  const [dx0, dy0, dz0] = toWorld(cx, baseY, cz, yaw, 0, doorTopY * 0.5, half + 0.04);
  parts.push({
    buildingId: id, kind: 'archFrame', x: dx0, y: dy0, z: dz0, yaw,
    sx: 1.88, sy: doorTopY, sz: 0.82, color: 0xdfd1bc, supportLayer: 0,
  });
  for (const sgn of [-1, 1]) {
    const [gx, gy, gz] = toWorld(cx, baseY, cz, yaw, sgn * 0.42, doorTopY * 0.46, half - 0.14);
    parts.push({
      buildingId: id, kind: 'woodGate', x: gx, y: gy, z: gz, yaw: yaw + sgn * 0.08,
      sx: 0.84, sy: doorTopY * 0.88, sz: 0.22, color: 0xe6d6c2, supportLayer: 0,
    });
  }

  // 深石板藍八角錐尖頂＋鍛鐵尖刺（依附於屋簷層，支撐失效即成件傾翻掉落再撞碎）
  const roofH = Math.max(5.2, width * 1.18);
  const roofDiam = width * 1.38;
  const roofCy = baseY + totalH - heights[layers - 1]! * 0.32 + roofH * 0.5;
  parts.push({
    buildingId: id, kind: 'roofOct', x: cx, y: roofCy, z: cz, yaw: yaw + Math.PI * 0.125,
    sx: roofDiam, sy: roofH, sz: roofDiam, color: 0xdce4f4, supportLayer: layers - 2, isRoof: true,
  });
  parts.push({
    buildingId: id, kind: 'roofFinial', x: cx, y: roofCy + roofH * 0.5 + 0.78, z: cz, yaw,
    sx: 0.62, sy: 1.75, sz: 0.62, color: 0x3b4250, supportLayer: layers - 2, isRoof: true,
  });

  // 鐘樓細部配件：四面屋簷石雕排水槽、懸垂常春藤與紅旗鍛鐵托架
  const corniceY = yCenters[layers - 2]!;
  for (let side = 0; side < 4; side++) {
    const sYaw = side * Math.PI * 0.5;
    const sn = Math.sin(sYaw), cs = Math.cos(sYaw);
    const [sx, sy, sz] = toWorld(cx, baseY, cz, yaw, (half + 0.58) * sn, corniceY, (half + 0.58) * cs);
    parts.push({
      buildingId: id, kind: 'stoneDetail', x: sx, y: sy, z: sz, yaw: yaw + sYaw,
      sx: 0.84, sy: 0.72, sz: 1.0, color: 0xcebeaa, supportLayer: layers - 2,
    });
    const ivyY = totalH * (0.34 + (side % 2) * 0.16);
    const [ix, iy, iz] = toWorld(cx, baseY, cz, yaw, (half + 0.44) * sn + (side % 2 === 0 ? 1.1 : -1.1) * cs, ivyY, (half + 0.44) * cs - (side % 2 === 0 ? 1.1 : -1.1) * sn);
    parts.push({
      buildingId: id, kind: 'ivyStrand', x: ix, y: iy, z: iz, yaw: yaw + sYaw,
      sx: 1.05, sy: 2.4 + (side % 2) * 0.9, sz: 0.78, color: 0x99bc6c, supportLayer: Math.floor(layers * 0.35),
    });
  }

  // 每 3 層建一段靜態碰撞盒：底段覆蓋厚基石與轉角外皮，中上段緊貼磚面（避免角色穿入牆身）
  for (let ly = 0; ly < layers; ly += 3) {
    const endL = Math.min(layers - 1, ly + 2);
    const bot = yCenters[ly]! - heights[ly]! * 0.5;
    const top = yCenters[endL]! + heights[endL]! * 0.5;
    const pad = ly <= 2 ? 0.58 : 0.40;
    colliders.push({
      buildingId: id, x: cx, y: baseY + (bot + top) * 0.5, z: cz,
      hx: half + pad, hy: (top - bot) * 0.5 + 0.02, hz: half + pad,
      yaw, minLayer: ly, maxLayer: endL,
    });
  }
  // 四角斜坡扶壁低層獨立碰撞盒（緊貼四角突出扶壁，避免在正門與牆面中央形成空氣牆）
  const butColMaxL = Math.min(3, butMaxL);
  const butTop = yCenters[butColMaxL]! + heights[butColMaxL]! * 0.5;
  for (const sxSign of [-1, 1]) {
    for (const szSign of [-1, 1]) {
      const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, sxSign * (half + 0.48), butTop * 0.5, szSign * (half + 0.48));
      colliders.push({
        buildingId: id, x: bx, y: by, z: bz,
        hx: 0.62, hy: butTop * 0.5 + 0.02, hz: 0.62,
        yaw: yaw + Math.PI * 0.25, minLayer: 0, maxLayer: butColMaxL,
      });
    }
  }

  const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, 0, totalH * 0.68, half + 0.74);
  banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 1.35, height: 3.6 });
  const [px, py, pz] = toWorld(cx, baseY, cz, yaw, 0, totalH * 0.68 - 0.12, half + 0.58);
  parts.push({
    buildingId: id, kind: 'ironBracket', x: px, y: py, z: pz, yaw,
    sx: 1.44, sy: 0.96, sz: 0.98, color: 0x3b4250, supportLayer: Math.floor(layers * 0.64),
  });
  const [fx, fy, fz] = toWorld(cx, baseY, cz, yaw, half + 0.52, totalH * 0.62, 0);
  waterfalls.push({ buildingId: id, x: fx, y: fy, z: fz, yaw: yaw + Math.PI * 0.5, width: 1.25, height: totalH * 0.64 });
  return { id, name, bricks, colliders, banners, waterfalls, parts };
}
