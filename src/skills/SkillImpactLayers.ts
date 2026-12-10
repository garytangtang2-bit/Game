import { Vector3 } from 'three';
import type { CombatSkillKind, DamageEvent } from '../gameplay/combat/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { VfxManager } from '../vfx/VfxManager';
import type { VfxId } from '../vfx/types';
import { SKILL_VFX_SCALE } from './SkillScale';

/**
 * Gary 12-10「特效太少，畫面唔華麗」（GL3）：所有技能命中共用嘅附加層——
 * 每次技能（唔包普攻）打中，喺原有特效之上再疊：
 *   ① 命中一刻主色衝擊環 ② 0.08–0.2 s 後兩下偏位次爆 ③ 地面痕跡（火＝熔岩裂地，其他＝貼地衝擊環）
 *   ④ 實體碎石 ⑤ 短煙（≤ 0.6 s 嘅細煙團，唔遮 Boss）
 * 只用開場已經預熱嘅預設特效，唔會多編 shader program；
 * 多段命中嘅招（龍捲、風刃連擊）每 0.3 s 先疊一次，避免畫面糊成一片。
 */
interface Pending {
  at: number;
  id: VfxId;
  pos: Vector3;
  size: number;
  color: string;
}

interface Look {
  /** 衝擊環／次爆顏色 */
  readonly color: string;
  /** 次爆用邊個預設 */
  readonly burst: VfxId;
  readonly burstSize: number;
  /** 碎石粒數同速度 */
  readonly rubble: number;
  readonly rubbleSpeed: number;
  /** 煙顏色 */
  readonly smoke: string;
}

const LOOKS: Partial<Record<CombatSkillKind, Look>> = {
  fire: { color: '#ff7a1a', burst: 'presets/fire-explosion', burstSize: 0.55, rubble: 5, rubbleSpeed: 4.5, smoke: '#3a2a22' },
  lightning: { color: '#b57bff', burst: 'presets/energy-burst', burstSize: 0.7, rubble: 4, rubbleSpeed: 5, smoke: '#d8ccff' },
  ice: { color: '#8fe3ff', burst: 'presets/ice-shatter', burstSize: 0.75, rubble: 4, rubbleSpeed: 4.5, smoke: '#e8f8ff' },
  wind: { color: '#5cf0b4', burst: 'presets/billowing-airburst', burstSize: 0.6, rubble: 3, rubbleSpeed: 5, smoke: '#d8efe4' },
  earth: { color: '#e0a35c', burst: 'presets/smoke-puff', burstSize: 0.9, rubble: 8, rubbleSpeed: 5.5, smoke: '#8a7058' },
};

const THROTTLE_SEC = 0.3;

export class SkillImpactLayers {
  private time = 0;
  private readonly pending: Pending[] = [];
  private readonly lastAt = new Map<CombatSkillKind, number>();
  private readonly tmp = new Vector3();

  constructor(
    private readonly vfx: VfxManager,
    private readonly rubble: (pos: Vector3, count: number, speed: number) => void,
  ) {}

  onHit(ev: DamageEvent): void {
    // 普攻唔疊；大招級（≥ 2000）由 SkyStrikeSkill.finisherBurst 自己做，避免同一刻重複開同款特效要即場建實例
    if (ev.isBasic || ev.amount >= 2000) return;
    const look = LOOKS[ev.kind];
    if (!look) return;
    const last = this.lastAt.get(ev.kind) ?? -99;
    if (this.time - last < THROTTLE_SEC) return;
    this.lastAt.set(ev.kind, this.time);
    const S = SKILL_VFX_SCALE;
    const p = ev.hitPos;
    // ① 命中主色衝擊環（打喺身上嘅高度）
    this.vfx.spawn('presets/shockwave', { position: p, size: 0.9 * S, color: look.color });
    // ② 兩下偏位次爆：左上／右下，延遲 0.08、0.2 s，做出「爆完再爆」嘅層次
    const ang = Math.random() * Math.PI * 2;
    for (let k = 0; k < 2; k++) {
      const a = ang + k * Math.PI;
      const r = 1.1 + 0.5 * k;
      this.pending.push({
        at: this.time + (k === 0 ? 0.08 : 0.2),
        id: look.burst,
        pos: new Vector3(p.x + Math.cos(a) * r, p.y + (k === 0 ? 0.9 : -0.4), p.z + Math.sin(a) * r),
        size: look.burstSize * S * (k === 0 ? 1 : 0.8),
        color: look.color,
      });
    }
    // ③ 地面痕跡：火係熔岩裂地，其他元素係貼地擴散環
    const gy = sampleIslandHeight(p.x, p.z);
    this.tmp.set(p.x, gy + 0.05, p.z);
    if (ev.kind === 'fire') this.vfx.spawn('presets/magma-fissure', { position: this.tmp, size: 1.0 * S, color: '#ff6a1a' });
    else this.vfx.spawn('presets/shockwave', { position: this.tmp, size: 1.3 * S, color: look.color });
    // ④ 實體碎石（貼地噴出；實測 7–9 m/s 會飛到鏡頭前遮畫面 → 4.5–5.5 m/s、粒數減半）
    this.rubble(this.tmp, look.rubble, look.rubbleSpeed);
    // ⑤ 短煙：細、淡，0.3 s 後先出，唔會喺命中一刻遮住 Boss
    this.pending.push({ at: this.time + 0.3, id: 'presets/smoke-puff', pos: this.tmp.clone().setY(gy + 0.8), size: 0.55 * S, color: look.smoke });
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const it = this.pending[i]!;
      if (this.time < it.at) continue;
      this.vfx.spawn(it.id, { position: it.pos, size: it.size, color: it.color });
      this.pending.splice(i, 1);
    }
  }

  reset(): void {
    this.pending.length = 0;
    this.lastAt.clear();
  }
}
