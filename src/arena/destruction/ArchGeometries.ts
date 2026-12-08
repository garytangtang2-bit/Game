import {
  BoxGeometry, BufferAttribute, BufferGeometry, ConeGeometry, CylinderGeometry, PlaneGeometry,
} from 'three';
import type { ArchPartKind } from './types';

interface TonedPart {
  geo: BufferGeometry;
  /** 00GameDevs assembleObject 風格：單一子件烘焙頂點色調（RGB，預設約 0.88–1.08） */
  r?: number;
  g?: number;
  b?: number;
}

/** 確定性子件 tone 雜湊（複製 stone-arch.js 0.88 + hash * 0.20 節奏） */
function partTone(serial: number): number {
  const n = Math.sin(serial * 12.9898 + 78.233) * 43758.5453;
  return 0.88 + (n - Math.floor(n)) * 0.20;
}

/** 將多個子幾何合併為單一非索引 BufferGeometry，並烘焙每件獨立 tone 頂點色（1 Draw Call） */
function mergePartGeos(items: readonly (BufferGeometry | TonedPart)[]): BufferGeometry {
  let totalVerts = 0;
  const normalized: { geo: BufferGeometry; r: number; g: number; b: number }[] = [];
  let serial = 1;

  for (const item of items) {
    const isToned = !(item instanceof BufferGeometry);
    const raw = isToned ? item.geo : item;
    const ng = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    const t = partTone(serial++);
    const r = isToned && item.r !== undefined ? item.r : t;
    const g = isToned && item.g !== undefined ? item.g : t * 0.995;
    const b = isToned && item.b !== undefined ? item.b : t * 0.985;
    totalVerts += ng.getAttribute('position').count;
    normalized.push({ geo: ng, r, g, b });
    raw.dispose();
  }

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  const colArr = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const { geo, r, g, b } of normalized) {
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const u = geo.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      const vi = offset + i;
      const py = p.getY(i);
      // 順帶烘焙微弱垂直明暗梯度（下方略暗、上方受夕陽微亮）
      const vGrad = 0.92 + Math.max(0, Math.min(1, py + 0.5)) * 0.14;
      posArr[vi * 3] = p.getX(i);
      posArr[vi * 3 + 1] = py;
      posArr[vi * 3 + 2] = p.getZ(i);
      normArr[vi * 3] = n.getX(i);
      normArr[vi * 3 + 1] = n.getY(i);
      normArr[vi * 3 + 2] = n.getZ(i);
      uvArr[vi * 2] = u ? u.getX(i) : 0.5;
      uvArr[vi * 2 + 1] = u ? u.getY(i) : 0.5;
      colArr[vi * 3] = Math.min(1.18, r * vGrad);
      colArr[vi * 3 + 1] = Math.min(1.18, g * vGrad);
      colArr[vi * 3 + 2] = Math.min(1.18, b * vGrad);
    }
    offset += p.count;
    geo.dispose();
  }

  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(posArr, 3));
  out.setAttribute('normal', new BufferAttribute(normArr, 3));
  out.setAttribute('uv', new BufferAttribute(uvArr, 2));
  out.setAttribute('color', new BufferAttribute(colArr, 3));
  out.computeBoundingSphere();
  return out;
}

/** 建立 00GameDevs roof-module 風格分層中世紀尖頂（外撇裙簷＋疊脊稜條＋簷下椽木＋厚實壓簷環） */
function buildFlaredSpireRoof(radialSegs: number): BufferGeometry {
  const parts: TonedPart[] = [];
  const skirt = new CylinderGeometry(0.38, 0.54, 0.28, radialSegs, 1, false);
  skirt.translate(0, -0.36, 0);
  parts.push({ geo: skirt, r: 0.96, g: 0.97, b: 1.02 });

  const spire = new ConeGeometry(0.38, 0.72, radialSegs, 1, false);
  spire.translate(0, 0.14, 0);
  parts.push({ geo: spire, r: 1.02, g: 1.02, b: 1.05 });

  // 壓簷雙層厚邊與瓦片腰線環（強化輪廓與剪影層次）
  const eaveRim = new CylinderGeometry(0.56, 0.55, 0.06, radialSegs, 1, false);
  eaveRim.translate(0, -0.49, 0);
  parts.push({ geo: eaveRim, r: 0.84, g: 0.86, b: 0.92 });

  const midBand = new CylinderGeometry(0.395, 0.41, 0.045, radialSegs, 1, false);
  midBand.translate(0, -0.22, 0);
  parts.push({ geo: midBand, r: 0.88, g: 0.90, b: 0.96 });

  // 沿錐面脊線加立體脊瓦條與簷下椽頭（參考 roof-module.js ridgeTiles + rafters）
  const ribCount = Math.min(8, radialSegs);
  for (let i = 0; i < ribCount; i++) {
    const ang = (i / ribCount) * Math.PI * 2;
    const t = partTone(i + 21);
    const rib = new BoxGeometry(0.036, 0.76, 0.036);
    rib.rotateX(-0.46);
    rib.rotateY(ang);
    rib.translate(Math.sin(ang) * 0.21, 0.12, Math.cos(ang) * 0.21);
    parts.push({ geo: rib, r: t * 0.86, g: t * 0.88, b: t * 0.95 });

    const rafter = new BoxGeometry(0.05, 0.055, 0.14);
    rafter.rotateY(ang);
    rafter.translate(Math.sin(ang) * 0.51, -0.52, Math.cos(ang) * 0.51);
    parts.push({ geo: rafter, r: t * 0.72, g: t * 0.68, b: t * 0.66 });
  }

  const merged = mergePartGeos(parts);
  const uv = merged.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 2.5, uv.getY(i) * 1.8);
  }
  return merged;
}

/** 建立鍛鐵屋頂尖刺（法蘭基座＋雙球裝飾環＋十字小護耳＋細長尖刺） */
function buildRoofFinialGeo(): BufferGeometry {
  const base = new CylinderGeometry(0.24, 0.44, 0.16, 8);
  base.translate(0, -0.42, 0);
  const shaft = new CylinderGeometry(0.06, 0.14, 0.56, 8);
  shaft.translate(0, -0.06, 0);
  const collar = new CylinderGeometry(0.29, 0.29, 0.08, 8);
  collar.translate(0, -0.15, 0);
  const cross = new BoxGeometry(0.46, 0.055, 0.055);
  cross.translate(0, 0.06, 0);
  const tip = new ConeGeometry(0.11, 0.38, 8);
  tip.translate(0, 0.33, 0);
  return mergePartGeos([
    { geo: base, r: 0.78, g: 0.80, b: 0.86 },
    { geo: shaft, r: 0.90, g: 0.92, b: 0.96 },
    { geo: collar, r: 1.04, g: 1.00, b: 0.96 },
    { geo: cross, r: 0.95, g: 0.94, b: 0.98 },
    { geo: tip, r: 1.06, g: 1.05, b: 1.08 },
  ]);
}

/**
 * 00GameDevs stone-arch 風格半圓拱窗石框：
 * 突出窗台＋雙側雕花托石（corbels）＋石窗柱＋上過樑（lintel）＋7 塊逐塊色差拱券石＋特大突出鎖石（keystone）。
 */
function buildArchFrameGeo(): BufferGeometry {
  const parts: TonedPart[] = [];
  // 突出厚實窗台、下方托邊與左右雕花托石
  const sill = new BoxGeometry(1.22, 0.12, 1.22);
  sill.translate(0, -0.44, 0.09);
  parts.push({ geo: sill, r: 1.04, g: 1.02, b: 0.99 });

  const sillLip = new BoxGeometry(1.08, 0.065, 1.06);
  sillLip.translate(0, -0.515, 0.05);
  parts.push({ geo: sillLip, r: 0.86, g: 0.85, b: 0.84 });

  for (const sign of [-1, 1]) {
    const corbel = new BoxGeometry(0.16, 0.14, 0.34);
    corbel.translate(sign * 0.42, -0.56, 0.44);
    parts.push({ geo: corbel, r: 0.90, g: 0.88, b: 0.86 });

    // 分段石窗框柱（上下兩段帶獨立 tone）
    const jambLo = new BoxGeometry(0.19, 0.30, 0.98);
    jambLo.translate(sign * 0.41, -0.24, 0.01);
    parts.push({ geo: jambLo, r: partTone(sign + 11), g: partTone(sign + 11) * 0.99, b: partTone(sign + 11) * 0.97 });

    const jambHi = new BoxGeometry(0.19, 0.28, 1.00);
    jambHi.translate(sign * 0.41, 0.05, 0.02);
    parts.push({ geo: jambHi, r: partTone(sign + 17), g: partTone(sign + 17) * 0.99, b: partTone(sign + 17) * 0.97 });

    // 拱腳過樑石帽（impost / lintel cap）
    const impost = new BoxGeometry(0.25, 0.08, 1.10);
    impost.translate(sign * 0.42, 0.18, 0.05);
    parts.push({ geo: impost, r: 1.06, g: 1.04, b: 1.00 });
  }

  // 半圓拱頂 7 塊楔形拱券石（逐塊 tone 差異，中央鎖石 keystone 加厚凸出）
  const archCy = 0.16;
  const archR = 0.41;
  const segs = 7;
  for (let i = 0; i < segs; i++) {
    const t = (i + 0.5) / segs;
    const ang = Math.PI * (1 - t);
    const isKey = i === 3;
    const bw = isKey ? 0.22 : 0.185;
    const bh = isKey ? 0.26 : 0.165;
    const bd = isKey ? 1.18 : 1.00;
    const v = new BoxGeometry(bw, bh, bd);
    v.rotateZ(ang - Math.PI * 0.5);
    v.translate(Math.cos(ang) * archR, archCy + Math.sin(ang) * archR + (isKey ? 0.03 : 0), isKey ? 0.09 : 0.01);
    const vt = isKey ? 1.09 : partTone(30 + i);
    parts.push({ geo: v, r: vt, g: vt * 0.99, b: vt * 0.97 });
  }

  // 凹入十字細石窗櫺
  const mVert = new BoxGeometry(0.065, 0.86, 0.13);
  mVert.translate(0, 0.04, -0.07);
  parts.push({ geo: mVert, r: 0.88, g: 0.87, b: 0.86 });
  const mHoriz = new BoxGeometry(0.68, 0.065, 0.13);
  mHoriz.translate(0, 0.06, -0.07);
  parts.push({ geo: mHoriz, r: 0.88, g: 0.87, b: 0.86 });

  return mergePartGeos(parts);
}

/** 建立凹入式半圓拱窗內芯（配合 archFrame 內縮置於 z = -0.20） */
function buildArchWindowPaneGeo(): BufferGeometry {
  const lower = new BoxGeometry(0.72, 0.54, 0.10);
  lower.translate(0, -0.11, -0.20);
  const topArch = new CylinderGeometry(0.36, 0.36, 0.10, 12, 1, false, 0, Math.PI);
  topArch.rotateZ(Math.PI * 0.5);
  topArch.rotateY(Math.PI * 0.5);
  topArch.translate(0, 0.16, -0.20);
  return mergePartGeos([lower, topArch]);
}

/** 00GameDevs wooden-fence 風格古堡重橡木門扇（5 塊帶獨立色差木板條＋橫鍛鐵加固條＋立體鉚釘） */
function buildWoodGateGeo(): BufferGeometry {
  const parts: TonedPart[] = [];
  const planks = 5;
  const pw = 0.96 / planks;
  for (let i = 0; i < planks; i++) {
    const px = -0.48 + (i + 0.5) * pw;
    const pt = partTone(50 + i);
    const plank = new BoxGeometry(pw * 0.93, 0.98, 0.84);
    plank.translate(px, 0, 0);
    parts.push({ geo: plank, r: pt, g: pt * 0.96, b: pt * 0.92 });
  }
  const barYs = [0.43, 0.02, -0.42];
  for (const by of barYs) {
    const bar = new BoxGeometry(1.0, 0.085, 1.02);
    bar.translate(0, by, 0);
    parts.push({ geo: bar, r: 0.58, g: 0.60, b: 0.66 });
    for (let si = 0; si < 4; si++) {
      const sx = -0.36 + si * 0.24;
      const stud = new BoxGeometry(0.05, 0.05, 1.08);
      stud.translate(sx, by, 0);
      parts.push({ geo: stud, r: 0.78, g: 0.79, b: 0.84 });
    }
  }
  return mergePartGeos(parts);
}

/**
 * 石雕排水槽與牆簷托石（drain spout / gargoyle channel）：
 * 參考 stone-arch 多段石材疊砌，沿 +Z 向牆外伸出，用於高塔簷口、瀑布出水口與拱頂裝飾。
 */
function buildStoneDetailGeo(): BufferGeometry {
  const parts: TonedPart[] = [];
  // 嵌牆背板
  const plate = new BoxGeometry(0.56, 0.56, 0.24);
  plate.translate(0, 0, -0.34);
  parts.push({ geo: plate, r: 0.92, g: 0.91, b: 0.90 });
  // U 型排水石槽底板與左右槽壁
  const troughBot = new BoxGeometry(0.36, 0.14, 0.92);
  troughBot.translate(0, 0.02, 0.12);
  parts.push({ geo: troughBot, r: 1.03, g: 1.01, b: 0.98 });
  for (const s of [-1, 1]) {
    const wall = new BoxGeometry(0.09, 0.20, 0.90);
    wall.translate(s * 0.145, 0.14, 0.11);
    parts.push({ geo: wall, r: partTone(70 + s), g: partTone(70 + s) * 0.99, b: partTone(70 + s) * 0.97 });
  }
  // 槽口前方滴水石嘴與下方斜撐雕花托石（corbel）
  const lip = new BoxGeometry(0.42, 0.10, 0.16);
  lip.translate(0, 0.04, 0.55);
  parts.push({ geo: lip, r: 1.08, g: 1.05, b: 1.00 });
  const corbel = new BoxGeometry(0.28, 0.34, 0.46);
  corbel.rotateX(0.38);
  corbel.translate(0, -0.20, -0.02);
  parts.push({ geo: corbel, r: 0.84, g: 0.83, b: 0.82 });
  return mergePartGeos(parts);
}

/**
 * 鍛鐵壁掛支架與旗桿（iron bracket + banner pole）：
 * 嵌牆鐵板＋斜向鍛鐵撐桿＋橫向旗桿＋末端鐵球＋兩枚懸掛鐵環，沿 +Z 向牆外伸出。
 */
function buildIronBracketGeo(): BufferGeometry {
  const parts: TonedPart[] = [];
  const wallPlate = new BoxGeometry(0.22, 0.72, 0.08);
  wallPlate.translate(0, -0.08, -0.44);
  parts.push({ geo: wallPlate, r: 0.78, g: 0.80, b: 0.86 });

  // 水平懸臂支撐臂
  const arm = new BoxGeometry(0.08, 0.08, 0.62);
  arm.translate(0, 0.16, -0.14);
  parts.push({ geo: arm, r: 0.88, g: 0.90, b: 0.95 });

  // 下方 45° 鍛鐵斜撐
  const brace = new BoxGeometry(0.06, 0.06, 0.54);
  brace.rotateX(-0.72);
  brace.translate(0, -0.04, -0.22);
  parts.push({ geo: brace, r: 0.82, g: 0.84, b: 0.90 });

  // 橫向旗桿與兩端鍛鐵端頭球
  const pole = new CylinderGeometry(0.045, 0.045, 1.18, 6);
  pole.rotateZ(Math.PI * 0.5);
  pole.translate(0, 0.16, 0.16);
  parts.push({ geo: pole, r: 0.96, g: 0.95, b: 0.98 });

  for (const s of [-1, 1]) {
    const cap = new BoxGeometry(0.11, 0.11, 0.11);
    cap.translate(s * 0.62, 0.16, 0.16);
    parts.push({ geo: cap, r: 1.08, g: 0.98, b: 0.88 });
    const ring = new BoxGeometry(0.05, 0.14, 0.05);
    ring.translate(s * 0.36, 0.09, 0.16);
    parts.push({ geo: ring, r: 0.86, g: 0.86, b: 0.90 });
  }
  return mergePartGeos(parts);
}

/**
 * 懸垂常春藤葉串（ivy strands）：
 * 細長藤莖＋12 片交錯下垂菱形葉片，每片帶有獨立深綠／橄欖／夕陽暖綠頂點色，
 * 搭配材質頂點著色器微風輕擺（上端 y=+0.5 緊貼石縫固定，下端 y=-0.5 隨風搖曳）。
 */
function buildIvyStrandGeo(): BufferGeometry {
  const parts: TonedPart[] = [];
  const stem = new BoxGeometry(0.04, 0.98, 0.04);
  parts.push({ geo: stem, r: 0.30, g: 0.36, b: 0.20 });

  const leafCount = 12;
  for (let i = 0; i < leafCount; i++) {
    const t = i / (leafCount - 1);
    const side = i % 2 === 0 ? 1 : -1;
    const leafW = (0.24 - t * 0.09) * (0.88 + (partTone(90 + i) - 0.88) * 1.4);
    const leafH = leafW * 1.35;
    const leaf = new PlaneGeometry(leafW, leafH, 1, 1);
    leaf.rotateZ(side * (0.42 + (i % 3) * 0.14));
    leaf.rotateX(-0.28 - (i % 2) * 0.16);
    leaf.rotateY(side * 0.24);
    leaf.translate(
      side * (0.09 + (i % 3) * 0.045) * (1 - t * 0.35),
      0.44 - t * 0.88,
      0.06 + (i % 2) * 0.05,
    );
    const tone = partTone(110 + i);
    // 葉片由深苔綠至暖橄欖綠漸層
    parts.push({
      geo: leaf,
      r: (0.28 + (1 - t) * 0.10) * tone,
      g: (0.44 + (1 - t) * 0.12) * tone,
      b: (0.18 + t * 0.04) * tone,
    });
  }
  return mergePartGeos(parts);
}

let cachedArchGeos: Record<ArchPartKind, BufferGeometry> | null = null;

/** 取得所有建築細節部件共用幾何（全局快取，每個材質單一 Draw Call） */
export function getArchPartGeometries(): Record<ArchPartKind, BufferGeometry> {
  if (cachedArchGeos) return cachedArchGeos;
  const pane = buildArchWindowPaneGeo();
  cachedArchGeos = {
    roofCone: buildFlaredSpireRoof(16),
    roofOct: buildFlaredSpireRoof(8),
    roofFinial: buildRoofFinialGeo(),
    archFrame: buildArchFrameGeo(),
    windowDark: pane,
    windowGlow: pane.clone(),
    woodGate: buildWoodGateGeo(),
    stoneDetail: buildStoneDetailGeo(),
    ironBracket: buildIronBracketGeo(),
    ivyStrand: buildIvyStrandGeo(),
  };
  return cachedArchGeos;
}
