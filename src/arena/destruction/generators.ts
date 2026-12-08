import { Color } from 'three';
import type { BannerSpec, BrickMaterialKind, BrickSpec, BuildingData, StaticBoxSpec, TowerWaterfallSpec } from './types';

/** 固定種子 RNG，確保每次生成建築外觀一致 */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const tmpColor = new Color();

/** 挑選磚塊材質與微偏移灰紫／青苔色調 */
export function pickBrickLook(
  rand: () => number,
  isTrim: boolean,
  mossBias: number,
): { material: BrickMaterialKind; color: number } {
  if (isTrim) {
    tmpColor.set('#645c70').offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.04, (rand() - 0.5) * 0.08);
    return { material: 'trim', color: tmpColor.getHex() };
  }
  if (rand() < mossBias) {
    tmpColor.set('#687d56').offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.09);
    return { material: 'moss', color: tmpColor.getHex() };
  }
  tmpColor.set('#847992').offsetHSL((rand() - 0.5) * 0.025, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.11);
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

/**
 * 圓塔生成器：高 12–16 m，含窗口開口、雉堞頂、紅旗與細瀑布（約 300–450 塊磚）。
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

  const brickH = 0.68;
  const brickW = 0.78;
  const brickD = 0.62;
  const layers = Math.max(16, Math.round(height / brickH));
  const segs = Math.max(14, Math.round((Math.PI * 2 * radius) / (brickW + 0.04)));

  for (let ly = 0; ly < layers; ly++) {
    const isTop = ly === layers - 1;
    const isCornice = ly === layers - 2;
    const r = isCornice || isTop ? radius + 0.18 : radius;
    const stagger = (ly & 1) * (Math.PI / segs);
    const mossBias = ly < 4 ? 0.36 : 0.16;

    for (let si = 0; si < segs; si++) {
      // 雉堞頂隔一塊留空
      if (isTop && (si & 1) === 1) continue;
      // 中高層 4 個方向留拱窗
      const winBand = (ly >= 6 && ly <= 8) || (ly >= 12 && ly <= 14);
      if (winBand && (si % Math.max(4, Math.floor(segs / 4)) === 0)) continue;

      const ang = (si / segs) * Math.PI * 2 + stagger;
      const jitterR = (rand() - 0.5) * 0.05;
      const lx = Math.cos(ang) * (r + jitterR);
      const lz = Math.sin(ang) * (r + jitterR);
      const [wx, wy, wz] = toWorld(cx, baseY, cz, yaw, lx, (ly + 0.5) * brickH, lz);
      const look = pickBrickLook(rand, isTop || isCornice, mossBias);
      bricks.push({
        buildingId: id,
        x: wx, y: wy, z: wz,
        yaw: yaw - ang + Math.PI * 0.5,
        sx: brickW * (0.94 + rand() * 0.12),
        sy: brickH * (0.95 + rand() * 0.08),
        sz: brickD * (0.94 + rand() * 0.12),
        material: look.material,
        color: look.color,
        layer: ly,
      });
    }
  }

  // 每 4 層建一個簡化靜態碰撞盒（未受擊時取代逐磚物理）
  const groupLayers = 4;
  for (let ly = 0; ly < layers; ly += groupLayers) {
    const endL = Math.min(layers - 1, ly + groupLayers - 1);
    const h = (endL - ly + 1) * brickH;
    colliders.push({
      buildingId: id,
      x: cx, y: baseY + (ly * brickH) + h * 0.5, z: cz,
      hx: radius + 0.35, hy: h * 0.5, hz: radius + 0.35,
      yaw, minLayer: ly, maxLayer: endL,
    });
  }

  // 塔身紅旗與細瀑布
  const [bx, by, bz] = toWorld(cx, baseY, cz, yaw, 0, height * 0.68, radius + 0.45);
  banners.push({ buildingId: id, x: bx, y: by, z: bz, yaw, width: 1.15, height: 3.1 });
  if (withWaterfall) {
    const [fx, fy, fz] = toWorld(cx, baseY, cz, yaw, radius + 0.35, height * 0.62, 0);
    waterfalls.push({ buildingId: id, x: fx, y: fy, z: fz, yaw: yaw + Math.PI * 0.5, width: 1.05, height: height * 0.65 });
  }
  return { id, name, bricks, colliders, banners, waterfalls };
}
