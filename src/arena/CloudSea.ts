import { type Camera, Group, type Vector3 } from 'three';
import type { QualityLevel } from '../render/Quality';
import type { CloudTuning } from './tuning';
import { CloudClusters } from './sky/CloudClusters';
import { CloudSeaSurface } from './sky/CloudSeaSurface';

const DEFAULT_CLOUD_HEIGHT = -11;

/**
 * 3D 實心夕陽雲海與積雲系統（共 3 個不透明 draw calls，徹底淘汰貼圖卡片與半透明排序）：
 * 1) 3D 實體翻湧雲海波枕叢集（InstancedMesh 細分球叢集＋雙層脊狀位移＋四階夕陽色盤＋假閉塞）
 * 2) 3D 實體雲海深底層（極座標起伏雲浪＋片元斜率微雕＋僅極遠邊界抖色融入地平線）
 * 3) 3D 實體積雲塔與平底雲堤（InstancedMesh 大基座小頂冠分瓣＋深紫藍底縫＋太陽掠過細亮邊）
 */
export class CloudSea {
  readonly group = new Group();
  private readonly seaSurface: CloudSeaSurface;
  private readonly clusters: CloudClusters;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'cloudSea';
    this.seaSurface = new CloudSeaSurface(tuning, sunDir);
    this.clusters = new CloudClusters(tuning, sunDir);
    this.group.add(this.seaSurface.group, this.clusters.group);
    this.applyTuning(tuning);
  }

  /** 依畫質設定切換 3D 雲海波枕與積雲叢集的啟用實例數（不重建幾何） */
  applyQuality(level: QualityLevel): void {
    this.seaSurface.applyQuality(level);
    this.clusters.applyQuality(level);
  }

  applyTuning(tuning: CloudTuning): void {
    this.seaSurface.applyTuning(tuning);
    this.clusters.applyTuning(tuning);
    this.clusters.group.position.y = tuning.height - DEFAULT_CLOUD_HEIGHT;
  }

  setSunDirection(dir: Vector3): void {
    this.seaSurface.setSunDirection(dir);
    this.clusters.setSunDirection(dir);
  }

  setFogColor(hex: string): void {
    this.seaSurface.setFogColor(hex);
    this.clusters.setFogColor(hex);
  }

  update(dt: number, _camera?: Camera): void {
    this.seaSurface.update(dt);
    this.clusters.update(dt);
  }

  dispose(): void {
    this.seaSurface.dispose();
    this.clusters.dispose();
  }
}
