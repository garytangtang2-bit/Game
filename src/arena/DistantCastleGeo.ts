import { BufferGeometry, type MeshStandardMaterial, Vector3 } from 'three';
import {
  addArchedBridge, addCrenellatedWall, addKeep, addRoundTower, addSquareTower,
} from './distant/CastlePartsGeo';
import { createDistantMaterialPalette } from './distant/DistantDetailMaterial';
import { ObjectAssembler } from './distant/ObjectAssembler';

/** 5 種差異化遠景古堡配置，避免相鄰浮空島重複剪影 */
export type CastleLayoutKind = 'citadel' | 'twin-spires' | 'abbey' | 'fort-viaduct' | 'bastion';

/**
 * 將指定版型的多零件組裝古堡寫入 ObjectAssembler（依材質分層合併，每零件具獨立明暗 tone）。
 * radius 為島頂可用半徑（公尺），baseY 為島頂中心基準高度。
 */
export function appendCastleLayout(
  asm: ObjectAssembler,
  layout: CastleLayoutKind,
  radius: number,
  baseY: number,
  detail: 'high' | 'medium' | 'low' = 'high',
): void {
  const r = radius * 0.72;
  const s = Math.max(0.75, radius / 18);

  if (layout === 'citadel') {
    // 1) 皇城主堡（對照概念圖中央高處主城堡）：主殿＋雙圓尖塔＋雙前哨方塔＋雉堞圍牆＋紅旗
    addKeep(asm, 0, baseY, -r * 0.12, 8.4 * s, 7.6 * s, 6.2 * s, 0.08, detail);
    addRoundTower(asm, -r * 0.56, baseY, -r * 0.06, 2.5 * s, 10.6 * s, 5.8 * s, [0.3, 1.0], true, detail);
    addRoundTower(asm, r * 0.54, baseY, -r * 0.18, 2.2 * s, 9.2 * s, 5.2 * s, [-0.2, 1.0], true, detail);
    addSquareTower(asm, r * 0.34, baseY, r * 0.44, 3.6 * s, 7.2 * s, -0.25, false, 0, true, detail);
    addSquareTower(asm, -r * 0.44, baseY, r * 0.42, 3.2 * s, 6.4 * s, 0.22, true, 0, true, detail);
    addCrenellatedWall(asm, -r * 0.52, -r * 0.04, -r * 0.44, r * 0.40, baseY, 4.2 * s, 1.5 * s, detail);
    addCrenellatedWall(asm, -r * 0.42, r * 0.42, r * 0.32, r * 0.44, baseY, 3.8 * s, 1.4 * s, detail);
    addCrenellatedWall(asm, r * 0.34, r * 0.42, r * 0.52, -r * 0.14, baseY, 4.0 * s, 1.4 * s, detail);
    return;
  }

  if (layout === 'twin-spires') {
    // 2) 雙塔高堡：高大雉堞方塔＋細長圓錐尖塔＋連接高牆＋側翼小殿
    addSquareTower(asm, -r * 0.32, baseY, -r * 0.08, 4.6 * s, 11.4 * s, 0.18, false, 0, true, detail);
    addRoundTower(asm, r * 0.42, baseY, -r * 0.14, 2.6 * s, 11.8 * s, 7.2 * s, [0.0, 1.0], true, detail);
    addKeep(asm, 0.06 * r, baseY, r * 0.26, 6.2 * s, 5.4 * s, 4.4 * s, -0.14, detail);
    addRoundTower(asm, -r * 0.58, baseY, r * 0.32, 1.9 * s, 6.8 * s, 4.2 * s, undefined, true, detail);
    addCrenellatedWall(asm, -r * 0.30, -r * 0.08, r * 0.40, -r * 0.14, baseY, 4.8 * s, 1.6 * s, detail);
    addCrenellatedWall(asm, -r * 0.56, r * 0.30, -r * 0.32, -r * 0.06, baseY, 3.6 * s, 1.3 * s, detail);
    return;
  }

  if (layout === 'abbey') {
    // 3) 尖塔聖堂堡：極高中央大尖塔＋三座環繞深青藍尖頂小塔＋迴廊城牆
    addRoundTower(asm, 0, baseY, 0, 3.1 * s, 12.6 * s, 8.6 * s, [0.15, 1.0], true, detail);
    addKeep(asm, -r * 0.32, baseY, r * 0.10, 6.8 * s, 5.8 * s, 4.6 * s, 0.35, detail);
    addRoundTower(asm, -r * 0.62, baseY, -r * 0.12, 1.9 * s, 8.2 * s, 5.0 * s, undefined, true, detail);
    addRoundTower(asm, r * 0.56, baseY, -r * 0.16, 2.0 * s, 8.8 * s, 5.4 * s, [-0.3, 1.0], true, detail);
    addSquareTower(asm, r * 0.36, baseY, r * 0.46, 3.2 * s, 6.2 * s, -0.35, true, undefined, true, detail);
    addCrenellatedWall(asm, -r * 0.58, -r * 0.10, r * 0.52, -r * 0.14, baseY, 3.8 * s, 1.4 * s, detail);
    return;
  }

  if (layout === 'fort-viaduct') {
    // 4) 懸崖要塞與伸出多孔楔石拱橋翼（呼應概念圖左上角懸崖要塞）
    addSquareTower(asm, -r * 0.20, baseY, -r * 0.08, 4.4 * s, 9.8 * s, 0.12, false, 0, true, detail);
    addRoundTower(asm, -r * 0.62, baseY, r * 0.12, 2.1 * s, 8.4 * s, 4.8 * s, undefined, true, detail);
    addKeep(asm, r * 0.18, baseY, -r * 0.24, 5.4 * s, 5.0 * s, 4.2 * s, -0.2, detail);
    addCrenellatedWall(asm, -r * 0.58, r * 0.10, -r * 0.22, -r * 0.08, baseY, 4.2 * s, 1.4 * s, detail);
    addArchedBridge(
      asm,
      r * 0.22, baseY + 1.4 * s, r * 0.18,
      radius * 1.42, baseY + 0.8 * s, r * 0.46,
      2.6 * s, 2, 7.5 * s, true, detail,
    );
    return;
  }

  // 5) 'bastion'：多層階梯堡壘（三座錯落高低塔＋環形雉堞城牆＋中央斜頂堡）
  addKeep(asm, 0, baseY, 0, 7.2 * s, 6.2 * s, 5.6 * s, -0.18, detail);
  addSquareTower(asm, -r * 0.54, baseY, -r * 0.22, 3.8 * s, 9.6 * s, 0.30, true, 0, true, detail);
  addSquareTower(asm, r * 0.56, baseY, r * 0.18, 3.8 * s, 8.6 * s, -0.24, false, 0, true, detail);
  addRoundTower(asm, r * 0.12, baseY, -r * 0.56, 2.1 * s, 9.4 * s, 5.6 * s, undefined, true, detail);
  addCrenellatedWall(asm, -r * 0.52, -r * 0.20, r * 0.10, -r * 0.54, baseY, 4.0 * s, 1.4 * s, detail);
  addCrenellatedWall(asm, r * 0.12, -r * 0.52, r * 0.54, r * 0.16, baseY, 4.0 * s, 1.4 * s, detail);
  addCrenellatedWall(asm, -r * 0.52, -r * 0.18, r * 0.54, r * 0.18, baseY, 3.2 * s, 1.3 * s, detail);
}

/** 向下相容包裝：回傳單一合併古堡幾何體 */
export function buildDistantCastleSilhouetteGeo(): BufferGeometry {
  const asm = new ObjectAssembler();
  asm.setIslandTransform(0, 0, 0, 0, 0, 0);
  appendCastleLayout(asm, 'citadel', 1.2, 0, 'medium');
  return asm.toSingleGeometry();
}

/** 向下相容包裝：回傳遠景石砌細節材質（主流程請改用 createDistantMaterialPalette） */
export function createDistantIslandMaterial(sunDir: Vector3): MeshStandardMaterial {
  const palette = createDistantMaterialPalette(sunDir);
  const stone = palette.materials.stone;
  palette.materials.rock.dispose();
  palette.materials.grass.dispose();
  palette.materials.slate.dispose();
  palette.materials.accent.dispose();
  palette.materials.window.dispose();
  return stone;
}

/** 向下相容別名 */
export function createDistantCastleMaterial(sunDir: Vector3): MeshStandardMaterial {
  return createDistantIslandMaterial(sunDir);
}
