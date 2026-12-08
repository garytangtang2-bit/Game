import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import { BridgeAssembler } from './BridgeAssembler';
import {
  createBridgeMaterials, resolveBridgeAnchor, STONE_BRIDGE_CONFIGS,
  type BridgeMaterialSet,
} from './BridgeConfig';
import { addBridgeDeckAndRuins } from './BridgeDeckBuilder';
import { addBridgeArchSpan, addBridgeBanner, addBridgePier } from './BridgeParts';
import type { BridgeWaterSpillSpec, SetpieceCameraStop, SetpiecePartStats } from './types';

/**
 * 場景佈置石拱橋／水道系統（承襲 stone-arch.js assembleObject，合併後僅 4 個 Draw Calls）：
 * - stone / mossTrim / banner 共 3 個合併靜態網格，套用與 T10a 一致之石材 onBeforeCompile
 * - 1 個合併橋面流動水道網格（ShaderMaterial），並輸出溢流點給 WaterfallSystem 接駁細瀑布
 */
export class StoneBridgeSystem {
  readonly group = new Group();
  readonly waterSpills: readonly BridgeWaterSpillSpec[];
  private readonly matSet: BridgeMaterialSet;
  private readonly stoneMeshes: readonly Mesh[];
  private readonly waterMesh: Mesh | null;
  private readonly debugStops: readonly SetpieceCameraStop[];
  private readonly totalTriangles: number;
  private readonly bridgeCount: number;

  constructor(sunDir: Vector3) {
    this.group.name = 'setpieceStoneBridges';
    this.matSet = createBridgeMaterials(sunDir);

    const asm = new BridgeAssembler();
    const spills: BridgeWaterSpillSpec[] = [];
    const stops: SetpieceCameraStop[] = [];
    const waterPos: number[] = [];
    const waterUv: number[] = [];
    const waterIdx: number[] = [];

    for (const cfg of STONE_BRIDGE_CONFIGS) {
      const anc = resolveBridgeAnchor(cfg);
      asm.setBridgeFrame(anc.x, anc.y, anc.z, anc.rotY);

      const intactLen = cfg.intactArches * cfg.segLen;
      const pierW = Math.min(cfg.width * 0.56, cfg.segLen * 0.24);
      const innerR = (cfg.segLen - pierW) * 0.46;
      const outerR = innerR + 0.82;
      const springY = -0.58 - innerR * 0.84;

      // 1) 完整橋墩與石拱孔
      for (let i = 0; i <= cfg.intactArches; i++) {
        const px = i * cfg.segLen;
        const drop = i === 0 ? cfg.pierDrop * 0.65 : cfg.pierDrop;
        addBridgePier(asm, px, 0, drop, pierW, cfg.width, i > 0);
        if (i < cfg.intactArches) {
          addBridgeArchSpan(asm, px + cfg.segLen * 0.5, springY, innerR, outerR, cfg.width, 0, false);
        }
      }
      // 2) 末端斷裂懸空殘拱（半拱突出於最後橋墩之外，形成戲劇化斷橋輪廓）
      addBridgeArchSpan(asm, intactLen + cfg.segLen * 0.5, springY, innerR, outerR, cfg.width, 0, true);
      // 3) 橋面石板、水道石槽、帶斷口矮欄杆與崩裂碎石（側槽缺口與 spillSide 對齊）
      addBridgeDeckAndRuins(asm, {
        intactLen,
        width: cfg.width,
        deckY: 0,
        segLen: cfg.segLen,
        archCount: cfg.intactArches,
        hasAqueduct: cfg.hasAqueduct,
        spillSide: cfg.spillSide,
        seed: cfg.seed,
      });
      // 4) 中央拱橋側掛紅金古堡旗幟（改掛非排水側避免與側槽細瀑重疊）
      addBridgeBanner(asm, cfg.segLen * 1.5, -0.45, -cfg.spillSide * (cfg.width * 0.54), 1.15, 3.8);

      // 5) 水道橋面流動水面幾何與溢流細瀑布掛點（斷橋末端＋中段拱位排水槽口）
      const sideX = -anc.dirZ;
      const sideZ = anc.dirX;
      if (cfg.hasAqueduct) {
        this.appendAqueductWater(waterPos, waterUv, waterIdx, anc.x, anc.y + 0.08, anc.z, anc.dirX, anc.dirZ, sideX, sideZ, intactLen + 0.25, 1.24);
        const endDist = intactLen + 0.45;
        spills.push({
          id: `${cfg.id}-tip-wf`,
          label: `${cfg.label}斷口瀑布`,
          x: anc.x + anc.dirX * endDist,
          y: anc.y + 0.02,
          z: anc.z + anc.dirZ * endDist,
          yaw: Math.atan2(anc.dirX, anc.dirZ),
          width: 1.75,
          height: 22.5,
          archOut: 2.6,
          minQuality: cfg.id === 'bridge-west-aqueduct' ? 'low' : 'medium',
        });
        const midDist = cfg.segLen * 1.5;
        const sx = sideX * cfg.spillSide;
        const sz = sideZ * cfg.spillSide;
        spills.push({
          id: `${cfg.id}-arch-wf`,
          label: `${cfg.label}拱槽細瀑`,
          x: anc.x + anc.dirX * midDist + sx * (cfg.width * 0.56),
          y: anc.y - 0.04,
          z: anc.z + anc.dirZ * midDist + sz * (cfg.width * 0.56),
          yaw: Math.atan2(sx, sz),
          width: 1.15,
          height: 21.5,
          archOut: 1.85,
          minQuality: 'medium',
        });
      }

      // 6) 除錯巡覽鏡頭停靠點（30–36 m 外斜側俯瞰完整多拱、拱洞、橋口與斷橋瀑布）
      const midD = intactLen * 0.50;
      const target = new Vector3(anc.x + anc.dirX * midD, anc.y - 3.2, anc.z + anc.dirZ * midD);
      const viewSide = cfg.cliffAngle < -1.5 ? -1 : 1;
      const camPos = new Vector3(
        target.x + sideX * viewSide * 31.0 - anc.dirX * 11.5,
        anc.y + 10.5,
        target.z + sideZ * viewSide * 31.0 - anc.dirZ * 11.5,
      );
      stops.push({ id: cfg.id, kind: 'bridge', label: cfg.label, target, camPos });
    }

    const assembled = asm.assemble(this.matSet.buckets, 'setpieceBridge');
    this.stoneMeshes = assembled.meshes;
    for (const m of this.stoneMeshes) this.group.add(m);

    let waterTris = 0;
    if (waterPos.length > 0) {
      const wGeo = new BufferGeometry();
      wGeo.setAttribute('position', new BufferAttribute(new Float32Array(waterPos), 3));
      wGeo.setAttribute('uv', new BufferAttribute(new Float32Array(waterUv), 2));
      wGeo.setIndex(waterIdx);
      wGeo.computeVertexNormals();
      wGeo.computeBoundingSphere();
      this.waterMesh = new Mesh(wGeo, this.matSet.waterMat);
      this.waterMesh.name = 'setpieceBridge_water';
      this.waterMesh.castShadow = false;
      this.waterMesh.receiveShadow = false;
      this.group.add(this.waterMesh);
      waterTris = Math.floor(waterIdx.length / 3);
    } else {
      this.waterMesh = null;
    }

    this.waterSpills = spills;
    this.debugStops = stops;
    this.bridgeCount = STONE_BRIDGE_CONFIGS.length;
    this.totalTriangles = assembled.triangles + waterTris;
  }

  /** 將單條水道橋面細分流水帶寫入合併幾何緩衝 */
  private appendAqueductWater(
    pos: number[], uv: number[], idx: number[],
    ox: number, oy: number, oz: number,
    dx: number, dz: number, sx: number, sz: number,
    length: number, width: number,
  ): void {
    const segs = 16;
    const base = pos.length / 3;
    const hw = width * 0.5;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const d = u * length;
      const cx = ox + dx * d;
      const cz = oz + dz * d;
      pos.push(cx - sx * hw, oy, cz - sz * hw, cx + sx * hw, oy, cz + sz * hw);
      uv.push(u, 0, u, 1);
      if (i < segs) {
        const v0 = base + i * 2;
        idx.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
      }
    }
  }

  applyQuality(level: QualityLevel): void {
    // 橋體於各畫質維持完整結構；低畫質關閉石橋陰影投射以省 shadow pass 三角形
    const cast = level === 'high';
    for (const m of this.stoneMeshes) {
      if (!m.name.endsWith('_banner')) m.castShadow = cast;
    }
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    (this.matSet.waterMat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
    (this.matSet.waterMat.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
    if (this.matSet.waterMat.uniforms['uFogDensity']) {
      this.matSet.waterMat.uniforms['uFogDensity'].value = fogDensity;
    }
  }

  update(dt: number): void {
    const uTime = this.matSet.waterMat.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;
  }

  getDebugTargets(): readonly SetpieceCameraStop[] {
    return this.debugStops;
  }

  getStats(): SetpiecePartStats {
    const dc = this.stoneMeshes.length + (this.waterMesh ? 1 : 0);
    return { count: this.bridgeCount, drawCalls: dc, triangles: this.totalTriangles };
  }

  dispose(): void {
    for (const m of this.stoneMeshes) m.geometry.dispose();
    this.waterMesh?.geometry.dispose();
    this.matSet.dispose();
  }
}
