import { Color, Vector3 } from 'three';
import type { CloudSea } from '../arena/CloudSea';
import type { Atmosphere } from './Atmosphere';

/** 可選遠景／地形大氣同步對象（由 ArenaTerrain / ArenaSetpieces 提供 setAtmosphere 入口） */
export interface UltAtmosphereTarget {
  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void;
}

export interface UltSkyShiftDeps {
  readonly atmosphere: Atmosphere;
  readonly cloudSea: CloudSea;
  /** 遠景浮島與島邊霧目標（可傳入 level.terrain 與 level.setpieces） */
  readonly distantTargets?: readonly UltAtmosphereTarget[];
}

/** 遠景浮島剪影變深目標霧色（極暗紫紅，令遠景剪影深沉壓迫） */
const ULT_DISTANT_FOG = new Color('#1b0829');
/** 雲海大氣融合目標霧色 */
const ULT_CLOUD_FOG = new Color('#260b38');

/**
 * 大招「星劍焚界」天地變色控制器：
 * - 透過單一權重 `setWeight(w)`（0..1）平滑 lerp 夕陽天空、天頂旋轉雲渦、
 *   主光／環境光、雲海、島邊霧與遠景浮島剪影；
 * - 只改動現有 uniform 與燈光屬性，絕不新增或移除燈光，亦不重新編譯材質；
 * - `w` 回到 0 時 100% 精準還原原本夕陽與大氣參數。
 */
export class UltSkyShift {
  private weight = 0;
  private time = 0;
  private appliedDistantWeight = 0;
  private readonly center = new Vector3(0, 0, 0);
  private readonly tmpFog = new Color();
  private readonly tmpCloudFog = new Color();
  private readonly distantTargets: readonly UltAtmosphereTarget[];

  constructor(private readonly deps: UltSkyShiftDeps) {
    this.distantTargets = deps.distantTargets ?? [];
  }

  /** 設定天頂旋轉雲渦中心（通常傳入主角位置，雲渦會以主角上空為軸向內捲動） */
  setCenter(pos: Vector3): void {
    this.center.copy(pos);
    if (this.weight > 1e-4) {
      this.deps.atmosphere.setUltSkyShift(this.weight, this.time, this.center);
    }
  }

  /** 取得目前天地變色權重（0..1） */
  getWeight(): number {
    return this.weight;
  }

  /**
   * 設定天地變色權重（0..1），由外部運鏡時間線每幀驅動。
   * 當 w 回到 0 時會徹底還原天空、主光、環境光、雲海與遠景浮島。
   */
  setWeight(w: number): void {
    const clamped = Math.max(0, Math.min(1, w));
    if (Math.abs(clamped - this.weight) < 1e-5 && Math.abs(clamped - this.appliedDistantWeight) < 1e-5) {
      return;
    }
    this.weight = clamped;
    this.applyAll();
  }

  /** 以真實時間 realDt 推進雲渦旋轉與雲隙電光（不受慢動作影響） */
  update(realDt: number): void {
    if (this.weight <= 1e-4 || realDt <= 0) return;
    this.time += realDt;
    this.deps.atmosphere.setUltSkyShift(this.weight, this.time, this.center);
    this.deps.cloudSea.setUltShift(this.weight, this.time);
  }

  /** 立即還原全部天地變色狀態至預設夕陽 */
  reset(): void {
    this.time = 0;
    this.weight = 0;
    this.applyAll();
  }

  private applyAll(): void {
    const w = this.weight;
    const { atmosphere, cloudSea } = this.deps;
    atmosphere.setUltSkyShift(w, this.time, this.center);
    cloudSea.setUltShift(w, this.time);

    const baseFog = atmosphere.getBaseFog();
    this.tmpCloudFog.copy(baseFog.color).lerp(ULT_CLOUD_FOG, w * 0.92);
    cloudSea.setFogColor(`#${this.tmpCloudFog.getHexString()}`);

    // 同步壓深遠景浮島群與島邊霧剪影：w=0 時還原原本霧色與霧密度
    if (this.distantTargets.length > 0) {
      this.tmpFog.copy(baseFog.color).lerp(ULT_DISTANT_FOG, w * 0.96);
      const fogHex = `#${this.tmpFog.getHexString()}`;
      // 提高大氣密度並加深霧色，讓遠景浮島化為深紫黑剪影；w=0 完全還原 baseFog.density
      const fogDensity = baseFog.density * (1 + w * 1.15);
      for (const target of this.distantTargets) {
        target.setAtmosphere(atmosphere.sunDiscDirection, fogHex, fogDensity);
      }
      this.appliedDistantWeight = w;
    }
  }
}
