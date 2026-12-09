import {
  type AnimationClip, AnimationMixer, Box3, Quaternion, Group, type Object3D, type SkinnedMesh, Vector3, VectorKeyframeTrack,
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
/** 新頭部比例：細個頭令頭身比由 4.4 提升（兜帽下緣同步降低，唔會甩開） */
const HEAD_SCALE = 0.44;

/**
 * KayKit 原本係極端 Q 版：盤骨到頭頂約 1.7 單位，盤骨到腳踭只有 0.38，露出嘅腳得身高 14%。
 * 腳拉長、身軀壓短，令比例接近真人（Gary 2026-12-09：「個人物睇落好奇怪」）
 */
const LEG_LEN = 2.3;
const LEG_GIRTH = 0.96;
const TORSO_Y = 0.76;
/**
 * 待機姿勢連兜帽尖嘅目標實高（m）。rest pose 同待機差好遠（待機實測高 1.5 倍），
 * 所以最終高度用 Idle 動畫第一格量，唔用 rest pose
 */
const IDLE_TARGET_HEIGHT = 2.05;

/** 兜帽下緣蓋過膊頭頂嘅比例（兜帽高 × 0.16） */
const HOOD_OVERLAP = -0.04;

/**
 * 蒙皮網格喺目前骨骼姿勢下嘅模型空間高度範圍。
 * 用 SkinnedMesh.getVertexPosition 計蒙皮後位置，唔受原始綁定座標軸影響。
 */
function meshExtentY(model: Object3D, mesh: SkinnedMesh): { min: number; max: number } {
  model.updateMatrixWorld(true);
  const pos = mesh.geometry.getAttribute('position');
  const v = new Vector3();
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, v);
    mesh.localToWorld(v);
    model.worldToLocal(v);
    if (v.y < min) min = v.y;
    if (v.y > max) max = v.y;
  }
  return { min, max };
}

function findMeshByName(model: Object3D, re: RegExp): SkinnedMesh | null {
  let found: SkinnedMesh | null = null;
  model.traverse((o) => {
    const sm = o as SkinnedMesh;
    if (!found && sm.isSkinnedMesh && re.test(sm.name)) found = sm;
  });
  return found;
}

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
 * 載入時一次過重塑 KayKit 法師骨骼至風格化寫實比例（約 6 頭身、待機連兜帽實高 2.05 m）：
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

  // 注意：three.js 載入 glTF 會刪走骨骼名入面嘅「.」（upperleg.l → upperlegl），要用冇「.」嘅名先搵到。
  // 手臂（upperarm.l 等）仍然係舊名、冇生效，係刻意保留：KayKit 手臂長度配新身形已經合理
  const get = (name: string): Object3D | null => model.getObjectByName(name) ?? null;
  const pAcc = new Vector3();

  const hips = get('hips');
  const spine = get('spine');
  const chest = get('chest');
  const neck = get('neck');
  const head = get('head');

  if (hips) hips.scale.set(0.94, 1.02, 0.94);
  if (spine) {
    spine.scale.set(0.98, 1.12 * TORSO_Y, 0.96);
    spine.position.y += 0.06;
  }
  if (chest) {
    chest.scale.set(1.14, 1.10 * TORSO_Y, 1.04);
    chest.position.y += 0.07;
  }
  if (neck) {
    getAccScale(neck.parent ?? model, model, pAcc);
    neck.scale.set(0.86 / pAcc.x, 1.18 / pAcc.y, 0.86 / pAcc.z);
    neck.position.y += 0.03;
  }
  if (head) {
    // 頭骨精準抵消父骨非均勻縮放並均勻縮至 HEAD_SCALE 倍，令頭部與兜帽飾邊零變形
    getAccScale(head.parent ?? model, model, pAcc);
    head.scale.set(HEAD_SCALE / pAcc.x, HEAD_SCALE / pAcc.y, HEAD_SCALE / pAcc.z);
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

    // 腳：用 three.js 刪咗「.」之後嘅真骨骼名。大腿沿骨長（本地 Y）拉長 LEG_LEN，小腿承繼同一縮放，
    // 腳掌反向抵消，靴唔會變長；長袍下擺跟大腿一齊落，露出嘅褲腳由 14% 身高增至約 34%
    const ul = get(`upperleg${side}`);
    const ft = get(`foot${side}`);
    if (ul) ul.scale.set(LEG_GIRTH, LEG_LEN, LEG_GIRTH);
    if (ft) ft.scale.set(1 / LEG_GIRTH, 1 / LEG_LEN, 1 / LEG_GIRTH);
  }

  // 兜帽成個綁喺頭骨，頭縮細、身拉長之後兜帽下緣會同膊頭甩開（實測甩開 0.45 m）。
  // 手腳處理完先量：身體網格頂（膊頭）同兜帽上下緣，頭骨沿模型向上軸移動，
  // 令兜帽下緣落到膊頭頂之下「兜帽高 × HOOD_OVERLAP」，蓋住頸位
  const hood = findMeshByName(model, /head/i);
  const body = findMeshByName(model, /body/i);
  if (head?.parent && hood && body) {
    const bodyTop = meshExtentY(model, body).max;
    const hoodExt = meshExtentY(model, hood);
    const target = bodyTop - (hoodExt.max - hoodExt.min) * HOOD_OVERLAP;
    const shift = target - hoodExt.min;
    if (Number.isFinite(shift)) {
      const wp = head.getWorldPosition(new Vector3());
      model.worldToLocal(wp);
      wp.y += shift;
      model.localToWorld(wp);
      head.position.copy(head.parent.worldToLocal(wp));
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
  // 注意：three.js 載入 glTF 會刪走骨骼名入面嘅「.」（upperleg.l → upperlegl），要用冇「.」嘅名先搵到。
  // 手臂（upperarm.l 等）仍然係舊名、冇生效，係刻意保留：KayKit 手臂長度配新身形已經合理
  const get = (name: string): Object3D | null => model.getObjectByName(name) ?? null;
  const hips = get('hips');
  const chest = get('chest') ?? model;
  const head = get('head') ?? chest;
  const handR = get('hand.r') ?? model;
  const footL = get('footl');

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
  // 身形拉長變瘦之後，披風、肩飾同腰帶收窄（1.06 → 0.92），唔再似一塊闊板
  chestAcc.scale.set(0.92 / chestAccScale.x, 1.04 / chestAccScale.y, 1.00 / chestAccScale.z);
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
  // precise＝true：逐頂點計蒙皮後位置（預設用快取包圍盒，骨骼改完唔會更新，會量錯高度）
  const rawBox = new Box3().setFromObject(model, true);
  const rawHeight = Math.max(0.1, rawBox.max.y - rawBox.min.y);
  const rootScale = PLAYER_TARGET_HEIGHT / rawHeight;
  model.scale.setScalar(rootScale);
  model.position.y = -rawBox.min.y * rootScale;
  model.updateMatrixWorld(true);

  // rest pose 腳底貼地唔代表待機貼地（實測待機腳底離地 7 cm）：
  // 用 Idle 動畫第一格量蒙皮後最低點，再將模型落返地面；之後正式 mixer 會接手骨骼姿勢
  const idleClip = clips.find((c) => c.name === 'Idle');
  if (idleClip) {
    // 探針會改骨骼姿勢；正式 mixer 綁定時會將當時姿勢存做「原始狀態」，所以量完要逐骨還原
    const saved: [Object3D, Vector3, Quaternion, Vector3][] = [];
    model.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
    const probe = new AnimationMixer(model);
    probe.clipAction(idleClip).play();
    probe.update(0);
    model.updateMatrixWorld(true);
    // 仲未掛上場景時 world 就係 model 父空間
    const toParent = (v: Vector3): Vector3 => (model.parent ? model.parent.worldToLocal(v) : v);
    let idleBox = new Box3().setFromObject(model, true);
    const idleH = toParent(idleBox.max.clone()).y - toParent(idleBox.min.clone()).y;
    if (Number.isFinite(idleH) && idleH > 0.1) {
      model.scale.multiplyScalar(IDLE_TARGET_HEIGHT / idleH);
      model.updateMatrixWorld(true);
      idleBox = new Box3().setFromObject(model, true);
    }
    const bottomLocal = toParent(idleBox.min.clone()).y;
    if (Number.isFinite(bottomLocal)) model.position.y -= bottomLocal;
    probe.stopAllAction();
    probe.uncacheRoot(model);
    for (const [o, p, q, sc] of saved) {
      if (o === model) continue; // 模型本身只保留剛剛修正嘅 position.y
      o.position.copy(p);
      o.quaternion.copy(q);
      o.scale.copy(sc);
    }
    model.updateMatrixWorld(true);
  }

  const finalBox = new Box3().setFromObject(model, true);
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
    rootScale: Number(model.scale.x.toFixed(4)),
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
      } else if (prop === 'position' && boneName === 'head') {
        // KayKit 動畫嘅頭骨平移同模型 rest pose 唔一致：待機時會將頭推高約 0.37（模型單位），
        // 令兜帽同衣領甩開一大截。頭部擺動靠旋轉軌道已經足夠，移除平移軌道，頭固定喺載入時擺好嘅位置
        continue;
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
