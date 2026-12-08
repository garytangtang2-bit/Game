import { BufferAttribute, BufferGeometry } from 'three';

type Vec3Tuple = readonly [number, number, number];

function pushTri(out: number[], a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): void {
  out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

/**
 * 建置約 2.5 m 級低多邊形立體雷龍龍頭幾何（朝 +Z 方向）：
 * 包含修長上吻、眉骨稜線、雙段彎曲向後伸展龍角、大張吼叫下顎與上下尖牙剪影。
 */
export function buildDragonHeadGeometry(): BufferGeometry {
  const v: number[] = [];
  // 上吻與頭顱主體（總長約 2.7 m，寬約 1.5 m）
  const snoutTop: Vec3Tuple = [0, 0.22, 1.42];
  const snoutTip: Vec3Tuple = [0, 0.04, 1.54];
  const noseL: Vec3Tuple = [-0.34, 0.10, 1.12];
  const noseR: Vec3Tuple = [0.34, 0.10, 1.12];
  const upperLipL: Vec3Tuple = [-0.46, -0.06, 0.72];
  const upperLipR: Vec3Tuple = [0.46, -0.06, 0.72];
  const browL: Vec3Tuple = [-0.56, 0.48, 0.34];
  const browR: Vec3Tuple = [0.56, 0.48, 0.34];
  const cheekL: Vec3Tuple = [-0.74, 0.04, 0.06];
  const cheekR: Vec3Tuple = [0.74, 0.04, 0.06];
  const crown: Vec3Tuple = [0, 0.62, -0.34];
  const neckTop: Vec3Tuple = [0, 0.34, -0.88];
  const neckL: Vec3Tuple = [-0.62, 0.08, -0.82];
  const neckR: Vec3Tuple = [0.62, 0.08, -0.82];
  const throat: Vec3Tuple = [0, -0.44, -0.74];

  // 上吻頂面與兩側頰骨
  pushTri(v, snoutTop, noseR, noseL);
  pushTri(v, snoutTip, noseR, snoutTop);
  pushTri(v, snoutTip, snoutTop, noseL);
  pushTri(v, snoutTip, upperLipR, noseR);
  pushTri(v, snoutTip, noseL, upperLipL);
  pushTri(v, noseL, snoutTop, browL);
  pushTri(v, snoutTop, noseR, browR);
  pushTri(v, snoutTop, browR, browL);
  pushTri(v, noseL, browL, upperLipL);
  pushTri(v, browR, noseR, upperLipR);
  pushTri(v, upperLipL, browL, cheekL);
  pushTri(v, browR, upperLipR, cheekR);
  // 頭蓋骨、冠頂與後頸收束
  pushTri(v, browL, browR, crown);
  pushTri(v, browL, crown, neckL);
  pushTri(v, browR, neckR, crown);
  pushTri(v, crown, neckR, neckTop);
  pushTri(v, crown, neckTop, neckL);
  pushTri(v, cheekL, browL, neckL);
  pushTri(v, browR, cheekR, neckR);

  // 雙側兩段彎曲龍角（向後上方高揚，長約 1.45 m，剪影鮮明）
  const hMidL: Vec3Tuple = [-0.88, 0.84, -0.52];
  const hMidR: Vec3Tuple = [0.88, 0.84, -0.52];
  const hTipL: Vec3Tuple = [-1.18, 1.24, -1.48];
  const hTipR: Vec3Tuple = [1.18, 1.24, -1.48];
  pushTri(v, browL, crown, hMidL);
  pushTri(v, browL, hMidL, cheekL);
  pushTri(v, crown, neckL, hMidL);
  pushTri(v, cheekL, hMidL, neckL);
  pushTri(v, hMidL, crown, hTipL);
  pushTri(v, hMidL, hTipL, neckL);
  pushTri(v, crown, neckL, hTipL);

  pushTri(v, browR, hMidR, crown);
  pushTri(v, browR, cheekR, hMidR);
  pushTri(v, crown, hMidR, neckR);
  pushTri(v, cheekR, neckR, hMidR);
  pushTri(v, hMidR, hTipR, crown);
  pushTri(v, hMidR, neckR, hTipR);
  pushTri(v, crown, hTipR, neckR);

  // 大張吼叫下顎（向下展開 ~34°）與上下尖牙
  const jawTip: Vec3Tuple = [0, -0.68, 1.18];
  const jawL: Vec3Tuple = [-0.42, -0.54, 0.52];
  const jawR: Vec3Tuple = [0.42, -0.54, 0.52];
  const jawBackL: Vec3Tuple = [-0.56, -0.32, -0.18];
  const jawBackR: Vec3Tuple = [0.56, -0.32, -0.18];
  const chin: Vec3Tuple = [0, -0.78, 0.34];
  pushTri(v, jawTip, jawL, jawR);
  pushTri(v, jawTip, chin, jawL);
  pushTri(v, jawTip, jawR, chin);
  pushTri(v, jawL, chin, jawBackL);
  pushTri(v, jawR, jawBackR, chin);
  pushTri(v, chin, throat, jawBackL);
  pushTri(v, chin, jawBackR, throat);
  pushTri(v, jawBackL, neckL, cheekL);
  pushTri(v, jawBackR, cheekR, neckR);
  pushTri(v, jawBackL, throat, neckL);
  pushTri(v, jawBackR, neckR, throat);

  // 上下顎左右獠牙（增添兇猛龍相）
  const fangUL: Vec3Tuple = [-0.26, -0.28, 1.04];
  const fangUR: Vec3Tuple = [0.26, -0.28, 1.04];
  pushTri(v, noseL, upperLipL, fangUL);
  pushTri(v, noseR, fangUR, upperLipR);
  const fangLL: Vec3Tuple = [-0.22, -0.34, 0.92];
  const fangLR: Vec3Tuple = [0.22, -0.34, 0.92];
  pushTri(v, jawTip, jawL, fangLL);
  pushTri(v, jawTip, fangLR, jawR);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * 建置雷龍雙眼發光片＋張口內部電能光核（獨立高亮度 emissive 幾何，遠距一眼可辨龍眼與巨口）。
 */
export function buildDragonEyesAndCoreGeometry(): BufferGeometry {
  const v: number[] = [];
  const addEye = (s: number): void => {
    const inner: Vec3Tuple = [s * 0.30, 0.24, 0.72];
    const outer: Vec3Tuple = [s * 0.62, 0.34, 0.34];
    const top: Vec3Tuple = [s * 0.48, 0.39, 0.56];
    const bot: Vec3Tuple = [s * 0.45, 0.16, 0.50];
    if (s > 0) {
      pushTri(v, inner, outer, top);
      pushTri(v, inner, bot, outer);
    } else {
      pushTri(v, inner, top, outer);
      pushTri(v, inner, outer, bot);
    }
  };
  addEye(-1);
  addEye(1);

  // 張口內部電球核心（八面體高能電核）
  const cx = 0; const cy = -0.22; const cz = 0.62; const rx = 0.30; const ry = 0.24; const rz = 0.40;
  const pF: Vec3Tuple = [cx, cy, cz + rz];
  const pB: Vec3Tuple = [cx, cy, cz - rz];
  const pL: Vec3Tuple = [cx - rx, cy, cz];
  const pR: Vec3Tuple = [cx + rx, cy, cz];
  const pU: Vec3Tuple = [cx, cy + ry, cz];
  const pD: Vec3Tuple = [cx, cy - ry, cz];
  pushTri(v, pF, pR, pU); pushTri(v, pF, pU, pL); pushTri(v, pF, pL, pD); pushTri(v, pF, pD, pR);
  pushTri(v, pB, pU, pR); pushTri(v, pB, pL, pU); pushTri(v, pB, pD, pL); pushTri(v, pB, pR, pD);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * 建置雷龍雙側飄動長鬚（2 條）＋頭冠／雙頰電光鬃毛帶（6 條），由頂點著色器驅動波浪飄動。
 */
export function buildDragonManeGeometry(): BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  let vOff = 0;

  const addRibbon = (
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    len: number, baseW: number, segs: number, phase: number,
  ): void => {
    const inv = 1 / Math.max(0.01, Math.hypot(dx, dy, dz));
    const nx = dx * inv; const ny = dy * inv; const nz = dz * inv;
    // 計算垂直帶面向量
    const sx = -nz; const sy = 0.25; const sz = nx;
    const sInv = 1 / Math.max(0.01, Math.hypot(sx, sy, sz));
    const ux = sx * sInv; const uy = sy * sInv; const uz = sz * sInv;

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const w = baseW * (1 - t * 0.82);
      const px = ox + nx * len * t;
      const py = oy + ny * len * t + Math.sin(t * Math.PI) * 0.22;
      const pz = oz + nz * len * t;
      pos.push(px - ux * w, py - uy * w, pz - uz * w);
      pos.push(px + ux * w, py + uy * w, pz + uz * w);
      // uv.x = 沿帶長 (0 根部 → 1 尾端)；uv.y 編碼兩側與相位種子（fract）
      uvs.push(t, phase);
      uvs.push(t, phase + 1.0);
      if (i < segs) {
        const a = vOff + i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    vOff += (segs + 1) * 2;
  };

  // 左右長龍鬚（從上吻兩側飄向後方，長約 3.4 m）
  addRibbon(-0.38, 0.04, 1.06, -0.58, 0.06, -0.82, 3.4, 0.14, 7, 0.0);
  addRibbon(0.38, 0.04, 1.06, 0.58, 0.06, -0.82, 3.4, 0.14, 7, 2.0);
  // 頭冠與雙頰後飄電光鬃毛（6 條，營造東方神龍威武鬃毛）
  addRibbon(0.0, 0.58, -0.22, 0.0, 0.36, -0.94, 3.1, 0.26, 6, 4.0);
  addRibbon(-0.46, 0.50, -0.28, -0.34, 0.34, -0.88, 2.8, 0.22, 6, 6.0);
  addRibbon(0.46, 0.50, -0.28, 0.34, 0.34, -0.88, 2.8, 0.22, 6, 8.0);
  addRibbon(-0.68, 0.02, -0.10, -0.46, -0.08, -0.88, 2.5, 0.20, 5, 10.0);
  addRibbon(0.68, 0.02, -0.10, 0.46, -0.08, -0.88, 2.5, 0.20, 5, 12.0);
  addRibbon(0.0, -0.58, -0.15, 0.0, -0.28, -0.96, 2.3, 0.18, 5, 14.0);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(idx);
  return geo;
}

export interface DynamicTubeGeo {
  geo: BufferGeometry;
  pos: Float32Array;
  norm: Float32Array;
  segs: number;
  radial: number;
}

/**
 * 建置可每幀零 GC 重寫頂點的 3D 圓管龍身幾何（供白熱核心／#9b5cff 鱗片主體／淡紫外光三層共用）。
 */
export function createDragonTubeGeo(segs = 32, radial = 8): DynamicTubeGeo {
  const ringVerts = radial + 1;
  const totalVerts = (segs + 1) * ringVerts;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    for (let r = 0; r <= radial; r++) {
      const idx = i * ringVerts + r;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = r / radial;
      if (i < segs && r < radial) {
        const a = idx;
        const b = idx + ringVerts;
        const c = idx + 1;
        const d = b + 1;
        indices.push(a, b, c, c, b, d);
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('normal', new BufferAttribute(norm, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return { geo, pos, norm, segs, radial };
}
