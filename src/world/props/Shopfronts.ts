import { Quaternion, Vector3 } from 'three';
import type { GeoSink } from '../kit/Geo';
import type { HouseFront } from '../kit/House';
import {
  addAwning, addBannerPole, addCouplets, addDoorInscription, addHangingBoard, addLaundryRack, addPlaque, addWindowPole, frontMatrix, type Garment,
} from '../kit/Signage';
import { mulberry32 } from '../Noise';

/**
 * 店招與生活痕跡的擺放計畫：每間店掛什麼招牌、哪家有酒旗、布篷，哪戶人家貼對聯、晾衣服。
 * 圖集內容見 src/data/signage.json。所有字號、店名均為虛構。
 */

/** 帶識別碼的立面：E0..E5／N0..N4／S0..S4 為廣場三排，F0..F8 為對岸 */
export interface KeyedFront extends HouseFront {
  key: string;
}

export interface SignageColliders {
  cylinders: { center: Vector3; radius: number; halfHeight: number }[];
  boxes: { center: Vector3; half: Vector3; rotation: Quaternion }[];
}

interface ShopSigns {
  /** 匾額（signage.json plaques 的 id） */
  plaque?: string;
  /** 豎招：[右端柱, 左端柱]（boards 的 id） */
  boards?: readonly [string, string?];
  /** 酒旗／茶幌（banners 的 id），立在店面左端 */
  banner?: string;
  /** 攤檔布篷 */
  awning?: boolean;
}

/** 與 Dressing.ts 的 SHOP_KIND 行業一致 */
const SHOP_SIGNS: Readonly<Record<string, ShopSigns>> = {
  E0: { plaque: 'rice', boards: ['rice'], banner: 'rice' },
  E1: { plaque: 'pottery', boards: ['pottery'] },
  E2: { plaque: 'grocery', boards: ['grocery'] },
  E3: { plaque: 'veg', boards: ['veg'], awning: true },
  E4: { plaque: 'cloth', boards: ['cloth'] },
  E5: { plaque: 'wine', boards: ['wine'], banner: 'wine' },
  N1: { plaque: 'pharmacy', boards: ['pharmacy'] },
  N2: { plaque: 'tea', boards: ['tea'], banner: 'tea' },
  N3: { boards: ['tea2'] },
  N4: { boards: ['bulk', 'honest'] },
  S0: { plaque: 'furniture', boards: ['furniture', 'own'] },
  S2: { plaque: 'fruit', boards: ['fruit'], awning: true },
  S4: { boards: ['genuine'] },
};

/** 粉牆人家：對聯款式、門額（石刻）；沒列出的對岸人家由亂數決定 */
const HOMES: Readonly<Record<string, { couplets?: 'a' | 'b'; inscription?: string }>> = {
  N0: { couplets: 'a', inscription: 'stone1' },
  S1: { couplets: 'b' },
  S3: { couplets: 'b', inscription: 'stone2' },
};

/** 晾曬：哪幾扇二樓窗伸出竹竿（窗的序號，由左到右）；對岸人家由亂數決定 */
const PLAZA_LAUNDRY: Readonly<Record<string, readonly number[]>> = {
  S3: [0],
  N4: [1],
  N0: [0],
};

const GARMENTS: readonly Garment[] = ['indigoA', 'indigoB', 'shirtBlue', 'shirtWhite', 'trousersDark', 'trousersGrey', 'towel', 'redCloth'];

const PLAQUE_W = 1.85;
/** 豎招挑木的伸出長度 */
const BOARD_REACH = 0.85;

/**
 * 依計畫在一個立面上加入招牌、旗幟、布篷、對聯與晾衣竿。
 * sink 為該區的佈景批次；碰撞體（竿、架）累加到 out。
 */
export function dressFront(f: KeyedFront, sink: GeoSink, out: SignageColliders): void {
  const rnd = mulberry32(hashKey(f.key));
  const m = frontMatrix(f);
  const left = f.columns[0] ?? -f.width / 2;
  const right = f.columns[f.columns.length - 1] ?? f.width / 2;
  const shop = SHOP_SIGNS[f.key];

  if (f.ground === 'shop' && shop) {
    if (shop.plaque && f.plaque) {
      const w = Math.min(PLAQUE_W, f.plaque.maxH * 4);
      addPlaque(sink, m, shop.plaque, 0, f.plaque.y, f.plaque.v + 0.025, w);
    }
    const yArm = (f.lintelY ?? 2.95) + 0.15;
    const [rightBoard, leftBoard] = shop.boards ?? [];
    if (rightBoard) addHangingBoard(sink, m, rightBoard, right, yArm, BOARD_REACH);
    if (leftBoard) addHangingBoard(sink, m, leftBoard, left, yArm, BOARD_REACH);
    if (shop.banner) {
      // 單層店面竿子矮一些，旗面下緣仍在簷口之上
      const h = f.storeys === 2 ? 6.2 : 5.3;
      const c = addBannerPole(sink, m, shop.banner, left + 0.5, 1.2, h, hashKey(f.key) + 7);
      out.cylinders.push({ center: c, radius: 0.2, halfHeight: h / 2 });
    }
    if (shop.awning) {
      const yWall = (f.lintelY ?? 2.95) - 0.04;
      const posts = addAwning(sink, m, left + 0.35, right - 0.35, yWall, 2.3, 2.35);
      for (const p of posts) out.cylinders.push({ center: p, radius: 0.06, halfHeight: 2.35 / 2 });
    }
  }

  if (f.door) {
    const home = HOMES[f.key] ?? (f.key.startsWith('F') ? farBankHome(rnd) : null);
    if (home?.couplets) addCouplets(sink, m, home.couplets, f.door.w, f.door.h, f.door.lintelV, f.door.leafV);
    if (home?.inscription) addDoorInscription(sink, m, home.inscription, 0, f.door.h + 0.43, 1.2);
  }

  // 二樓窗伸出的晾衣竿
  const chosen = PLAZA_LAUNDRY[f.key] ?? (f.key.startsWith('F') ? f.upperWindows.map((_, i) => i).filter(() => rnd() < 0.6) : []);
  for (const i of chosen) {
    const w = f.upperWindows[i];
    if (!w) continue;
    const items: Garment[] = [];
    const n = 2 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) items.push(GARMENTS[Math.floor(rnd() * GARMENTS.length)] ?? 'towel');
    const dirX = (rnd() - 0.5) * 1.2;
    addWindowPole(sink, m, w.x, w.sill + 0.04, w.v, 2.3 + rnd() * 0.5, dirX, items, hashKey(f.key) + i * 13);
  }

  // 廣場南排一戶在門口架起晾衣架
  if (f.key === 'S3' && f.door) {
    const x0 = f.door.w / 2 + 0.75;
    const r = addLaundryRack(sink, m, x0, x0 + 1.9, 1.35, 1.85, ['indigoA', 'shirtWhite', 'towel'], 913);
    out.boxes.push({ center: r.center, half: r.half, rotation: new Quaternion().setFromRotationMatrix(m) });
  }
}

/** 對岸人家：約七成貼對聯、三成有門額 */
function farBankHome(rnd: () => number): { couplets?: 'a' | 'b'; inscription?: string } {
  const r = rnd();
  const couplets = r < 0.35 ? 'a' : r < 0.7 ? 'b' : undefined;
  const ins = rnd();
  const inscription = ins < 0.18 ? 'stone1' : ins < 0.36 ? 'stone2' : undefined;
  return { couplets, inscription };
}

function hashKey(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return h >>> 0;
}
