import { type Camera, Group, Mesh, type Vector3 } from 'three';
import type { QualityLevel } from '../render/Quality';
import type { CloudTuning } from './tuning';
import { CloudClusters } from './sky/CloudClusters';
import { CloudIslandMist } from './sky/CloudIslandMist';
import { CloudSeaSurface } from './sky/CloudSeaSurface';

const DEFAULT_CLOUD_HEIGHT = -11;

/**
 * 3D 柔化夕陽雲海與積雲系統（低畫質 5 draw calls；中／高畫質 8 draw calls，只增 3 個柔化層）：
 * 1) 3D 實體翻湧雲海波枕叢集＋蓬鬆半透明外殼（噪聲邊緣侵蝕＋五階細碎夕陽色盤＋粉金輪廓光）
 * 2) 3D 實體雲海深底層（極座標起伏雲浪＋片元斜率微雕＋近中遠三層大氣融入）
 * 3) 3D 實體積雲塔與平底雲堤＋蓬鬆半透明外殼（Fresnel 邊緣淡出＋解析式島嶼軟交界）
 * 4) 近島薄霧環（低畫質關閉，中／高畫質 1 draw call，柔化懸崖與雲海交界）
 */
export class CloudSea {
  readonly group = new Group();
  private readonly seaSurface: CloudSeaSurface;
  private readonly clusters: CloudClusters;
  private readonly islandMist: CloudIslandMist;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'cloudSea';
    this.seaSurface = new CloudSeaSurface(tuning, sunDir);
    this.clusters = new CloudClusters(tuning, sunDir);
    this.islandMist = new CloudIslandMist(tuning, sunDir);
    this.group.add(this.seaSurface.group, this.clusters.group, this.islandMist.group);
    this.applyTuning(tuning);
  }

  /** 依畫質設定切換 3D 雲海波枕、積雲叢集與半透明柔化層（不重建幾何） */
  applyQuality(level: QualityLevel): void {
    this.seaSurface.applyQuality(level);
    this.clusters.applyQuality(level);
    this.islandMist.applyQuality(level);
  }

  applyTuning(tuning: CloudTuning): void {
    this.seaSurface.applyTuning(tuning);
    this.clusters.applyTuning(tuning);
    this.islandMist.applyTuning(tuning);
    this.clusters.group.position.y = tuning.height - DEFAULT_CLOUD_HEIGHT;
  }

  setSunDirection(dir: Vector3): void {
    this.seaSurface.setSunDirection(dir);
    this.clusters.setSunDirection(dir);
    this.islandMist.setSunDirection(dir);
  }

  setFogColor(hex: string): void {
    this.seaSurface.setFogColor(hex);
    this.clusters.setFogColor(hex);
    this.islandMist.setFogColor(hex);
  }

  /** 設定大招天地變色權重（0..1）與真實時間（秒），使雲海與近島霧轉暗紫並帶雲隙電光 */
  setUltShift(weight: number, time: number): void {
    this.seaSurface.setUltShift(weight, time);
    this.clusters.setUltShift(weight, time);
    this.islandMist.setUltShift(weight, time);
  }

  update(dt: number, _camera?: Camera): void {
    this.seaSurface.update(dt);
    this.clusters.update(dt);
    this.islandMist.update(dt);
  }

  /** 統計雲海群組目前啟用的可見 Mesh 數量（對應雲海系統 draw calls 上限） */
  getActiveDrawCalls(): number {
    let count = 0;
    this.group.traverseVisible((obj) => {
      if (obj instanceof Mesh) count++;
    });
    return count;
  }

  dispose(): void {
    this.seaSurface.dispose();
    this.clusters.dispose();
    this.islandMist.dispose();
  }
}
