import {
  AnimationClip, Euler, type KeyframeTrack, type Object3D,
  Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack,
} from 'three';
import type { CastKind } from '../AnimConfig';

/** 角色空間單骨歐拉角增量（度：pitch X、yaw Y、roll Z，YXZ 順序） */
export type Deg3 = readonly [pitch: number, yaw: number, roll: number];

/** 單一關鍵幀定義（時間比例 0..1、各骨角度增量、可選 hips 本地位置偏移） */
export interface CastKeyframe {
  readonly t: number;
  readonly hipOffset?: readonly [number, number, number];
  readonly bones: Readonly<Partial<Record<string, Deg3>>>;
}

export interface CastClipDefinition {
  readonly kind: CastKind;
  readonly fullName: string;
  readonly upperName: string;
  readonly duration: number;
  readonly frames: readonly CastKeyframe[];
}

export const UPPER_BODY_BONES = new Set<string>([
  'spine', 'chest', 'neck', 'head',
  'shoulder.l', 'upperarm.l', 'lowerarm.l', 'wrist.l', 'hand.l',
  'shoulder.r', 'upperarm.r', 'lowerarm.r', 'wrist.r', 'hand.r',
]);

export const LOWER_BODY_BONES = new Set<string>([
  'hips', 'upperleg.l', 'lowerleg.l', 'foot.l', 'upperleg.r', 'lowerleg.r', 'foot.r',
]);

interface RestBoneFrame {
  readonly localQuat: Quaternion;
  readonly parentModelQuat: Quaternion;
  readonly parentModelInv: Quaternion;
  readonly restPos: Vector3;
}

const DEG2RAD = Math.PI / 180;
const tmpEuler = new Euler(0, 0, 0, 'YXZ');
const tmpCharQ = new Quaternion();
const tmpLocalDelta = new Quaternion();
const tmpOutQ = new Quaternion();

/** 擷取模型基準姿勢下各骨的本地旋轉、父骨模型空間旋轉與位置（載入時呼叫一次） */
export function captureRestSkeleton(model: Object3D): Map<string, RestBoneFrame> {
  model.updateMatrixWorld(true);
  const rootInv = model.getWorldQuaternion(new Quaternion()).invert();
  const map = new Map<string, RestBoneFrame>();
  model.traverse((o) => {
    if (!o.name) return;
    const parentWorld = o.parent ? o.parent.getWorldQuaternion(new Quaternion()) : new Quaternion();
    const parentModelQuat = rootInv.clone().multiply(parentWorld);
    map.set(o.name, {
      localQuat: o.quaternion.clone(),
      parentModelQuat,
      parentModelInv: parentModelQuat.clone().invert(),
      restPos: o.position.clone(),
    });
  });
  return map;
}

/**
 * 將單一施法動作定義編譯成「全身」與「上半身分層」兩段 Three.js AnimationClip。
 * 所有角色空間旋轉於載入時透過 Q_local = (Q_parent^-1 * Q_char * Q_parent) * Q_rest 轉為標準四元數軌道。
 */
export function compileCastClips(
  def: CastClipDefinition,
  rest: Map<string, RestBoneFrame>,
): { full: AnimationClip; upper: AnimationClip } {
  const times = def.frames.map((f) => f.t * def.duration);
  const boneNames = new Set<string>();
  let hasHipPos = false;
  for (const f of def.frames) {
    for (const k of Object.keys(f.bones)) boneNames.add(k);
    if (f.hipOffset) hasHipPos = true;
  }

  const fullTracks: KeyframeTrack[] = [];
  const upperTracks: KeyframeTrack[] = [];

  for (const name of boneNames) {
    const rb = rest.get(name);
    if (!rb) continue;
    const values = new Float32Array(def.frames.length * 4);
    for (let i = 0; i < def.frames.length; i++) {
      const deg = def.frames[i]!.bones[name];
      if (deg) {
        tmpEuler.set(deg[0] * DEG2RAD, deg[1] * DEG2RAD, deg[2] * DEG2RAD, 'YXZ');
        tmpCharQ.setFromEuler(tmpEuler);
        tmpLocalDelta.copy(rb.parentModelInv).multiply(tmpCharQ).multiply(rb.parentModelQuat);
        tmpOutQ.copy(tmpLocalDelta).multiply(rb.localQuat).normalize();
      } else {
        tmpOutQ.copy(rb.localQuat);
      }
      values[i * 4] = tmpOutQ.x;
      values[i * 4 + 1] = tmpOutQ.y;
      values[i * 4 + 2] = tmpOutQ.z;
      values[i * 4 + 3] = tmpOutQ.w;
    }
    const track = new QuaternionKeyframeTrack(`${name}.quaternion`, times, values);
    fullTracks.push(track);
    if (UPPER_BODY_BONES.has(name)) upperTracks.push(track.clone());
  }

  if (hasHipPos) {
    const hips = rest.get('hips');
    if (hips) {
      const vals = new Float32Array(def.frames.length * 3);
      for (let i = 0; i < def.frames.length; i++) {
        const off = def.frames[i]!.hipOffset;
        vals[i * 3] = hips.restPos.x + (off ? off[0] : 0);
        vals[i * 3 + 1] = hips.restPos.y + (off ? off[1] : 0);
        vals[i * 3 + 2] = hips.restPos.z + (off ? off[2] : 0);
      }
      fullTracks.push(new VectorKeyframeTrack('hips.position', times, vals));
    }
  }

  return {
    full: new AnimationClip(def.fullName, def.duration, fullTracks),
    upper: new AnimationClip(def.upperName, def.duration, upperTracks),
  };
}

/** 複製移動／飛行動畫並只保留下半身軌道，供上半身施法分層疊播（零每幀分配） */
export function createLowerBodyClip(src: AnimationClip): AnimationClip {
  const tracks = src.tracks.filter((tr) => {
    const dot = tr.name.lastIndexOf('.');
    const bone = dot > 0 ? tr.name.slice(0, dot) : tr.name;
    return LOWER_BODY_BONES.has(bone);
  });
  return new AnimationClip(`${src.name}_Lower`, src.duration, tracks);
}
