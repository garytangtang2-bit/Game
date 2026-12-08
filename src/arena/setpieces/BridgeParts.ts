import { Color } from 'three';
import type { BridgeAssembler } from './BridgeAssembler';

/** 與 T10a 一致之暖灰淡紫石色板＋青苔＋紅金古堡旗色 */
export const BRIDGE_PALETTE = {
  stoneMain: new Color('#9c90a8'),
  stoneLight: new Color('#b5a9be'),
  stoneDark: new Color('#776b86'),
  stoneTrim: new Color('#c9bccf'),
  stoneMoss: new Color('#7a8e62'),
  bannerRed: new Color('#c42838'),
  bannerGold: new Color('#ebb848'),
} as const;

/** 砌築單座階梯橋墩（含寬基座、三角分水扶壁、多層倒角石塊、腰線石帶與菱形浮雕，承襲 stone-arch.js） */
export function addBridgePier(
  asm: BridgeAssembler,
  px: number,
  deckY: number,
  pierDrop: number,
  pierW: number,
  width: number,
  withRelief: boolean,
): void {
  const topY = deckY - 0.55;
  const shaftH = Math.max(4, pierDrop - 2.6);
  const shaftMidY = topY - shaftH * 0.5;
  // 1) 主橋墩身（上下分三段收分，避免平板長方柱）
  asm.box([pierW, shaftH * 0.45, width * 0.94], [px, topY - shaftH * 0.225, 0], 'stone', BRIDGE_PALETTE.stoneMain, [0, 0, 0], 0.05);
  asm.box([pierW * 1.12, shaftH * 0.55, width * 1.02], [px, topY - shaftH * 0.725, 0], 'stone', BRIDGE_PALETTE.stoneDark, [0, 0, 0], 0.05);
  // 2) 底部寬 plinth 石座（嵌入雲海／崖坡）
  asm.box([pierW * 1.32, 2.6, width * 1.18], [px, topY - shaftH - 1.2, 0], 'stone', BRIDGE_PALETTE.stoneDark, [0, 0, 0], 0.06);
  // 3) 拱座承台石冠（impost cornice）與中腰線石帶
  asm.box([pierW * 1.24, 0.44, width * 1.14], [px, topY - 0.22, 0], 'mossTrim', BRIDGE_PALETTE.stoneTrim, [0, 0, 0], 0.05);
  asm.box([pierW * 1.22, 0.34, width * 1.10], [px, shaftMidY, 0], 'mossTrim', BRIDGE_PALETTE.stoneLight, [0, 0, 0], 0.04);

  // 4) 兩側三角分水扶壁（cutwater buttress）與側面菱形石雕徽記（參考 stone-arch.js）
  for (const s of [-1, 1] as const) {
    const zSide = s * (width * 0.52);
    asm.shape(
      [[-pierW * 0.44, 0], [0, pierW * 0.48], [pierW * 0.44, 0]],
      shaftH * 0.65,
      [px, topY - shaftH * 0.52, zSide],
      'stone',
      BRIDGE_PALETTE.stoneDark,
      [Math.PI * 0.5, 0, s > 0 ? 0 : Math.PI],
      0.03,
    );
    if (withRelief) {
      asm.shape(
        [[-0.26, 0], [0, 0.38], [0.26, 0], [0, -0.38]],
        0.10,
        [px, topY - 2.1, zSide * 0.96],
        'mossTrim',
        BRIDGE_PALETTE.stoneTrim,
        [0, 0, 0],
        0.02,
      );
    }
  }
}

/** 砌築單孔石拱（11 塊獨立倒角楔石＋凸起拱心石＋內縮石肋＋外沿曲線壓線＋兩側拱肩砌石，參考 stone-arch.js） */
export function addBridgeArchSpan(
  asm: BridgeAssembler,
  cx: number,
  springY: number,
  innerR: number,
  outerR: number,
  width: number,
  deckY: number,
  brokenHalf = false,
): void {
  const count = 11;
  const maxIdx = brokenHalf ? 5 : count;
  const gap = 0.012;
  for (let i = 0; i < maxIdx; i++) {
    // brokenHalf 時僅保留靠近主島側（cos(theta) <= 0，即左半拱 i = 6..10）
    const idx = brokenHalf ? count - 1 - i : i;
    const a0 = (idx / count) * Math.PI + gap;
    const b0 = ((idx + 1) / count) * Math.PI - gap;
    const isKey = idx === Math.floor(count * 0.5);
    const rOut = isKey ? outerR * 1.13 : outerR;
    const depth = isKey ? width * 1.07 : width * 0.96;
    asm.shape(
      [
        [Math.cos(a0) * innerR, Math.sin(a0) * innerR],
        [Math.cos(a0) * rOut, Math.sin(a0) * rOut],
        [Math.cos(b0) * rOut, Math.sin(b0) * rOut],
        [Math.cos(b0) * innerR, Math.sin(b0) * innerR],
      ],
      depth,
      [cx, springY, 0],
      isKey ? 'mossTrim' : 'stone',
      isKey ? BRIDGE_PALETTE.stoneTrim : BRIDGE_PALETTE.stoneMain,
      [0, 0, 0],
      0.04,
    );
    // 內凹小肋石增加拱底立體陰影
    if (idx % 2 === 1) {
      asm.shape(
        [
          [Math.cos(a0) * (innerR - 0.14), Math.sin(a0) * (innerR - 0.14)],
          [Math.cos(a0) * (innerR + 0.08), Math.sin(a0) * (innerR + 0.08)],
          [Math.cos(b0) * (innerR + 0.08), Math.sin(b0) * (innerR + 0.08)],
          [Math.cos(b0) * (innerR - 0.14), Math.sin(b0) * (innerR - 0.14)],
        ],
        width * 0.72,
        [cx, springY, 0],
        'stone',
        BRIDGE_PALETTE.stoneDark,
        [0, 0, 0],
        0.02,
      );
    }
  }

  // 承襲 stone-arch.js curve()：前後兩面沿拱頂外緣加彎曲石雕壓線
  if (!brokenHalf) {
    const curveR = outerR * 1.02;
    for (const s of [-1, 1] as const) {
      const pts: [number, number, number][] = [];
      for (let k = 0; k <= 8; k++) {
        const t = (k / 8) * Math.PI;
        pts.push([cx + Math.cos(t) * curveR, springY + Math.sin(t) * curveR, s * (width * 0.50)]);
      }
      asm.curve(pts, 0.085, 'mossTrim', BRIDGE_PALETTE.stoneTrim, 12, 5);
    }
  }

  // 拱肩砌石填充（銜接拱圈外弧與橋面）
  const spandrelTop = deckY - 0.38;
  for (const side of (brokenHalf ? [-1] : [-1, 1]) as readonly (-1 | 1)[]) {
    const sx = cx + side * (innerR * 0.76);
    const sh = Math.max(0.65, spandrelTop - (springY + innerR * 0.36));
    asm.box([innerR * 0.62, sh, width * 0.90], [sx, spandrelTop - sh * 0.5, 0], 'stone', BRIDGE_PALETTE.stoneDark, [0, 0, 0], 0.04);
  }
}

/** 於拱橋側邊懸掛紅底金徽燕尾古堡旗（呼應 magic-duel-keyart.png 拱橋旗幡） */
export function addBridgeBanner(asm: BridgeAssembler, px: number, topY: number, zSide: number, width: number, len: number): void {
  const dir = zSide >= 0 ? 1 : -1;
  asm.box([width * 1.35, 0.14, 0.14], [px, topY, zSide], 'mossTrim', BRIDGE_PALETTE.stoneTrim, [0, 0, 0], 0.02);
  asm.box([width, len * 0.74, 0.07], [px, topY - len * 0.40, zSide], 'banner', BRIDGE_PALETTE.bannerRed);
  asm.shape([[-width * 0.5, 0], [-width * 0.25, -len * 0.26], [0, 0]], 0.07, [px, topY - len * 0.77, zSide], 'banner', BRIDGE_PALETTE.bannerRed, [0, 0, 0], 0.01);
  asm.shape([[0, 0], [width * 0.25, -len * 0.26], [width * 0.5, 0]], 0.07, [px, topY - len * 0.77, zSide], 'banner', BRIDGE_PALETTE.bannerRed, [0, 0, 0], 0.01);
  asm.box([width * 0.16, len * 0.44, 0.04], [px, topY - len * 0.40, zSide + dir * 0.045], 'banner', BRIDGE_PALETTE.bannerGold);
  asm.box([width * 0.52, len * 0.10, 0.04], [px, topY - len * 0.32, zSide + dir * 0.045], 'banner', BRIDGE_PALETTE.bannerGold);
}
