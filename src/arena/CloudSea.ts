import { Group, type Vector3 } from 'three';
import type { QualityLevel } from '../render/Quality';
import type { CloudTuning } from './tuning';
import { CloudClusters } from './sky/CloudClusters';
import { CloudSeaSurface } from './sky/CloudSeaSurface';

const DEFAULT_CLOUD_HEIGHT = -11;

/**
 * 3D 實心夕陽雲海與積雲系統（共 3 個不透明 draw calls，徹底淘汰貼圖卡片與半透明排序）：
 * 1) 3D 實體雲海波枕群（InstancedMesh 細分球＋脊狀雜訊頂點位移＋三階夕陽色帶）
 * 2) 3D 實體雲海深底層（極座標起伏雲海＋抖色融入地平線）
 * 3) 3D 實體積雲叢集（InstancedMesh 細分球叢集＋不透明雜訊侵蝕 discard＋暖金逆光邊）
 */
export class CloudSea {
  readonly group = new Group();
  private readonly seaSurface: CloudSeaSurface;
  private readonly clusters: CloudClusters;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'cloudSea';
    this.seaSurface = new CloudSeaSurface(tuning, sunDir);
    this.clusters = new CloudClusters(tuning, sunDir);
    this.group.add(this.seaSurface.group, this.clusters.mesh);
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
    this.clusters.mesh.position.y = tuning.height - DEFAULT_CLOUD_HEIGHT;
  }

  setSunDirection(dir: Vector3): void {
    this.seaSurface.setSunDirection(dir);
    this.clusters.setSunDirection(dir);
  }

  setFogColor(hex: string): void {
    this.seaSurface.setFogColor(hex);
    this.clusters.setFogColor(hex);
  }

  update(dt: number): void {
    this.seaSurface.update(dt);
    this.clusters.update(dt);
  }

  dispose(): void {
    this.seaSurface.dispose();
    this.clusters.dispose();
  }
}
