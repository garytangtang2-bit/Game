import { BufferAttribute, BufferGeometry, type Object3D, SkinnedMesh } from 'three';

/**
 * 主角長袍下擺：KayKit 原本嘅長袍得到大腿中間，而且下擺只綁盤骨、似一個硬盒，
 * 腳拉長之後由下面伸出兩條長腳，好奇怪（Gary 2026-12-09）。
 *
 * 喺原本金色護甲片下面加一條 A 字長裙（落到小腿）：
 * - 用長袍本身嘅材質，UV 指去貼圖入面長袍紅色同金色嘅位 → 同一個 shader，唔會即場編譯；
 * - 綁同一副骨架：上面跟盤骨，越落越多跟同側大腿（最多 35%），跑步時會跟腳擺，腳唔會穿出嚟；
 * - 雙層（外層＋略細內層），由下面望上去唔會見到空洞。
 */

/** 貼圖（256×256）入面長袍深紅色、金邊嘅 UV（逐像素讀貼圖揀出：RGB 96,16,16 同 219,186,98） */
const RED_UV: readonly [number, number] = [0.047, 0.363];
const GOLD_UV: readonly [number, number] = [0.4337, 0.1035];

/** 以下全部係 Body 網格綁定空間嘅比例（高度用 Body 網格高度做單位） */
const TOP_T = 0.05; // 裙頭：原本下擺底以上 5%，收喺金片入面
const LENGTH = 0.39; // 裙長：Body 高 × 0.39（待機約 0.4 m）
const RADIUS_X = 0.33; // 左右半徑：Body 高 × 0.33
const RADIUS_Z = 0.3; // 前後半徑
const CENTER_Z = -0.025;
const FLARE = 1.35; // 下擺散開倍數（A 字）
const LEG_WEIGHT = 0.35; // 下擺跟大腿嘅最大權重
const SEGMENTS = 28;

export function addHeroRobeSkirt(model: Object3D): SkinnedMesh | null {
  let body: SkinnedMesh | null = null;
  model.traverse((o) => {
    const sm = o as SkinnedMesh;
    if (!body && sm.isSkinnedMesh && /body/i.test(sm.name)) body = sm;
  });
  if (!body) return null;
  const src: SkinnedMesh = body;
  const names = src.skeleton.bones.map((b) => b.name);
  const iH = names.indexOf('hips');
  const iL = names.indexOf('upperlegl');
  const iR = names.indexOf('upperlegr');
  if (iH < 0 || iL < 0 || iR < 0) return null;

  src.geometry.computeBoundingBox();
  const bb = src.geometry.boundingBox;
  if (!bb) return null;
  const span = bb.max.y - bb.min.y;
  const yTop = bb.min.y + TOP_T * span;
  const len = LENGTH * span;

  // 行：[深度 0..1, UV]；0.9 重複一次令紅金分界清楚，唔會漸變
  const rows: readonly [number, readonly [number, number]][] = [
    [0, RED_UV], [0.25, RED_UV], [0.5, RED_UV], [0.75, RED_UV], [0.9, RED_UV], [0.9, GOLD_UV], [1, GOLD_UV],
  ];
  const pos: number[] = [];
  const uvs: number[] = [];
  const skinIdx: number[] = [];
  const skinW: number[] = [];
  const index: number[] = [];

  for (const inner of [false, true]) {
    const base = pos.length / 3;
    const shrink = inner ? 0.985 : 1;
    for (const [d, uv] of rows) {
      const y = yTop - d * len;
      const k = (1 + (FLARE - 1) * d) * shrink;
      for (let s = 0; s <= SEGMENTS; s++) {
        const a = (s / SEGMENTS) * Math.PI * 2;
        pos.push(Math.sin(a) * RADIUS_X * span * k, y, CENTER_Z * span + Math.cos(a) * RADIUS_Z * span * k);
        uvs.push(uv[0], uv[1]);
        // 左邊（+X）跟左大腿、右邊跟右大腿，正中前後兩邊各少少；越落越多
        const side = Math.max(-1, Math.min(1, Math.sin(a) * 1.25));
        const wl = LEG_WEIGHT * d * Math.max(0, (side + 0.2) / 1.2);
        const wr = LEG_WEIGHT * d * Math.max(0, (-side + 0.2) / 1.2);
        skinIdx.push(iH, iL, iR, 0);
        skinW.push(1 - wl - wr, wl, wr, 0);
      }
    }
    for (let r = 0; r < rows.length - 1; r++) {
      if (rows[r]![0] === rows[r + 1]![0]) continue;
      for (let s = 0; s < SEGMENTS; s++) {
        const a = base + r * (SEGMENTS + 1) + s;
        const b = a + 1;
        const c = a + SEGMENTS + 1;
        const e = c + 1;
        if (inner) index.push(a, b, c, b, e, c);
        else index.push(a, c, b, b, c, e);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(skinIdx), 4));
  geo.setAttribute('skinWeight', new BufferAttribute(new Float32Array(skinW), 4));
  geo.setIndex(index);
  geo.computeVertexNormals();

  const skirt = new SkinnedMesh(geo, src.material);
  skirt.name = 'HeroRobeSkirt';
  skirt.castShadow = src.castShadow;
  skirt.receiveShadow = src.receiveShadow;
  // 蒙皮後實際位置會隨骨骼移動，綁定姿勢嘅包圍盒唔準，唔做視錐剔除
  skirt.frustumCulled = false;
  skirt.position.copy(src.position);
  skirt.quaternion.copy(src.quaternion);
  skirt.scale.copy(src.scale);
  src.parent?.add(skirt);
  skirt.bind(src.skeleton, src.bindMatrix);
  return skirt;
}
