import {
  type AnimationClip, Box3, Group, type Object3D, Vector3, VectorKeyframeTrack,
} from 'three';
import { PLAYER_TARGET_HEIGHT } from './AnimConfig';

export interface HeroProportionAnchors {
  /** 抵消 chest 非均勻縮放後的配件掛載節點（肩披、腰帶、披風共用） */
  readonly chestAcc: Object3D;
  /** 抵消 hand.r 縮放後的法杖掛載節點 */
  readonly staffMount: Object3D;
  /** 頭部已均勻反向縮放至 0.56，兜帽飾邊直接貼合零變形 */
  readonly headAcc: Object3D;
}

export interface HeroProportionStats {
  readonly standingHeightM: number;
  readonly headHeightM: number;
  readonly headToBodyRatio: number;
  readonly rootScale: number;
  readonly anchors: HeroProportionAnchors;
}

/** 根據子骨本地位置判斷骨骼主軸（X/Y/Z），沿骨長方向拉長、橫截面微收 */
function setBoneAxisScale(
  bone: Object3D,
  child: Object3D | null,
  parentAcc: Vector3,
  targetLen: number,
  targetGirth: number,
): void {
  const dir = child ? child.position : new Vector3(0, 1, 0);
  const ax = Math.abs(dir.x);
  const ay = Math.abs(dir.y);
  const az = Math.abs(dir.z);
  let sx = targetGirth;
  let sy = targetGirth;
  let sz = targetGirth;
  if (ax >= ay && ax >= az) sx = targetLen;
  else if (az >= ax && az >= ay) sz = targetLen;
  else sy = targetLen;
  bone.scale.set(sx / parentAcc.x, sy / parentAcc.y, sz / parentAcc.z);
}

/** 取得某骨相對於模型根節點的累積縮放（不含 model 本身） */
function getAccScale(node: Object3D, stopAt: Object3D, out: Vector3): Vector3 {
  out.set(1, 1, 1);
  let cur: Object3D | null = node;
  while (cur && cur !== stopAt) {
    out.multiply(cur.scale);
    cur = cur.parent;
  }
  out.set(
    Math.abs(out.x) < 1e-4 ? 1 : out.x,
    Math.abs(out.y) < 1e-4 ? 1 : out.y,
    Math.abs(out.z) < 1e-4 ? 1 : out.z,
  );
  return out;
}

/**
 * 載入時一次過重塑 KayKit 法師骨骼至風格化寫實比例（約 6.5 頭身、站高 1.75 m）：
 * - 頭骨抵消父骨縮放並均勻縮至 0.56 倍（兜帽與配件零變形）、頸部微拉長；
 * - 軀幹拉長、肩胸拓寬成成年人比例，上下臂與大小腿拉長，手掌與靴按比例收細；
 * - 同步重映射 KayKit 原始動畫的 position／scale 軌道，確保播放時零每幀重算亦不覆寫比例。
 */
export function applyHeroProportions(
  model: Object3D,
  clips: readonly AnimationClip[],
): HeroProportionStats {
  const restPos = new Map<string, Vector3>();
  const boneScaleMap = new Map<string, Vector3>();
  model.traverse((o) => {
    if (o.name) restPos.set(o.name, o.position.clone());
  });

  const get = (name: string): Object3D | null => model.getObjectByName(name) ?? null;
  const pAcc = new Vector3();

  const hips = get('hips');
  const spine = get('spine');
  const chest = get('chest');
  const neck = get('neck');
  const head = get('head');

  if (hips) hips.scale.set(0.94, 1.02, 0.94);
  if (spine) {
    spine.scale.set(0.98, 1.12, 0.96);
    spine.position.y += 0.06;
  }
  if (chest) {
    chest.scale.set(1.14, 1.10, 1.04);
    chest.position.y += 0.07;
  }
  if (neck) {
    getAccScale(neck.parent ?? model, model, pAcc);
    neck.scale.set(0.86 / pAcc.x, 1.18 / pAcc.y, 0.86 / pAcc.z);
    neck.position.y += 0.03;
  }
  if (head) {
    // 頭骨精準抵消父骨非均勻縮放並均勻縮至 0.56 倍，令頭部與兜帽飾邊零變形
    getAccScale(head.parent ?? model, model, pAcc);
    // 頭維持 0.56：再細（0.42–0.46）兜帽會同膊頭甩開一截（2026-12-09 實測），要連頸骨位置一齊調先可以再縮
    head.scale.set(0.56 / pAcc.x, 0.56 / pAcc.y, 0.56 / pAcc.z);
    head.position.y += neck ? 0.03 : 0.08;
  }

  for (const side of ['l', 'r'] as const) {
    const sign = side === 'l' ? 1 : -1;
    const ua = get(`upperarm.${side}`);
    const la = get(`lowerarm.${side}`);
    const ha = get(`hand.${side}`);
    if (ua) {
      getAccScale(ua.parent ?? model, model, pAcc);
      ua.position.x += sign * 0.045;
      setBoneAxisScale(ua, la, pAcc, 1.36, 0.86);
    }
    if (la) {
      getAccScale(la.parent ?? model, model, pAcc);
      setBoneAxisScale(la, ha, pAcc, 1.36, 0.84);
    }
    if (ha) {
      getAccScale(ha.parent ?? model, model, pAcc);
      ha.scale.set(0.74 / pAcc.x, 0.74 / pAcc.y, 0.74 / pAcc.z);
    }

    const ul = get(`upperleg.${side}`);
    const ll = get(`lowerleg.${side}`);
    const ft = get(`foot.${side}`);
    if (ul) {
      getAccScale(ul.parent ?? model, model, pAcc);
      setBoneAxisScale(ul, ll, pAcc, 1.46, 0.90);
    }
    if (ll) {
      getAccScale(ll.parent ?? model, model, pAcc);
      setBoneAxisScale(ll, ft, pAcc, 1.44, 0.88);
    }
    if (ft) {
      getAccScale(ft.parent ?? model, model, pAcc);
      ft.scale.set(0.82 / pAcc.x, 0.82 / pAcc.y, 0.82 / pAcc.z);
    }
  }

  return finalizeProportions(model, clips, restPos, boneScaleMap);
}

function finalizeProportions(
  model: Object3D,
  clips: readonly AnimationClip[],
  restPos: Map<string, Vector3>,
  boneScaleMap: Map<string, Vector3>,
): HeroProportionStats {
  const get = (name: string): Object3D | null => model.getObjectByName(name) ?? null;
  const hips = get('hips');
  const chest = get('chest') ?? model;
  const head = get('head') ?? chest;
  const handR = get('hand.r') ?? model;
  const footL = get('foot.l');

  // 依腳底相對骨盆的拉長量抬升 hips，令原始待機／跑步腳底仍穩貼 y=0
  model.updateMatrixWorld(true);
  const posDelta = new Map<string, Vector3>();
  if (hips && footL) {
    const preFootY = footL.getWorldPosition(new Vector3()).y;
    const shiftUp = Math.max(0, -preFootY + 0.08);
    if (shiftUp > 0.01) hips.position.y += shiftUp;
  }

  model.traverse((o) => {
    if (!o.name) return;
    boneScaleMap.set(o.name, o.scale.clone());
    const rp = restPos.get(o.name);
    if (rp) {
      const d = o.position.clone().sub(rp);
      if (d.lengthSq() > 1e-8) posDelta.set(o.name, d);
    }
  });

  // 載入時一次過修正現有動畫的 scale／position 軌道，避免 AnimationMixer 覆寫寫實骨骼比例
  retargetClipsForProportions(clips, restPos, posDelta, boneScaleMap);

  // 建立抵消非均勻父骨縮放的配件錨點
  const chestAcc = new Group();
  chestAcc.name = 'heroChestAccAnchor';
  const chestAccScale = getAccScale(chest, model, new Vector3());
  chestAcc.scale.set(1.06 / chestAccScale.x, 1.08 / chestAccScale.y, 1.00 / chestAccScale.z);
  chest.add(chestAcc);

  const staffMount = new Group();
  staffMount.name = 'heroStaffMountAnchor';
  const handAccScale = getAccScale(handR, model, new Vector3());
  // 寫實身形配 1.15 倍加長法杖，握感比例自然且完全唔穿模
  staffMount.scale.set(1.12 / handAccScale.x, 1.12 / handAccScale.y, 1.12 / handAccScale.z);
  handR.add(staffMount);

  // 均勻縮放整個模型使站高精準對齊 PLAYER_TARGET_HEIGHT（1.75 m）
  model.scale.setScalar(1);
  model.position.set(0, 0, 0);
  model.updateMatrixWorld(true);
  const rawBox = new Box3().setFromObject(model);
  const rawHeight = Math.max(0.1, rawBox.max.y - rawBox.min.y);
  const rootScale = PLAYER_TARGET_HEIGHT / rawHeight;
  model.scale.setScalar(rootScale);
  model.position.y = -rawBox.min.y * rootScale;
  model.updateMatrixWorld(true);

  const finalBox = new Box3().setFromObject(model);
  const standingHeightM = Number((finalBox.max.y - finalBox.min.y).toFixed(3));
  const headBaseY = head.getWorldPosition(new Vector3()).y;
  // KayKit 兜帽頂略高於顱頂約 12%，扣減帽尖餘量得出實質頭高並計算頭身比
  const hoodTopH = Math.max(0.16, finalBox.max.y - headBaseY);
  const headHeightM = Number((hoodTopH * 0.88).toFixed(3));
  const headToBodyRatio = Number((standingHeightM / Math.max(0.12, headHeightM)).toFixed(2));

  return {
    standingHeightM,
    headHeightM,
    headToBodyRatio,
    rootScale: Number(rootScale.toFixed(4)),
    anchors: { chestAcc, staffMount, headAcc: head },
  };
}

function retargetClipsForProportions(
  clips: readonly AnimationClip[],
  restPos: Map<string, Vector3>,
  posDelta: Map<string, Vector3>,
  boneScaleMap: Map<string, Vector3>,
): void {
  for (const clip of clips) {
    const kept = [];
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf('.');
      if (dot <= 0) { kept.push(track); continue; }
      const boneName = track.name.slice(0, dot);
      const prop = track.name.slice(dot + 1);
      if (prop === 'scale') {
        // 移除預設 scale 軌道，讓骨骼永久保留載入時套用的寫實縮放（零每幀重算）
        if (boneScaleMap.has(boneName)) continue;
      } else if (prop === 'position' && track instanceof VectorKeyframeTrack) {
        const delta = posDelta.get(boneName);
        const rp = restPos.get(boneName);
        if (delta && rp) {
          const vals = track.values;
          const isHips = boneName === 'hips';
          for (let i = 0; i < vals.length; i += 3) {
            if (isHips) {
              vals[i] = rp.x + (vals[i]! - rp.x) * 1.15 + delta.x;
              vals[i + 1] = rp.y + (vals[i + 1]! - rp.y) * 1.32 + delta.y;
              vals[i + 2] = rp.z + (vals[i + 2]! - rp.z) * 1.15 + delta.z;
            } else {
              vals[i] = vals[i]! + delta.x;
              vals[i + 1] = vals[i + 1]! + delta.y;
              vals[i + 2] = vals[i + 2]! + delta.z;
            }
          }
        }
      }
      kept.push(track);
    }
    clip.tracks = kept;
  }
}
