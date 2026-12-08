import { DataTexture, Group, type Vector3 } from 'three';
import type { QualityLevel } from '../render/Quality';
import type { CloudTuning } from './tuning';
import { CloudClusters } from './sky/CloudClusters';
import { CloudSeaSurface } from './sky/CloudSeaSurface';
import { createVolumetricCloudAtlas } from './sky/CloudTextureAtlas';

const DEFAULT_CLOUD_HEIGHT = -11;

/**
 * 夕陽體積雲海系統（共 2 個 draw calls：1 視差高度場雲海 + 1 體積積雲叢集 InstancedMesh）：
 * - 徹底根治舊版因逐幀雜湊世界座標導致的 60Hz 雲瓣翻跳、透明跨層排序打架與遠距雜訊閃爍。
 * - 支援低／中／高三檔畫質切換，於低畫質減少步進層數與雲團重繪面積以維持 M1 50+ fps。
 */
export class CloudSea {
  readonly group = new Group();
  private readonly atlas: DataTexture;
  private readonly seaSurface: CloudSeaSurface;
  private readonly clusters: CloudClusters;

  constructor(tuning: CloudTuning, sunDir: Vector3) {
    this.group.name = 'cloudSea';
    this.atlas = createVolumetricCloudAtlas();
    this.seaSurface = new CloudSeaSurface(tuning, sunDir);
    this.clusters = new CloudClusters(this.atlas, tuning, sunDir);
    this.group.add(this.seaSurface.mesh, this.clusters.mesh);
    this.applyTuning(tuning);
  }

  /** 依畫質設定調整視差雲海步數與積雲叢集密度 */
  applyQuality(level: QualityLevel): void {
    this.seaSurface.applyQuality(level);
    this.clusters.applyQuality(level);
  }

  applyTuning(tuning: CloudTuning): void {
    this.seaSurface.applyTuning(tuning);
    this.clusters.applyTuning(tuning);
    // 隨調參面板高度同步平移積雲叢集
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
    this.atlas.dispose();
  }
}
