import { Matrix4, Vector3 } from 'three';
import { box, chamferBox, cylinder, extrudeZ, GeoData, gridSurface, slab, withConstUV, type GeoSink, type VertexShade } from './Geo';
import { ROOF_COURSE, ROOF_TILE_PITCH } from './KitMaterials';

/**
 * 江南小青瓦屋面。
 * 區域座標：屋脊沿 X 軸、位於 z=0、y=rise；簷口在 z=±run、y=0。
 * 屋面剖面為內凹曲線（舉折）：近屋脊陡、近簷口緩。
 */
export interface RoofSpec {
  /** 沿屋脊總長（含兩端出挑） */
  length: number;
  /** 屋脊到簷口的水平距離（單側） */
  run: number;
  /** 屋脊高出簷口的高度 */
  rise: number;
  /** 2 = 雙坡；1 = 單坡（腰簷、披簷，只有 +z 一側，z=0 處靠牆） */
  sides: 1 | 2;
  /** geo = 瓦壟為真實幾何（近景）；flat = 以法線模擬（遠景） */
  detail: 'geo' | 'flat';
  /** 簷口處由牆面到簷口的出挑長度（水平），用來決定椽子與簷底板範圍 */
  overhang: number;
  /** 正脊（只對雙坡有效） */
  ridge: boolean;
  /** 兩端山面出挑（懸山）；0 表示硬山，屋面止於山牆 */
  gableOverhang: number;
  /** 正脊兩端起翹 */
  ridgeCurl: boolean;
  /** 簷口木作（封簷板、簷底板、椽子）；馬頭牆的小瓦帽不需要 */
  trim: boolean;
}

/** 剖面曲線係數：f(t) = (1+c)t − ct²，c 越大越凹 */
const CURVE = 0.3;

/** 屋面高度：t 為由屋脊（0）到簷口（1） */
function profileY(spec: RoofSpec, t: number): number {
  return spec.rise * (1 - ((1 + CURVE) * t - CURVE * t * t));
}

/** 瓦壟剖面：s ∈ [0,1)，0–0.6 為底瓦凹槽，0.6–1 為蓋瓦凸壟（與 shader 一致） */
function tileHeight(s: number): number {
  return s < 0.6 ? -0.03 * Math.sin((Math.PI * s) / 0.6) : 0.05 * Math.sin((Math.PI * (s - 0.6)) / 0.4);
}

/**
 * 一個週期內的取樣點：凹槽中點、凸壟起點與頂點。只取 4 點（折線），
 * 圓潤感交給頂點法線內插與 shader，三角形數是 8 點版本的一半。
 */
const PERIOD_SAMPLES = [0, 0.3, 0.6, 0.8];


/**
 * 建立屋面、簷口構件、椽子、正脊，加入 batch。
 * m：區域 → 世界矩陣。
 */
export function buildRoof(batch: GeoSink, spec: RoofSpec, m: Matrix4, shade?: VertexShade): void {
  const L = spec.length + spec.gableOverhang * 2;
  const x0 = -L / 2;
  const P = ROOF_TILE_PITCH;
  // 坡面行數依坡長：主屋面約 6 行足以表現內凹曲線，窗罩、牆帽這類小屋面 2 行
  const rows = Math.min(6, Math.max(2, Math.round(spec.run / 0.55)));
  const tileKey = spec.detail === 'geo' ? 'roof' : 'roofFlat';

  // x 取樣：geo 模式依瓦壟週期取樣，flat 模式只需少量
  const xs: number[] = [];
  const ss: number[] = [];
  if (spec.detail === 'geo') {
    for (let k = 0; ; k++) {
      let done = false;
      for (const s of PERIOD_SAMPLES) {
        const x = x0 + (k + s) * P;
        if (x >= x0 + L) {
          done = true;
          break;
        }
        xs.push(x);
        ss.push(s);
      }
      if (done) break;
    }
    xs.push(x0 + L);
    ss.push(((L / P) % 1 + 1) % 1);
  } else {
    const n = Math.max(2, Math.ceil(L / 2));
    for (let i = 0; i <= n; i++) {
      xs.push(x0 + (L * i) / n);
      ss.push(0);
    }
  }

  // 坡面弧長（由簷口起算），供 v 座標
  const arc: number[] = [0];
  for (let j = 1; j <= rows; j++) {
    const ta = 1 - (j - 1) / rows;
    const tb = 1 - j / rows;
    const dz = (ta - tb) * spec.run;
    const dy = profileY(spec, tb) - profileY(spec, ta);
    arc.push((arc[j - 1] ?? 0) + Math.hypot(dz, dy));
  }

  for (let side = 0; side < spec.sides; side++) {
    const local = new Matrix4().makeRotationY(side === 0 ? 0 : Math.PI);
    // 坡面：j = 0 在簷口
    const surf = gridSurface(xs.length - 1, rows, (si, tj, out) => {
      const i = Math.round(si * (xs.length - 1));
      const j = Math.round(tj * rows);
      const t = 1 - j / rows; // 0 = 屋脊、1 = 簷口
      const x = xs[i] ?? 0;
      const z = t * spec.run;
      const y = profileY(spec, t);
      // 坡面法線（剖面切線的垂直）
      const dydz = -spec.rise * ((1 + CURVE) - 2 * CURVE * t) / spec.run;
      const n = new Vector3(0, 1, -dydz).normalize();
      const h = spec.detail === 'geo' ? tileHeight(ss[i] ?? 0) : 0;
      out.set(x, y + n.y * h, z + n.z * h);
      return [x - x0, arc[j] ?? 0];
    });
    // 確保法線朝上：gridSurface 的法線為 du × dv；u 沿 +x、v 往屋脊（-z、+y）→ x × (−z) = +y ✓
    batch.add(tileKey, surf, m.clone().multiply(local), { shade });

    // 簷口厚度帶：瓦面下緣到簷底，正面朝外
    const eaveY = profileY(spec, 1);
    const thick = 0.14;
    const front = new GeoData();
    for (let i = 0; i < xs.length - 1; i++) {
      const xa = xs[i] ?? 0;
      const xb = xs[i + 1] ?? 0;
      const ha = spec.detail === 'geo' ? tileHeight(ss[i] ?? 0) : 0;
      const hb = spec.detail === 'geo' ? tileHeight(ss[i + 1] ?? 0) : 0;
      const a = front.vertex(xa, eaveY - thick, spec.run, 0, 0, 1, 0.12, 0.1);
      const b = front.vertex(xb, eaveY - thick, spec.run, 0, 0, 1, 0.12, 0.1);
      const c = front.vertex(xb, eaveY + hb, spec.run, 0, 0, 1, 0.12, 0.1);
      const d = front.vertex(xa, eaveY + ha, spec.run, 0, 0, 1, 0.12, 0.1);
      front.quad(a, b, c, d);
    }
    batch.add(tileKey, front, m.clone().multiply(local), { shade });

    if (spec.trim) {
    // 簷底板（望板底面，木色），只在出挑範圍
    const tWall = 1 - spec.overhang / spec.run;
    const soffit = gridSurface(1, 4, (si, tj, out) => {
      // tj：0 = 牆面、1 = 簷口
      const tProfile = tWall + (1 - tWall) * tj;
      const x = x0 + si * L;
      out.set(x, profileY(spec, tProfile) - thick, tProfile * spec.run);
      return [x, tProfile * spec.run];
    });
    // 法線要朝下：u 沿 +x、v 往簷口（+z）→ x × z = −y ✓
    batch.add('woodDark', soffit, m.clone().multiply(local), { shade: () => 0.55 });

    // 封簷板
    const fascia = spec.detail === 'geo' ? chamferBox(L, 0.16, 0.05, 0.012) : box(L, 0.16, 0.05);
    batch.add('woodDark', fascia, m.clone().multiply(local).multiply(new Matrix4().makeTranslation(0, eaveY - thick - 0.02, spec.run - 0.02)), { shade: () => 0.7 });

    // 椽子：每 0.3m 一根，由牆面伸到簷口（遠景屋看不到簷下，不起椽）
    if (spec.detail === 'geo' && spec.overhang > 0.2) {
      const zA = spec.run - spec.overhang - 0.1;
      const zB = spec.run - 0.04;
      const yA = profileY(spec, zA / spec.run) - thick - 0.035;
      const yB = profileY(spec, zB / spec.run) - thick - 0.035;
      const len = Math.hypot(zB - zA, yB - yA);
      const pitch = Math.atan2(yA - yB, zB - zA);
      // 椽子只會從簷下仰望，倒角看不出來：用 12 個三角形的方塊
      const rafter = box(0.065, 0.06, len);
      for (let x = x0 + 0.2; x < x0 + L - 0.1; x += 0.3) {
        const r = new Matrix4().makeTranslation(x, (yA + yB) / 2, (zA + zB) / 2).multiply(new Matrix4().makeRotationX(pitch));
        batch.add('woodDark', rafter, m.clone().multiply(local).multiply(r), { shade: () => 0.6 });
      }
    }
    }

    // 瓦當（蓋瓦端頭圓盤）與滴水（底瓦端頭下垂的三角瓦）：只在主屋面與腰簷（有簷口木作者），
    // 牆帽、窗罩太小也太高，省略
    if (spec.detail === 'geo' && spec.trim) {
      const slopeAngle = Math.atan(spec.rise * (1 - CURVE) / spec.run); // 簷口處坡度
      const disc = withConstUV(cylinder(0.058, 0.058, 0.03, 7, true));
      const drip = withConstUV(slab([[-0.085, 0], [0.085, 0], [0, -0.085]], 0.018));
      for (let k = 0; ; k++) {
        const xc = x0 + (k + 0.8) * P;
        const xd = x0 + (k + 0.3) * P;
        if (xd > x0 + L - 0.05) break;
        // 瓦當：圓盤軸向沿坡面朝外
        if (xc < x0 + L - 0.05) {
          const md = new Matrix4()
            .makeTranslation(xc, eaveY + 0.035, spec.run + 0.005)
            .multiply(new Matrix4().makeRotationX(Math.PI / 2 + slopeAngle * 0.6));
          batch.add('roof', disc, m.clone().multiply(local).multiply(md), { shade });
        }
        const mr = new Matrix4()
          .makeTranslation(xd, eaveY - 0.01, spec.run + 0.012)
          .multiply(new Matrix4().makeRotationX(-0.35));
        batch.add('roof', drip, m.clone().multiply(local).multiply(mr), { shade });
      }
    }
  }

  // 正脊：疊瓦脊身 + 兩端起翹（雌毛脊）
  if (spec.sides === 2 && spec.ridge) {
    const ridgeY = spec.rise;
    // 剖面（逆時針，z-y 平面），沿 x 擠出：底寬 0.34、身高 0.3、頂部圓帽
    const prof: [number, number][] = [
      [-0.17, -0.2], [0.17, -0.2], [0.15, 0.22], [0.17, 0.26], [0.12, 0.33], [0, 0.35], [-0.12, 0.33], [-0.17, 0.26], [-0.15, 0.22],
    ];
    // 起翹時脊身兩端各留 0.3m 給翹角；硬山則直抵山牆
    const ridgeLen = spec.ridgeCurl ? L - 0.6 : L;
    const body = extrudeZ(prof, ridgeLen, true, true, true);
    // extrudeZ 沿 z 擠出；轉成沿 x：繞 y 轉 90°
    const mb = new Matrix4().makeTranslation(-ridgeLen / 2, ridgeY, 0).multiply(new Matrix4().makeRotationY(Math.PI / 2));
    // UV：u = 剖面長度、v = 沿脊長度 → shader 的 u 需沿脊，交換
    for (let i = 0; i < body.uv.length; i += 2) {
      const u = body.uv[i] ?? 0;
      body.uv[i] = body.uv[i + 1] ?? 0;
      body.uv[i + 1] = u;
    }
    batch.add('ridge', body, m.clone().multiply(mb), { shade });
    // 兩端起翹：沿曲線往外上翹、逐段收細（硬山馬頭牆的屋脊頂到山牆，不起翹）
    for (const dir of spec.ridgeCurl ? [-1, 1] : []) {
      // 遠景：4 段普通方塊即可看出起翹輪廓
      const fine = spec.detail === 'geo';
      const segs = fine ? 7 : 4;
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs;
        const t1 = (i + 1) / segs;
        const curve = (t: number): Vector3 => new Vector3(dir * ((L - 0.6) / 2 + t * 0.62), ridgeY + 0.15 + t * t * 0.55, 0);
        const p0 = curve(t0);
        const p1 = curve(t1);
        const len = p0.distanceTo(p1);
        const w = 0.3 * (1 - t0 * 0.55);
        const h = 0.36 * (1 - t0 * 0.6);
        const piece = fine ? chamferBox(len + 0.03, h, w, 0.03) : box(len + 0.03, h, w);
        withConstUV(piece, 0.03, 0.1);
        const mid = p0.clone().add(p1).multiplyScalar(0.5);
        const ang = Math.atan2(p1.y - p0.y, Math.abs(p1.x - p0.x)) * dir;
        const mp = new Matrix4().makeTranslation(mid.x, mid.y, 0).multiply(new Matrix4().makeRotationZ(ang));
        batch.add('ridge', piece, m.clone().multiply(mp), { shade });
      }
    }
  }

  // 懸山：山面博風板
  if (spec.gableOverhang > 0) {
    for (const end of [-1, 1]) {
      for (let side = 0; side < spec.sides; side++) {
        const zs = side === 0 ? 1 : -1;
        const segs = 6;
        for (let i = 0; i < segs; i++) {
          const ta = i / segs;
          const tb = (i + 1) / segs;
          const za = ta * spec.run * zs;
          const zb = tb * spec.run * zs;
          const ya = profileY(spec, ta);
          const yb = profileY(spec, tb);
          const len = Math.hypot(zb - za, yb - ya);
          const board = box(0.05, 0.24, len + 0.02);
          const mp = new Matrix4()
            .makeTranslation(end * (L / 2 + 0.025), (ya + yb) / 2 - 0.08, (za + zb) / 2)
            .multiply(new Matrix4().makeRotationX(Math.atan2(ya - yb, Math.abs(zb - za)) * zs));
          batch.add('woodDark', board, m.clone().multiply(mp), { shade: () => 0.75 });
        }
      }
    }
  }
}

/** 屋面在 t（0 屋脊 → 1 簷口）處的高度，供山牆、馬頭牆計算 */
export function roofHeightAt(spec: RoofSpec, t: number): number {
  return profileY(spec, Math.min(1, Math.max(0, t)));
}

/** 讓其他模組也能用同一組數值 */
export const ROOF_CONSTS = { pitch: ROOF_TILE_PITCH, course: ROOF_COURSE, curve: CURVE };
