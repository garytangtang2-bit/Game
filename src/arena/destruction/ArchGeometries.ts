import { BufferAttribute, BufferGeometry, ConeGeometry, CylinderGeometry, BoxGeometry } from 'three';
import type { ArchPartKind } from './types';

/** 將多個已轉非索引的 BufferGeometry 合併成單一幾何（含 position/normal/uv） */
function mergePartGeos(geos: BufferGeometry[]): BufferGeometry {
  let totalVerts = 0;
  const normalized: BufferGeometry[] = [];
  for (const g of geos) {
    const ng = g.index ? g.toNonIndexed() : g.clone();
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    const pos = ng.getAttribute('position');
    totalVerts += pos.count;
    normalized.push(ng);
  }
  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  let offset = 0;
  for (const ng of normalized) {
    const p = ng.getAttribute('position');
    const n = ng.getAttribute('normal');
    const u = ng.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      const vi = offset + i;
      posArr[vi * 3] = p.getX(i);
      posArr[vi * 3 + 1] = p.getY(i);
      posArr[vi * 3 + 2] = p.getZ(i);
      normArr[vi * 3] = n.getX(i);
      normArr[vi * 3 + 1] = n.getY(i);
      normArr[vi * 3 + 2] = n.getZ(i);
      uvArr[vi * 2] = u ? u.getX(i) : 0.5;
      uvArr[vi * 2 + 1] = u ? u.getY(i) : 0.5;
    }
    offset += p.count;
    ng.dispose();
  }
  for (const g of geos) g.dispose();
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(posArr, 3));
  out.setAttribute('normal', new BufferAttribute(normArr, 3));
  out.setAttribute('uv', new BufferAttribute(uvArr, 2));
  out.computeBoundingSphere();
  return out;
}

/** 建立微外擴中世紀尖頂屋面（分段：屋簷外撇裙邊 + 上段高聳尖錐 + 底部壓簷環） */
function buildFlaredSpireRoof(radialSegs: number): BufferGeometry {
  // 下段微外擴屋簷（高度 28%，半徑由 0.54 收至 0.38）
  const skirt = new CylinderGeometry(0.38, 0.54, 0.28, radialSegs, 1, false);
  skirt.translate(0, -0.36, 0);
  // 上段尖錐（高度 72%，半徑由 0.38 收至 0.025 接頂刺）
  const spire = new ConeGeometry(0.38, 0.72, radialSegs, 1, false);
  spire.translate(0, 0.14, 0);
  // 壓簷厚邊（視覺厚度，仰視屋簷不會單薄穿幫）
  const eaveRim = new CylinderGeometry(0.555, 0.545, 0.06, radialSegs, 1, false);
  eaveRim.translate(0, -0.49, 0);
  const merged = mergePartGeos([skirt, spire, eaveRim]);
  // 放大瓦片 UV 密度，令深石板藍鱗瓦紋理清晰細緻
  const uv = merged.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 2.5, uv.getY(i) * 1.8);
  }
  return merged;
}

/** 建立鍛鐵屋頂尖刺（底座法蘭 + 裝飾球環 + 細長尖刺） */
function buildRoofFinialGeo(): BufferGeometry {
  const base = new CylinderGeometry(0.24, 0.42, 0.16, 8);
  base.translate(0, -0.42, 0);
  const shaft = new CylinderGeometry(0.06, 0.14, 0.54, 8);
  shaft.translate(0, -0.07, 0);
  const collar = new CylinderGeometry(0.28, 0.28, 0.08, 8);
  collar.translate(0, -0.14, 0);
  const tip = new ConeGeometry(0.11, 0.36, 8);
  tip.translate(0, 0.32, 0);
  return mergePartGeos([base, shaft, collar, tip]);
}

/**
 * 建立真正凹入牆身的半圓拱窗石框：
 * 含凸出窗台（sill）、左右厚實窗框石柱（jambs）、7 塊半圓拱券石（voussoirs）與拱頂鎖石（keystone），
 * 並內嵌十字細石窗櫺，與凹入發光／暗色窗面配合形成立體進深。
 */
function buildArchFrameGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  // 突出厚實窗台與下方托邊
  const sill = new BoxGeometry(1.18, 0.12, 1.18);
  sill.translate(0, -0.44, 0.08);
  parts.push(sill);
  const sillLip = new BoxGeometry(1.06, 0.06, 1.04);
  sillLip.translate(0, -0.51, 0.04);
  parts.push(sillLip);

  // 左右凹入石窗框柱（+Z 為外牆方向）
  for (const sign of [-1, 1]) {
    const jamb = new BoxGeometry(0.18, 0.56, 0.96);
    jamb.translate(sign * 0.41, -0.10, 0.0);
    parts.push(jamb);
  }

  // 半圓拱頂 7 塊楔形拱券石（中央鎖石略大微凸）
  const archCy = 0.16;
  const archR = 0.41;
  const segs = 7;
  for (let i = 0; i < segs; i++) {
    const t = (i + 0.5) / segs;
    const ang = Math.PI * (1 - t); // 左(π) -> 頂(π/2) -> 右(0)
    const isKey = i === 3;
    const bw = isKey ? 0.20 : 0.18;
    const bh = isKey ? 0.22 : 0.16;
    const bd = isKey ? 1.08 : 0.98;
    const v = new BoxGeometry(bw, bh, bd);
    v.rotateZ(ang - Math.PI * 0.5);
    v.translate(Math.cos(ang) * archR, archCy + Math.sin(ang) * archR, isKey ? 0.04 : 0.0);
    parts.push(v);
  }

  // 凹入十字細石窗櫺（增加近看與暖光剪影層次）
  const mVert = new BoxGeometry(0.065, 0.86, 0.12);
  mVert.translate(0, 0.04, -0.08);
  parts.push(mVert);
  const mHoriz = new BoxGeometry(0.68, 0.065, 0.12);
  mHoriz.translate(0, 0.06, -0.08);
  parts.push(mHoriz);

  return mergePartGeos(parts);
}

/** 建立凹入式半圓拱窗內芯（配合 archFrame 內縮置於 z = -0.20） */
function buildArchWindowPaneGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const lower = new BoxGeometry(0.72, 0.54, 0.10);
  lower.translate(0, -0.11, -0.20);
  parts.push(lower);
  // 半圓拱頂內芯（先繞 Z 轉 +90° 使拱弧朝上 +Y，再繞 Y 轉 +90° 對齊 XY 平面）
  const topArch = new CylinderGeometry(0.36, 0.36, 0.10, 12, 1, false, 0, Math.PI);
  topArch.rotateZ(Math.PI * 0.5);
  topArch.rotateY(Math.PI * 0.5);
  topArch.translate(0, 0.16, -0.20);
  parts.push(topArch);
  return mergePartGeos(parts);
}

/** 建立古堡重型木門扇（厚實橡木板＋上下微斜切邊，配合木紋與鍛鐵條貼圖） */
function buildWoodGateGeo(): BufferGeometry {
  const panel = new BoxGeometry(0.98, 0.98, 0.86);
  // 頂部橫向木框條＋底部防潮鐵包邊增強近看立體感
  const topBar = new BoxGeometry(1.0, 0.08, 1.0);
  topBar.translate(0, 0.45, 0);
  const midBar = new BoxGeometry(1.0, 0.07, 1.0);
  midBar.translate(0, 0.02, 0);
  const botBar = new BoxGeometry(1.0, 0.08, 1.0);
  botBar.translate(0, -0.44, 0);
  return mergePartGeos([panel, topBar, midBar, botBar]);
}

let cachedArchGeos: Record<ArchPartKind, BufferGeometry> | null = null;

/** 取得所有建築細節部件共用幾何（全局快取，零重複生成） */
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
  };
  return cachedArchGeos;
}
