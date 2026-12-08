import type { BridgeAssembler } from './BridgeAssembler';
import { BRIDGE_PALETTE } from './BridgeParts';

export interface BridgeDeckOptions {
  readonly intactLen: number;
  readonly width: number;
  readonly deckY: number;
  readonly segLen: number;
  readonly archCount: number;
  readonly hasAqueduct: boolean;
  /** 側槽溢流缺口所在側（與橋側細瀑布嚴格對齊，杜絕穿牆流落） */
  readonly spillSide: 1 | -1;
  readonly seed: number;
}

function detRand(n: number): number {
  const x = Math.sin(n * 91.7 + 143.3) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * 砌築橋面石板、水道石槽、帶斷口之矮欄杆與橋端崩塌斷口／跌落碎石：
 * - 石板逐塊交錯鋪設並帶微傾角與青苔縫石塊
 * - 矮欄杆含柱墩、帽石、女牆段與風化缺口
 * - 斷橋端砌出階梯狀殘垣、微傾懸空石板與散落墩頂碎石
 */
export function addBridgeDeckAndRuins(asm: BridgeAssembler, opts: BridgeDeckOptions): void {
  const { intactLen, width, deckY, segLen, archCount, hasAqueduct, spillSide, seed } = opts;

  // 0) 主島端石砌橋口引道與左右門柱（平滑銜接草地邊緣，玩家在島上可見清晰橋口）
  for (let st = 0; st < 3; st++) {
    const sx = -0.95 - st * 0.85;
    const sy = deckY - 0.14 - st * 0.24;
    asm.box([0.92, 0.36 + st * 0.14, width * (1.02 + st * 0.06)], [sx, sy, 0], 'stone', BRIDGE_PALETTE.stoneMain, [0, 0, 0], 0.04);
  }
  for (const s of [-1, 1] as const) {
    const pz = s * (width * 0.50);
    asm.box([0.96, 1.85, 0.88], [-0.45, deckY + 0.85, pz], 'stone', BRIDGE_PALETTE.stoneLight, [0, 0, 0], 0.05);
    asm.box([1.14, 0.26, 1.06], [-0.45, deckY + 1.88, pz], 'mossTrim', BRIDGE_PALETTE.stoneTrim, [0, 0, 0], 0.04);
  }

  // 1) 主橋面石梁與兩側挑出簷口石帶（cornice）
  asm.box([intactLen + 1.2, 0.52, width * 0.98], [intactLen * 0.5 - 0.5, deckY - 0.30, 0], 'stone', BRIDGE_PALETTE.stoneMain, [0, 0, 0], 0.04);
  for (const s of [-1, 1] as const) {
    asm.box([intactLen + 0.8, 0.24, 0.28], [intactLen * 0.5 - 0.3, deckY - 0.08, s * (width * 0.53)], 'mossTrim', BRIDGE_PALETTE.stoneTrim, [0, 0, 0], 0.04);
  }

  // 2) 交錯倒角石板鋪面（若含水道則於中央留出 1.35 m 凹槽，兩側鋪石板＋石槽護邊）
  const slabStep = 1.65;
  const slabCount = Math.floor(intactLen / slabStep);
  for (let i = 0; i < slabCount; i++) {
    const sx = i * slabStep + slabStep * 0.5;
    const jitter = (detRand(seed + i * 7) - 0.5) * 0.04;
    const isMoss = detRand(seed + i * 13) > 0.62;
    const role = isMoss ? 'mossTrim' : 'stone';
    const col = isMoss ? BRIDGE_PALETTE.stoneMoss : BRIDGE_PALETTE.stoneLight;

    if (hasAqueduct) {
      for (const s of [-1, 1] as const) {
        const laneW = (width - 1.55) * 0.5;
        asm.box([slabStep * 0.94, 0.20, laneW], [sx, deckY + 0.06 + jitter, s * (0.78 + laneW * 0.5)], role, col, [0, 0, jitter * 0.4], 0.03);
        // 水道石槽內側護緣矮石檻
        asm.box([slabStep * 0.96, 0.26, 0.22], [sx, deckY + 0.16, s * 0.78], 'mossTrim', BRIDGE_PALETTE.stoneTrim, [0, 0, 0], 0.03);
      }
      // 水道槽底深色濕石板
      asm.box([slabStep * 0.98, 0.12, 1.38], [sx, deckY - 0.04, 0], 'stone', BRIDGE_PALETTE.stoneDark);
    } else {
      const zOff = (i % 2 === 0 ? -0.18 : 0.18);
      asm.box([slabStep * 0.93, 0.20, width * 0.44], [sx, deckY + 0.06 + jitter, -width * 0.23 + zOff * 0.2], role, col, [jitter * 0.3, 0, 0], 0.03);
      asm.box([slabStep * 0.93, 0.20, width * 0.44], [sx, deckY + 0.06 - jitter, width * 0.23 - zOff * 0.2], 'stone', BRIDGE_PALETTE.stoneMain, [-jitter * 0.3, 0, 0], 0.03);
    }
  }

  // 3) 兩側矮欄杆（柱墩＋壓頂帽石＋中間女牆石段；刻意於第 2 孔附近留斷口）
  for (const s of [-1, 1] as const) {
    const rz = s * (width * 0.45);
    for (let i = 0; i <= archCount; i++) {
      const px = i * segLen;
      if (px > intactLen + 0.2) break;
      // 柱墩與帽石
      asm.box([0.74, 1.05, 0.62], [px, deckY + 0.56, rz], 'stone', BRIDGE_PALETTE.stoneMain, [0, 0, 0], 0.04);
      asm.box([0.88, 0.20, 0.74], [px, deckY + 1.14, rz], 'mossTrim', BRIDGE_PALETTE.stoneTrim, [0, 0, 0], 0.04);

      if (i < archCount && (i + 1) * segLen <= intactLen + 0.2) {
        const isSpillSlot = hasAqueduct && i === 1 && s === spillSide;
        const isGap = isSpillSlot || (i === archCount - 1 && s !== spillSide);
        const spanW = segLen - 0.78;
        const midX = px + segLen * 0.5;
        if (isGap) {
          // 斷裂矮牆殘段＋缺口處石雕排水槽（若為溢流位，則砌出突出石嘴供細瀑布自然流落）
          asm.box([spanW * 0.30, 0.72, 0.44], [px + 0.42 + spanW * 0.15, deckY + 0.40, rz], 'stone', BRIDGE_PALETTE.stoneMain, [0, 0, -0.04], 0.03);
          asm.box([spanW * 0.26, 0.56, 0.44], [px + segLen - 0.42 - spanW * 0.13, deckY + 0.32, rz], 'mossTrim', BRIDGE_PALETTE.stoneMoss, [0, 0, 0.06], 0.03);
          if (isSpillSlot) {
            asm.box([1.45, 0.22, 0.85], [midX, deckY - 0.06, s * (width * 0.54)], 'mossTrim', BRIDGE_PALETTE.stoneTrim, [0, 0, 0], 0.03);
            asm.box([0.24, 0.32, 0.82], [midX - 0.64, deckY + 0.10, s * (width * 0.52)], 'stone', BRIDGE_PALETTE.stoneDark, [0, 0, 0], 0.02);
            asm.box([0.24, 0.32, 0.82], [midX + 0.64, deckY + 0.10, s * (width * 0.52)], 'stone', BRIDGE_PALETTE.stoneDark, [0, 0, 0], 0.02);
          } else {
            asm.rubble(0.32, [midX, deckY + 0.22, rz - s * 0.28], 'mossTrim', BRIDGE_PALETTE.stoneLight, [0.4, 0.7, 0.3]);
          }
        } else {
          asm.box([spanW, 0.76, 0.44], [midX, deckY + 0.42, rz], 'stone', BRIDGE_PALETTE.stoneMain, [0, 0, 0], 0.03);
          asm.box([spanW + 0.06, 0.16, 0.54], [midX, deckY + 0.86, rz], 'mossTrim', BRIDGE_PALETTE.stoneLight, [0, 0, 0], 0.03);
        }
      }
    }
  }

  // 4) 橋端斷裂口（參差突出的石塊、微傾欲墜的大石板、跌落在墩帽與崖邊的石塊）
  const endX = intactLen;
  asm.box([1.8, 0.34, width * 0.46], [endX + 0.85, deckY - 0.16, -width * 0.20], 'stone', BRIDGE_PALETTE.stoneMain, [0.06, 0.08, -0.26], 0.04);
  asm.box([1.25, 0.28, width * 0.36], [endX + 0.55, deckY - 0.06, width * 0.25], 'mossTrim', BRIDGE_PALETTE.stoneMoss, [-0.08, -0.05, -0.15], 0.03);
  for (let r = 0; r < 6; r++) {
    const rx = endX - 0.4 + detRand(seed + r * 19) * 2.1;
    const rz = (detRand(seed + r * 29) - 0.5) * width * 0.88;
    const ry = deckY + 0.16 - (r > 3 ? 0.55 : 0);
    asm.rubble(
      0.24 + detRand(seed + r * 37) * 0.26,
      [rx, ry, rz],
      r % 2 === 0 ? 'stone' : 'mossTrim',
      r % 2 === 0 ? BRIDGE_PALETTE.stoneMain : BRIDGE_PALETTE.stoneMoss,
      [r * 0.6, r * 1.1, r * 0.4],
    );
  }
}
