import {
  Group, HalfFloatType, InstancedMesh, Vector3, WebGLRenderTarget,
  type Camera, type Object3D, type Scene, type WebGLRenderer,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import { sampleBaseIslandHeight } from '../islandGeo';
import { EdgeMistSystem } from './EdgeMist';
import { StoneBridgeSystem } from './StoneBridge';
import type { SetpieceCameraStop, SetpieceDebugReport } from './types';
import { WaterfallSystem } from './Waterfall';

/**
 * T10c 場景佈置總管：整合多拱石橋／水道、彎曲水簾瀑布群與環島淡霧。
 * - 自動隱藏 DistantIslands 舊版平面瀑布（distantWaterfalls），避免重疊並節省 1 Draw Call；
 * - 提供開局 prewarm() 預熱全部著色器與實例緩衝（跟隨 DestructionSystem 做法）。
 */
export class ArenaSetpieces {
  readonly group = new Group();
  readonly bridges: StoneBridgeSystem;
  readonly waterfalls: WaterfallSystem;
  readonly edgeMist: EdgeMistSystem;
  private quality: QualityLevel = 'medium';

  constructor(sunDir: Vector3, terrainGroup?: Group) {
    this.group.name = 'arenaSetpieces';
    if (terrainGroup) {
      const legacyWf = terrainGroup.getObjectByName('distantWaterfalls');
      if (legacyWf) legacyWf.visible = false;
    }
    this.bridges = new StoneBridgeSystem(sunDir);
    this.waterfalls = new WaterfallSystem(sunDir, this.bridges.waterSpills);
    this.edgeMist = new EdgeMistSystem(sunDir);
    this.group.add(this.bridges.group, this.waterfalls.group, this.edgeMist.group);
    this.applyQuality('medium');
  }

  applyQuality(level: QualityLevel): void {
    this.quality = level;
    this.bridges.applyQuality(level);
    this.waterfalls.applyQuality(level);
    this.edgeMist.applyQuality(level);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    this.bridges.setAtmosphere(sunDir, fogColor, fogDensity);
    this.waterfalls.setAtmosphere(sunDir, fogColor, fogDensity);
    this.edgeMist.setAtmosphere(sunDir, fogColor);
  }

  update(dt: number): void {
    this.bridges.update(dt);
    this.waterfalls.update(dt);
    this.edgeMist.update(dt);
  }

  /**
   * 開局預熱所有佈置材質與 InstancedMesh（含低畫質下暫時關閉之島邊霧）：
   * 參考 DestructionSystem.prewarm 於 16×16 暫存目標執行一次編譯與渲染，結束後完整還原。
   */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    const savedVis: [Object3D, boolean][] = [];
    const savedCull: [Object3D, boolean][] = [];
    const savedCounts: [InstancedMesh, number][] = [];

    this.group.traverse((obj) => {
      if (!obj.visible) {
        savedVis.push([obj, false]);
        obj.visible = true;
      }
      if (obj.frustumCulled) {
        savedCull.push([obj, true]);
        obj.frustumCulled = false;
      }
      if (obj instanceof InstancedMesh && obj.count === 0) {
        savedCounts.push([obj, 0]);
        obj.count = 1;
      }
    });

    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    try {
      this.group.updateMatrixWorld(true);
      renderer.xr.enabled = false;
      renderer.autoClear = true;
      renderer.setRenderTarget(scratch);
      renderer.compile(this.group, camera, scene);
      renderer.render(scene, camera);
    } finally {
      for (const [m, c] of savedCounts) m.count = c;
      for (const [o, c] of savedCull) o.frustumCulled = c;
      for (const [o, v] of savedVis) o.visible = v;
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.xr.enabled = prevXr;
      scratch.dispose();
    }
  }

  /** 取得所有除錯巡覽點（左前方戰鬥區玩家視角 → 全部瀑布 25–40 m 遠觀 → 全部石拱橋 30–36 m 遠觀） */
  getDebugStops(): SetpieceCameraStop[] {
    // 位於玩家出生點左前方開闊戰鬥區，避開 Boss 與北／西城牆，同時清晰望見西北多拱石橋與主島／衛星島大瀑布
    const viewGround = sampleBaseIslandHeight(-14.5, -2.5);
    const playerStop: SetpieceCameraStop = {
      id: 'player-center-view',
      kind: 'player-view',
      label: '玩家視角（左前方戰鬥區望西北石橋與大瀑布）',
      camPos: new Vector3(-14.5, Math.max(3.6, viewGround + 2.8), -2.5),
      target: new Vector3(-31.0, -2.6, -24.5),
    };
    return [playerStop, ...this.waterfalls.getDebugTargets(), ...this.bridges.getDebugTargets()];
  }

  /** 彙整目前畫質下所有場景佈置之數量、Draw Calls 與三角形數 */
  buildDebugReport(visited: readonly string[]): SetpieceDebugReport {
    const wf = this.waterfalls.getStats();
    const br = this.bridges.getStats();
    const em = this.edgeMist.getStats();
    return {
      quality: this.quality,
      waterfalls: wf,
      bridges: br,
      edgeMist: em,
      totalDrawCalls: wf.drawCalls + br.drawCalls + em.drawCalls,
      totalTriangles: wf.triangles + br.triangles + em.triangles,
      visited,
    };
  }

  dispose(): void {
    this.waterfalls.dispose();
    this.bridges.dispose();
    this.edgeMist.dispose();
  }
}
