import { type Camera, Group } from 'three';
import type { QualityLevel } from '../../render/Quality';
import { FlagstoneFloor } from './FlagstoneFloor';
import { PainterlyGrassField } from './PainterlyGrassField';

/**
 * 00GameDevs 標準競技場地面：
 * - 倒角石板地磚、路緣磨損石與縫隙青苔（FlagstoneFloor，3 draw calls）
 * - 手繪風拂草地（PainterlyGrassField，使用 src/vfx/lib/presets/painterly-grass.js，每片 2 draw calls）
 * 舊 GrassField 已由 ArenaTerrain 移除；舊 plazaSlabs 仍由 IslandProps.ts（其他人負責）建立，
 * 呢度只係將佢隱藏，避免同新石板重疊 Z-fighting。
 */
export class ArenaGround {
  readonly group = new Group();
  private readonly flagstones: FlagstoneFloor;
  private readonly grass: PainterlyGrassField;

  constructor(terrainGroup?: Group, initialQuality: QualityLevel = 'medium') {
    this.group.name = 'arenaStandardGround';
    if (terrainGroup) this.hideLegacySlabs(terrainGroup);
    this.flagstones = new FlagstoneFloor(20260409);
    this.grass = new PainterlyGrassField(607319, initialQuality);
    this.group.add(this.flagstones.group, this.grass.group);
  }

  /** 隱藏 IslandProps 建立嘅舊平面石板（名為 plazaSlabs），新石板完全取代佢 */
  private hideLegacySlabs(terrainGroup: Group): void {
    const legacySlabs = terrainGroup.getObjectByName('plazaSlabs');
    if (legacySlabs) legacySlabs.visible = false;
  }

  applyQuality(level: QualityLevel): void {
    this.flagstones.applyQuality(level);
    this.grass.applyQuality(level);
  }

  update(dt: number, camera?: Camera): void {
    this.flagstones.update(camera);
    this.grass.update(dt, camera);
  }

  dispose(): void {
    this.flagstones.dispose();
    this.grass.dispose();
  }
}
