import { Vector3, type PerspectiveCamera } from 'three';

/** 鏡頭淡入／淡出時間（秒，真實時間） */
const BLEND_IN = 0.45;
const BLEND_OUT = 0.8;
/** 展示期間鏡頭額外向後退同升高（m），令落點同上空墜落物都入到畫面 */
const PULL_BACK = 9;
const LIFT = 3.5;

function smooth01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/**
 * 天降技能展示鏡頭（Gary 2026-12-09：技能一放好快打完、一嚿煙，睇唔清釋放過程）。
 * 平時第三人稱鏡頭係平望，雲層同墜落物喺畫面頂之外；展示期間：
 * - 鏡頭沿「落點 → 鏡頭」方向後退升高，望向落點上空，跟住墜落物一路向下望；
 * - 撞地後望住爆炸中心停留一陣，再平滑交返玩家鏡頭；
 * - 只改鏡頭最終位姿（喺第三人稱鏡頭更新之後覆寫），唔影響玩家移動同準星取樣。
 */
export class SkillShowcaseCamera {
  private timer = -1;
  private impactSec = 1;
  private skyHeight = 20;
  private holdAfter = 1.5;
  private readonly target = new Vector3();
  private readonly basePos = new Vector3();
  private readonly baseLook = new Vector3();
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private readonly away = new Vector3();

  /** 新請求會取代舊請求（連放兩招時跟最新嗰招） */
  request(target: Vector3, impactSec: number, skyHeight: number, holdAfter: number): void {
    this.target.copy(target);
    this.impactSec = Math.max(0.3, impactSec);
    this.skyHeight = skyHeight;
    this.holdAfter = holdAfter;
    this.timer = 0;
  }

  get active(): boolean {
    return this.timer >= 0;
  }

  update(realDt: number): void {
    if (this.timer < 0) return;
    this.timer += realDt;
    if (this.timer > this.impactSec + this.holdAfter + BLEND_OUT) this.timer = -1;
  }

  reset(): void {
    this.timer = -1;
  }

  /** 喺第三人稱鏡頭計好之後呼叫：按權重將鏡頭拉向展示位姿 */
  apply(camera: PerspectiveCamera): void {
    if (this.timer < 0) return;
    const t = this.timer;
    const endT = this.impactSec + this.holdAfter;
    const w = t < endT ? smooth01(t / BLEND_IN) : 1 - smooth01((t - endT) / BLEND_OUT);
    if (w <= 0.001) return;

    this.basePos.copy(camera.position);
    camera.getWorldDirection(this.baseLook).multiplyScalar(20).add(this.basePos);

    // 水平方向由落點指向鏡頭：喺呢條線上後退同升高
    this.away.set(this.basePos.x - this.target.x, 0, this.basePos.z - this.target.z);
    if (this.away.lengthSq() < 1e-4) this.away.set(0, 0, 1);
    this.away.normalize();
    this.pos.copy(this.basePos).addScaledVector(this.away, PULL_BACK);
    this.pos.y += LIFT;

    // 視點：撞地前望住上空 skyHeight×0.6，墜落物越近地面越快向下望（三次方：前段停喺高位等巨劍／隕石入鏡，
    // 最後 20% 時間先急落到落點上 3 m，同墜落加速一致）；撞地後停喺爆炸中心上 4 m
    const p = Math.min(1, t / this.impactSec);
    const fall = p * p * p;
    const lookH = t < this.impactSec ? this.skyHeight * 0.6 * (1 - fall) + 3 * fall : 4;
    this.look.set(this.target.x, this.target.y + lookH, this.target.z);

    camera.position.lerpVectors(this.basePos, this.pos, w);
    this.look.lerpVectors(this.baseLook, this.look, w);
    camera.lookAt(this.look);
    camera.updateMatrixWorld(true);
  }
}

/** 全局單例：技能喺施放時請求，MatchDirector 每幀更新同套用 */
export const skillShowcase = new SkillShowcaseCamera();
