import { Vector3 } from 'three';
import type { HouseFront } from '../kit/House';
import { mulberry32 } from '../Noise';
import type { PropLibrary, PropName } from './PropLibrary';
import { PropSet } from './PropSet';

/** 廣場周邊的一間房屋正面（由關卡在建屋時記錄） */
export interface PlazaFront extends HouseFront {
  row: 'E' | 'N' | 'S';
  index: number;
}

/**
 * 廣場佈景：故事是「黃昏收市」——
 *  北面茶館還有客人（茶桌、矮凳、茶具）；東面陶器舖把貨擺到門外、菜檔剩下半籃番薯洋蔥；
 *  南面果檔有荔枝石榴；傢俬舖門口擺着待售的太師椅；橋頭牆邊靠着木梯、竹掃帚、木桶。
 * 所有擺放都貼着店面（離牆 0.5–2.2m），廣場中央留給戰鬥。
 */
export function dressPlaza(lib: PropLibrary, fronts: readonly PlazaFront[], props: PropSet): void {
  const rnd = mulberry32(2024);
  const jitter = (a: number): number => (rnd() - 0.5) * 2 * a;
  const find = (row: PlazaFront['row'], index: number): PlazaFront | undefined => fronts.find((f) => f.row === row && f.index === index);

  /** 店面座標 → 世界：u 沿立面（中點為 0），v 往外 */
  const at = (f: HouseFront, u: number, v: number): Vector3 => f.origin.clone().addScaledVector(f.along, u).addScaledVector(f.out, v);
  /** 面向店外的朝向（模型 +Z 朝 out） */
  const facing = (f: HouseFront): number => Math.atan2(f.out.x, f.out.z);
  const top = (name: PropName, scale = 1): number => PropSet.topOf(lib, name, scale);
  const size = (name: PropName): Vector3 => lib[name].bounds.getSize(new Vector3());

  const place = (name: PropName, p: Vector3, rotY: number, scale = 1, tilt: readonly [number, number] = [0, 0]): void => {
    props.add(name, p.x, p.y, p.z, rotY, scale, tilt);
  };

  /** 籃、碗裏的一層農產品：只擺看得見的頂層，中央略隆起像一堆 */
  const heap = (item: PropName, center: Vector3, radius: number, surfaceY: number, count: number): void => {
    const s = size(item);
    const itemR = Math.max(s.x, s.z) / 2;
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * Math.max(0, radius - itemR * 0.6);
      const dome = 1 - (d / Math.max(radius, 1e-3)) ** 2;
      const y = surfaceY - s.y * 0.35 + dome * s.y * 0.6 + rnd() * s.y * 0.15;
      place(item, new Vector3(center.x + Math.cos(a) * d, y, center.z + Math.sin(a) * d), rnd() * Math.PI * 2, 0.92 + rnd() * 0.16, [jitter(0.5), jitter(0.5)]);
    }
  };

  /** 籃子 + 裏面的農產品（攤檔的竹籮比原檔的小籃大，預設放大 1.5 倍） */
  const basketOf = (basket: PropName, item: PropName, p: Vector3, count: number, scale = 1.5): void => {
    place(basket, p, rnd() * Math.PI * 2, scale);
    const s = size(basket).multiplyScalar(scale);
    const r = Math.min(s.x, s.z) / 2 * 0.72;
    heap(item, p, r, p.y + s.y * 0.82, count);
  };

  // ── 北面茶館（北排第 3 間）：三張茶桌、矮凳圍坐、桌上茶具 ──
  const tea = find('N', 2);
  if (tea && tea.ground === 'shop') {
    const yaw = facing(tea);
    for (const [k, u] of [-2.7, 0, 2.7].entries()) {
      const c = at(tea, u + jitter(0.2), 1.7 + jitter(0.25));
      const ry = yaw + jitter(0.25);
      place('teaTable', c, ry);
      const tt = top('teaTable');
      place('teaSet', new Vector3(c.x + jitter(0.06), tt, c.z + jitter(0.06)), ry + jitter(0.4), 0.55);
      // 四張矮凳；客人剛走，位置有點亂
      for (let j = 0; j < 4; j++) {
        if (k === 2 && j === 3) continue;
        const a = ry + (j * Math.PI) / 2 + jitter(0.35);
        const d = 0.72 + rnd() * 0.18;
        place('stool', new Vector3(c.x + Math.sin(a) * d, 0, c.z + Math.cos(a) * d), a + jitter(0.4));
      }
    }
    // 門口兩盆蕨
    for (const s of [-1, 1]) {
      const p = at(tea, s * (tea.width / 2 - 0.55), 0.55);
      place('clayPot', p, rnd() * 6, 1.25);
      place('fernSmall', new Vector3(p.x, top('clayPot', 1.25) - 0.04, p.z), rnd() * 6, 0.9);
    }
    place('broom', at(tea, tea.width / 2 - 1.3, 0.28), yaw + Math.PI / 2, 1, [-0.18, 0]);
  }

  // ── 東面陶器舖（東排第 2 間）：貨架 + 門外一地陶瓶、酒罈 ──
  const pottery = find('E', 1);
  if (pottery) {
    // 陶盆兩列
    for (let i = 0; i < 5; i++) place('pot', at(pottery, -0.9 + i * 0.45 + jitter(0.05), 1.25 + jitter(0.06)), rnd() * 6, 1.15 + jitter(0.06));
    for (let i = 0; i < 4; i++) place('pot', at(pottery, -0.7 + i * 0.45 + jitter(0.05), 1.75 + jitter(0.06)), rnd() * 6, 1.05 + jitter(0.06));
    const vases: PropName[] = ['vase1', 'vase2', 'vase3', 'vase4', 'vaseAntique', 'clayPot'];
    for (let i = 0; i < 14; i++) {
      const name = vases[i % vases.length] ?? 'vase1';
      const u = (i % 2 === 0 ? -1 : 1) * (1.4 + rnd() * 2.2);
      place(name, at(pottery, u, 1.1 + rnd() * 1.0), rnd() * 6, 0.9 + rnd() * 0.25);
    }
  }

  // ── 東面菜檔（東排第 4 間）：兩張攤檔、籃裏番薯洋蔥雪梨、木箱疊放 ──
  const veg = find('E', 3);
  if (veg) {
    const yaw = facing(veg);
    const tt = top('stallTable');
    const tables: [number, PropName, PropName][] = [[-1.4, 'sweetPotato', 'onion'], [1.4, 'pear', 'onion']];
    for (const [u, a, b] of tables) {
      const c = at(veg, u, 1.5);
      place('stallTable', c, yaw + jitter(0.06));
      const side = veg.along.clone().multiplyScalar(0.33);
      basketOf('basket1', a, c.clone().add(side).setY(tt), 22);
      basketOf('basket2', b, c.clone().sub(side).setY(tt), 18);
    }
    // 木箱：兩個疊起 + 一個打開放地上
    const cs = size('crate1');
    const c0 = at(veg, veg.width / 2 - 0.8, 1.0);
    place('crate1', c0, yaw + jitter(0.1));
    place('crate2', new Vector3(c0.x, cs.y, c0.z), yaw + jitter(0.25));
    const c1 = at(veg, -veg.width / 2 + 0.9, 1.1);
    place('crate2', c1, yaw + 0.6);
    heap('onion', c1, Math.min(cs.x, cs.z) * 0.38, size('crate2').y * 0.85, 12);
    place('bucket1', at(veg, -0.1, 2.3), rnd() * 6);
  }

  // ── 南面果檔（南排第 3 間）：荔枝、石榴、碗裏雪梨 ──
  const fruit = find('S', 2);
  if (fruit) {
    const yaw = facing(fruit);
    const tt = top('stallTable');
    const c = at(fruit, 0.6, 1.4);
    place('stallTable', c, yaw);
    const side = fruit.along.clone().multiplyScalar(0.34);
    basketOf('basket2', 'lychee', c.clone().add(side).setY(tt), 40);
    basketOf('basket1', 'pomegranate', c.clone().sub(side).setY(tt), 14);
    const b = at(fruit, -1.6, 1.0);
    place('crate1', b, yaw + 0.3);
    const bowlP = new Vector3(b.x, size('crate1').y, b.z);
    place('bowl', bowlP, rnd() * 6, 1.3);
    heap('pear', bowlP, size('bowl').x * 0.5, bowlP.y + size('bowl').y * 1.1, 5);
    place('stoolWood', at(fruit, 2.4, 0.9), yaw + 2.4);
  }

  // ── 南面傢俬舖（南排第 1 間）：門外擺着待售的太師椅、斗櫃、條案 ──
  const furn = find('S', 0);
  if (furn) {
    const yaw = facing(furn);
    place('armchair', at(furn, -1.6, 1.1), yaw + 0.25);
    place('armchair', at(furn, -0.4, 1.25), yaw - 0.2);
    place('consoleTable', at(furn, 1.6, 0.75), yaw);
    place('vaseAntique', new Vector3().copy(at(furn, 1.25, 0.75)).setY(top('consoleTable')), rnd() * 6);
    place('commode', at(furn, 2.9, 0.65), yaw - 0.1);
    place('screen', at(furn, -furn.width / 2 + 0.8, 0.6), yaw + 0.5);
  }

  // ── 酒舖（東排第 6 間）：門外酒罈與長凳 ──
  const wine = find('E', 5);
  if (wine) {
    const yaw = facing(wine);
    for (let i = 0; i < 6; i++) place('pot', at(wine, -1.8 + (i % 3) * 0.48, 0.7 + Math.floor(i / 3) * 0.5 + jitter(0.05)), rnd() * 6, 1.2);
    place('stoolWood', at(wine, 1.0, 1.0), yaw + 1.57);
    place('bucket2', at(wine, 2.0, 0.6), rnd() * 6);
  }

  // ── 北排第 1 間（粉牆民居，橋頭旁）：靠牆木梯、木箱、木桶、牆腳小灌木 ──
  const corner = find('N', 0);
  if (corner) {
    const yaw = facing(corner);
    place('ladder', at(corner, 1.6, 0.42), yaw + Math.PI, 1, [-0.28, 0]);
    place('crate1', at(corner, -1.8, 0.6), yaw + 0.2);
    place('crate2', at(corner, -1.1, 0.75), yaw - 0.35);
    place('bucket2', at(corner, -0.3, 0.5), rnd() * 6);
    for (const u of [-3.2, 2.9]) place('fern', at(corner, u, 0.4), rnd() * 6, 0.7 + rnd() * 0.2);
  }

  dressInteriors(lib, fronts, props, rnd);

  // ── 其餘粉牆民居門口：盆栽與蕨叢 ──
  for (const f of fronts) {
    if (f.ground !== 'wall' || (f.row === 'N' && f.index === 0)) continue;
    for (const s of [-1, 1]) {
      if (rnd() < 0.35) continue;
      const p = at(f, s * (1.4 + rnd() * 1.2), 0.45);
      if (rnd() < 0.5) {
        place('clayPot', p, rnd() * 6, 1.2);
        place('fernSmall', new Vector3(p.x, top('clayPot', 1.2) - 0.04, p.z), rnd() * 6, 0.85);
      } else {
        place('fern', p, rnd() * 6, 0.6 + rnd() * 0.25);
      }
    }
  }
}

/** 廣場各店的行業（決定店內陳設）；沒列出的開店房屋用一般雜貨 */
type ShopKind = 'tea' | 'pottery' | 'veg' | 'fruit' | 'furniture' | 'wine' | 'rice' | 'cloth' | 'pharmacy' | 'grocery';
const SHOP_KIND: Readonly<Record<string, ShopKind>> = {
  E0: 'rice', E1: 'pottery', E2: 'grocery', E3: 'veg', E4: 'cloth', E5: 'wine',
  N1: 'pharmacy', N2: 'tea', N3: 'tea', N4: 'grocery',
  S0: 'furniture', S2: 'fruit', S4: 'grocery',
};

/**
 * 店內陳設：卸下門板的開間裏，按行業擺道具（油燈照明材質）。
 * 店內座標：s 沿開間 0..1（ua→ub）、d 由後牆往外的距離（公尺）。避開櫃台。
 */
function dressInteriors(lib: PropLibrary, fronts: readonly PlazaFront[], props: PropSet, rnd: () => number): void {
  const size = (name: PropName): Vector3 => lib[name].bounds.getSize(new Vector3());
  for (const f of fronts) {
    if (f.ground !== 'shop') continue;
    const kind = SHOP_KIND[`${f.row}${f.index}`] ?? 'grocery';
    const yaw = Math.atan2(f.out.x, f.out.z);
    for (const bay of f.openBays) {
      const w = bay.ub - bay.ua;
      const vBack = bay.vOpen - bay.depth;
      const room = bay.top - bay.floorY;
      /** 店內一點 → 世界（y = 店內地面 + dy） */
      const P = (u: number, v: number, dy = 0): Vector3 => f.origin.clone().addScaledVector(f.along, u).addScaledVector(f.out, v).setY(f.origin.y + bay.floorY + dy);
      const blocked = (u: number, v: number, r: number): boolean => {
        const c = bay.counter;
        return !!c && u > c[0] - r && u < c[1] + r && v > c[2] - r && v < c[3] + r;
      };
      const put = (name: PropName, u: number, v: number, rotY: number, scale = 1, dy = 0): boolean => {
        const sz = size(name).multiplyScalar(scale);
        if (blocked(u, v, Math.max(sz.x, sz.z) * 0.5)) return false;
        const p = P(u, v, dy);
        props.add(name, p.x, p.y, p.z, rotY, scale, [0, 0], true);
        return true;
      };
      /** 靠後牆：深度方向貼牆 */
      const atBack = (name: PropName, s: number, scale = 1, extraYaw = 0): void => {
        const sz = size(name).multiplyScalar(scale);
        const deep = Math.abs(Math.sin(extraYaw)) > 0.5 ? sz.x : sz.z;
        put(name, bay.ua + 0.1 + s * (w - 0.2), vBack + deep / 2 + 0.05, yaw + extraYaw, scale);
      };
      /** 高度放得進店內的縮放 */
      const fit = (name: PropName, want = 1): number => Math.min(want, (room - 0.12) / size(name).y);
      // 櫃台上：檯面高 1.05
      const counterTop = (name: PropName, k: number, scale = 1): void => {
        const c = bay.counter;
        if (!c) return;
        const p = P(c[0] + 0.2 + k * (c[1] - c[0] - 0.4), (c[2] + c[3]) / 2 + (rnd() - 0.5) * 0.15, 1.05);
        props.add(name, p.x, p.y, p.z, rnd() * 6, scale, [0, 0], true);
      };
      const free = (): number => {
        // 櫃台以外那一側的 s（0..1）
        const c = bay.counter;
        if (!c) return 0.5;
        return (c[0] + c[1]) / 2 < (bay.ua + bay.ub) / 2 ? 0.72 : 0.28;
      };
      const fs = free();
      switch (kind) {
        case 'tea': {
          atBack('cabinet', fs, fit('cabinet', 0.72));
          const tu = bay.ua + fs * w + (fs > 0.5 ? -0.9 : 0.9);
          if (put('teaTable', tu, vBack + 1.4, yaw + rnd() * 0.5)) {
            props.add('teaSet', ...P(tu, vBack + 1.4, size('teaTable').y).toArray(), rnd() * 6, 0.5, [0, 0], true);
            for (let j = 0; j < 3; j++) {
              const a = yaw + j * 2.1 + rnd() * 0.4;
              put('stool', tu + Math.sin(a) * 0.75, vBack + 1.4 + Math.cos(a) * 0.75, a);
            }
          }
          counterTop('vase2', 0.1, 0.8);
          counterTop('bowl', 0.6, 1.2);
          break;
        }
        case 'pottery': {
          atBack('displayShelf', 0.15, 1, Math.PI / 2);
          atBack('displayShelf', 0.85, 1, Math.PI / 2);
          const vases: PropName[] = ['vase1', 'vase2', 'vase3', 'vase4', 'vaseAntique'];
          for (let i = 0; i < 7; i++) put(vases[i % vases.length] ?? 'vase1', bay.ua + 0.4 + (i / 6) * (w - 0.8), vBack + 0.9 + rnd() * 0.5, rnd() * 6, 0.95 + rnd() * 0.2);
          for (let k = 0; k < 3; k++) counterTop(vases[(k + 2) % vases.length] ?? 'vase1', k / 2, 0.8);
          break;
        }
        case 'veg':
        case 'fruit': {
          const item: PropName = kind === 'veg' ? 'sweetPotato' : 'pomegranate';
          put('crate1', bay.ua + 0.55, vBack + 0.3, yaw + 0.05);
          put('crate1', bay.ua + 0.55, vBack + 0.3, yaw - 0.04, 1, size('crate1').y);
          put('crate2', bay.ub - 0.45, vBack + 0.65, yaw + Math.PI / 2 + 0.1);
          for (let i = 0; i < 3; i++) {
            const u = bay.ua + 0.9 + i * 0.5;
            if (put('basket2', u, vBack + 1.25, rnd() * 6)) {
              for (let k = 0; k < 6; k++) {
                const p = P(u + (rnd() - 0.5) * 0.18, vBack + 1.25 + (rnd() - 0.5) * 0.12, size('basket2').y * 0.7);
                props.add(item, p.x, p.y, p.z, rnd() * 6, 1, [rnd() - 0.5, rnd() - 0.5], true);
              }
            }
          }
          put('bucket1', bay.ub - 0.5, vBack + 1.5, rnd() * 6);
          break;
        }
        case 'furniture': {
          atBack('cabinet', 0.18, fit('cabinet', 0.72));
          atBack('commode', 0.7, 1);
          put('armchair', bay.ua + fs * w, vBack + 1.5, yaw + 0.3 * (rnd() - 0.5));
          put('screen', bay.ua + 0.5, vBack + 1.4, yaw + 0.6);
          break;
        }
        case 'wine': {
          for (let i = 0; i < 4; i++) put('pot', bay.ua + 0.45 + i * 0.7, vBack + 0.35, rnd() * 6, 1);
          for (let i = 0; i < 3; i++) put('pot', bay.ua + 0.8 + i * 0.7, vBack + 0.35, rnd() * 6, 0.95, size('pot').y);
          for (let i = 0; i < 4; i++) put('vaseAntique', bay.ua + 0.5 + i * 0.55, vBack + 1.2 + rnd() * 0.3, rnd() * 6, 1.1);
          counterTop('bowl', 0.3, 1.3);
          counterTop('vase4', 0.8, 0.9);
          break;
        }
        case 'rice': {
          for (let i = 0; i < 3; i++) put('bucket2', bay.ua + 0.5 + i * 0.7, vBack + 0.4, rnd() * 6, 1);
          put('crate2', bay.ub - 0.4, vBack + 0.7, yaw + Math.PI / 2);
          put('crate1', bay.ua + 0.6, vBack + 1.3, yaw + 0.2);
          put('basket1', bay.ua + 1.4, vBack + 1.35, rnd() * 6, 1.3);
          break;
        }
        case 'cloth': {
          atBack('cabinet', 0.2, fit('cabinet', 0.72));
          atBack('cabinet', 0.8, fit('cabinet', 0.72));
          put('consoleTable', bay.ua + fs * w, vBack + 1.3, yaw);
          break;
        }
        case 'pharmacy': {
          atBack('cabinet', 0.15, fit('cabinet', 0.72));
          atBack('cabinet', 0.5, fit('cabinet', 0.72));
          atBack('cabinet', 0.85, fit('cabinet', 0.72));
          for (let k = 0; k < 4; k++) counterTop(k % 2 ? 'vase3' : 'vase2', k / 3, 0.7);
          break;
        }
        case 'grocery': {
          atBack('displayShelf', 0.2, 1, Math.PI / 2);
          put('crate2', bay.ub - 0.4, vBack + 0.7, yaw + Math.PI / 2 + 0.05);
          put('basket1', bay.ua + 1.1, vBack + 1.2, rnd() * 6, 1.2);
          put('bucket1', bay.ua + 1.7, vBack + 1.0, rnd() * 6);
          put('clayPot', bay.ua + 0.6, vBack + 1.5, rnd() * 6, 1.3);
          counterTop('bowl', 0.5, 1.2);
          break;
        }
      }
    }
  }
}
