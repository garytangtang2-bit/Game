import { Group, Mesh, Object3D, Vector3 } from 'three';
import type { BossMaterialSet } from './BossMaterials';
import { buildCoreCrystalGeo, buildShoulderBackDecorGeo, buildTwinEyesGeo } from './BossDecorBuilder';
import { mergeRockChunks, type RockChunkSpec } from './BossRockBuilder';
import type { BossArmSide } from './types';

/** 單一骨骼岩石片段紀錄（支援開局破土組裝位移與斷臂／死亡碎片位置查詢） */
export interface BossBonePiece {
  readonly name: string;
  readonly mesh: Mesh;
  readonly restPos: Vector3;
  readonly scatterOffset: Vector3;
  readonly scatterSpin: Vector3;
  readonly armSide: BossArmSide | null;
}

/**
 * 巨型古代石魔像分層 Object3D 骨架（企直總高約 15.0 m，面朝本地 -Z）：
 * pelvis → spine → chest → head（雙眼）／corePivot（弱點核心＋開合護岩）／shoulderL/R → upperArm → forearm → fist
 * pelvis → thighL/R → shinL/R → footL/R
 * 全體岩石合併為每骨骼 1 個 Mesh（總計 ~19 draw calls，遠低於 25 上限）。
 */
export class BossRig {
  readonly root = new Group();
  readonly pelvis = new Object3D();
  readonly spine = new Object3D();
  readonly chest = new Object3D();
  readonly head = new Object3D();
  readonly corePivot = new Object3D();
  readonly coreFlapL = new Object3D();
  readonly coreFlapR = new Object3D();

  readonly shoulderL = new Object3D();
  readonly upperArmL = new Object3D();
  readonly forearmL = new Object3D();
  readonly fistL = new Object3D();

  readonly shoulderR = new Object3D();
  readonly upperArmR = new Object3D();
  readonly forearmR = new Object3D();
  readonly fistR = new Object3D();

  readonly thighL = new Object3D();
  readonly shinL = new Object3D();
  readonly footL = new Object3D();

  readonly thighR = new Object3D();
  readonly shinR = new Object3D();
  readonly footR = new Object3D();

  /** 全部可組裝／崩塌的岩石件（供開局破土組裝與斷臂／死亡崩碎取樣） */
  readonly pieces: BossBonePiece[] = [];
  private readonly decorMesh: Mesh;
  private readonly coreMesh: Mesh;
  private readonly eyesMesh: Mesh;
  private readonly ownedGeos: { dispose(): void }[] = [];

  constructor(private readonly mats: BossMaterialSet) {
    this.root.name = 'stoneGolemRig';
    this.pelvis.name = 'pelvis';
    this.spine.name = 'spine';
    this.chest.name = 'chest';
    this.head.name = 'head';
    this.corePivot.name = 'corePivot';
    this.coreFlapL.name = 'coreFlapL';
    this.coreFlapR.name = 'coreFlapR';
    this.shoulderL.name = 'shoulderL';
    this.upperArmL.name = 'upperArmL';
    this.forearmL.name = 'forearmL';
    this.fistL.name = 'fistL';
    this.shoulderR.name = 'shoulderR';
    this.upperArmR.name = 'upperArmR';
    this.forearmR.name = 'forearmR';
    this.fistR.name = 'fistR';
    this.thighL.name = 'thighL';
    this.shinL.name = 'shinL';
    this.footL.name = 'footL';
    this.thighR.name = 'thighR';
    this.shinR.name = 'shinR';
    this.footR.name = 'footR';

    // 1) 建立大猩猩巨人比例骨架樞軸（寬肩厚胸、細頭前探、雙臂粗長過膝、粗短下盤；腳底 y = 0，肩頂／頭頂 ≈ 15.0 m）
    this.pelvis.position.set(0, 5.85, 0);
    this.spine.position.set(0, 1.45, 0);
    this.chest.position.set(0, 2.25, -0.15); // 世界 y ≈ 9.55
    this.head.position.set(0, 3.25, -1.05); // 細頭微前探埋於巨肩之間
    this.corePivot.position.set(0, 0.35, -2.25);
    this.coreFlapL.position.set(-1.22, 0.35, -2.42);
    this.coreFlapR.position.set(1.22, 0.35, -2.42);

    this.shoulderL.position.set(-4.35, 1.95, 0.05);
    this.upperArmL.position.set(-0.55, -0.55, 0);
    this.forearmL.position.set(0, -3.95, -0.05);
    this.fistL.position.set(0, -3.75, -0.2);

    this.shoulderR.position.set(4.35, 1.95, 0.05);
    this.upperArmR.position.set(0.55, -0.55, 0);
    this.forearmR.position.set(0, -3.95, -0.05);
    this.fistR.position.set(0, -3.75, -0.2);

    this.thighL.position.set(-1.95, -0.35, 0);
    this.shinL.position.set(0, -2.65, 0.12);
    this.footL.position.set(0, -2.45, -0.25);

    this.thighR.position.set(1.95, -0.35, 0);
    this.shinR.position.set(0, -2.65, 0.12);
    this.footR.position.set(0, -2.45, -0.25);

    // 掛載階層
    this.root.add(this.pelvis);
    this.pelvis.add(this.spine, this.thighL, this.thighR);
    this.spine.add(this.chest);
    this.chest.add(this.head, this.corePivot, this.coreFlapL, this.coreFlapR, this.shoulderL, this.shoulderR);
    this.shoulderL.add(this.upperArmL);
    this.upperArmL.add(this.forearmL);
    this.forearmL.add(this.fistL);
    this.shoulderR.add(this.upperArmR);
    this.upperArmR.add(this.forearmR);
    this.forearmR.add(this.fistR);
    this.thighL.add(this.shinL);
    this.shinL.add(this.footL);
    this.thighR.add(this.shinR);
    this.shinR.add(this.footR);

    // 2) 裝配全部岩石部件
    this.buildBodyRocks();
    this.buildLimbRocks();

    // 3) 胸口弱點核心、頭部雙眼與肩背青苔／草／樹根／斷柱（共 3 個 Mesh）
    const coreGeo = buildCoreCrystalGeo();
    this.ownedGeos.push(coreGeo);
    this.coreMesh = new Mesh(coreGeo, mats.coreGlow);
    this.coreMesh.name = 'bossCoreCrystal';
    this.corePivot.add(this.coreMesh);

    const eyesGeo = buildTwinEyesGeo();
    this.ownedGeos.push(eyesGeo);
    this.eyesMesh = new Mesh(eyesGeo, mats.coreGlow);
    this.eyesMesh.name = 'bossEyes';
    this.head.add(this.eyesMesh);

    const decorGeo = buildShoulderBackDecorGeo();
    this.ownedGeos.push(decorGeo);
    this.decorMesh = new Mesh(decorGeo, mats.mossDecor);
    this.decorMesh.name = 'bossShoulderBackDecor';
    this.decorMesh.castShadow = true;
    this.decorMesh.receiveShadow = true;
    this.chest.add(this.decorMesh);
  }

  /** 裝配頭、胸（含核心石框）、護岩板、脊椎、盆骨等中軸岩石（每部位以一大塊硬劈面主岩為主體，關節以石縫＋符文光密合） */
  private buildBodyRocks(): void {
    // 盆骨：一大塊寬厚梯形主岩＋左右髖關節符文石縫核（封閉髖部空隙）
    this.addPiece('pelvisRock', this.pelvis, [
      { scale: [2.75, 1.35, 1.85], pos: [0, 0.05, 0], seed: 101, tone: 0.88, taperY: -0.14, shape: 'monolith' },
      { scale: [0.85, 0.62, 0.72], pos: [0.0, -0.58, -1.15], rot: [0.18, 0.05, 0], seed: 104, tone: 0.78, shape: 'angular' },
      { scale: [1.35, 0.58, 1.30], pos: [-1.85, -0.48, 0], seed: 105, shape: 'jointCore', isRuneChannel: true },
      { scale: [1.35, 0.58, 1.30], pos: [1.85, -0.48, 0], seed: 106, shape: 'jointCore', isRuneChannel: true },
    ], new Vector3(0, -6.5, 0.8), null);

    // 脊椎：單塊厚實腰柱岩＋上下腰縫符文核（緊密銜接盆骨與胸腔）
    this.addPiece('spineRock', this.spine, [
      { scale: [2.05, 1.65, 1.58], pos: [0, 0.78, 0.12], seed: 111, tone: 0.84, taperY: 0.18, shape: 'monolith' },
      { scale: [1.95, 0.28, 1.48], pos: [0, 0.05, 0.08], seed: 112, shape: 'jointCore', isRuneChannel: true },
      { scale: [2.25, 0.24, 1.62], pos: [0, 1.55, 0.10], seed: 113, shape: 'jointCore', isRuneChannel: true },
    ], new Vector3(0.4, -7.8, -0.6), null);

    // 寬大厚重胸腔：單一巨型倒梯形劈面主胸岩＋背脊斜岩＋核心八角石框＋肩窩符文接縫
    this.addPiece('chestRock', this.chest, [
      { scale: [3.95, 2.55, 2.35], pos: [0, 0.95, 0.25], seed: 121, tone: 0.96, mossTop: 0.92, taperY: 0.24, shape: 'monolith' },
      // 背部斜切石脊強化厚重剪影
      { scale: [2.35, 1.55, 1.35], pos: [0, 1.85, 1.18], rot: [-0.26, 0, 0], seed: 122, tone: 1.02, mossTop: 0.95, shape: 'monolith' },
      // 左右肩窩符文接縫核（與巨肩完全銜接無縫隙）
      { scale: [1.45, 1.55, 1.45], pos: [-3.65, 1.55, 0.08], rot: [0, 0, 1.57], seed: 124, shape: 'jointCore', isRuneChannel: true },
      { scale: [1.45, 1.55, 1.45], pos: [3.65, 1.55, 0.08], rot: [0, 0, 1.57], seed: 125, shape: 'jointCore', isRuneChannel: true },
      // 胸口核心外圍厚重雕石框
      { scale: [1.52, 1.62, 0.68], pos: [0, 0.35, -1.96], seed: 126, tone: 0.94, shape: 'coreFrame' },
      // 胸前 4 道窄符文溝槽
      { scale: [0.12, 1.55, 0.12], pos: [-2.05, 1.18, -1.55], rot: [0.12, 0.22, 0.65], seed: 127, shape: 'runeStrip', isRuneChannel: true },
      { scale: [0.12, 1.55, 0.12], pos: [2.05, 1.18, -1.55], rot: [0.12, -0.22, -0.65], seed: 128, shape: 'runeStrip', isRuneChannel: true },
      { scale: [0.11, 1.05, 0.11], pos: [-1.62, -0.45, -1.48], rot: [-0.1, 0.18, -0.50], seed: 129, shape: 'runeStrip', isRuneChannel: true },
      { scale: [0.11, 1.05, 0.11], pos: [1.62, -0.45, -1.48], rot: [-0.1, -0.18, 0.50], seed: 130, shape: 'runeStrip', isRuneChannel: true },
    ], new Vector3(-0.6, -9.8, 0.5), null);

    // 胸口核心兩側可開合護岩板
    this.addPiece('coreFlapLRock', this.coreFlapL, [
      { scale: [0.85, 1.24, 0.44], pos: [0.20, 0, 0], rot: [0, 0.24, 0.10], seed: 131, tone: 0.92, shape: 'monolith' },
    ], new Vector3(-2.4, -9.5, -1.8), null);
    this.addPiece('coreFlapRRock', this.coreFlapR, [
      { scale: [0.85, 1.24, 0.44], pos: [-0.20, 0, 0], rot: [0, -0.24, -0.10], seed: 132, tone: 0.92, shape: 'monolith' },
    ], new Vector3(2.4, -9.5, -1.8), null);

    // 細頭（比胸肩明顯細小以凸顯巨人壓迫感）：單塊劈面頭岩＋厚重眉脊＋頸縫符文核
    this.addPiece('headRock', this.head, [
      { scale: [1.08, 1.08, 1.12], pos: [0, 0.10, 0.06], seed: 141, tone: 0.94, mossTop: 0.72, taperY: 0.12, shape: 'monolith' },
      { scale: [1.14, 0.34, 0.64], pos: [0, 0.44, -0.72], rot: [0.14, 0, 0], seed: 143, tone: 1.04, mossTop: 0.65, shape: 'monolith' },
      { scale: [0.95, 0.42, 0.92], pos: [0, -0.68, 0.12], seed: 144, shape: 'jointCore', isRuneChannel: true },
    ], new Vector3(0, -13.2, -1.2), null);
  }

  /** 裝配粗長大猩猩雙臂（每節一大塊硬劈主岩＋關節符文石縫無空隙）與厚實雙腿 */
  private buildLimbRocks(): void {
    const buildArm = (side: BossArmSide): void => {
      const s = side === 'left' ? -1 : 1;
      const baseSeed = side === 'left' ? 200 : 300;
      const sh = side === 'left' ? this.shoulderL : this.shoulderR;
      const up = side === 'left' ? this.upperArmL : this.upperArmR;
      const fo = side === 'left' ? this.forearmL : this.forearmR;
      const fi = side === 'left' ? this.fistL : this.fistR;

      // 巨肩岩甲：單塊厚重斜劈肩岩＋小嵌岩點綴＋肩底符文接縫核
      this.addPiece(`shoulder_${side}`, sh, [
        { scale: [2.08, 1.72, 2.05], pos: [s * 0.42, 0.55, 0], rot: [0.06, 0, -s * 0.16], seed: baseSeed + 1, tone: 1.02, mossTop: 0.95, taperY: 0.14, shape: 'monolith' },
        { scale: [0.68, 0.56, 0.62], pos: [s * 1.48, 0.15, 0.65], rot: [0.25, s * 0.35, 0.15], seed: baseSeed + 3, tone: 0.84, shape: 'angular' },
        { scale: [1.35, 0.42, 1.35], pos: [s * 0.42, -0.58, 0], seed: baseSeed + 4, shape: 'jointCore', isRuneChannel: true },
      ], new Vector3(s * 5.2, -11.4, 0.6), side);

      // 粗長上臂：單一大塊硬劈石柱（覆蓋肩至肘）＋肘關節符文石縫核
      this.addPiece(`upperArm_${side}`, up, [
        { scale: [1.42, 2.38, 1.44], pos: [0, -1.92, 0], seed: baseSeed + 11, tone: 0.90, taperY: 0.12, shape: 'monolith' },
        { scale: [1.26, 0.52, 1.28], pos: [0, -3.88, -0.04], seed: baseSeed + 13, shape: 'jointCore', isRuneChannel: true },
      ], new Vector3(s * 6.0, -9.2, -1.2), side);

      // 巨型前臂（比大腿更粗壯）：單一大塊下擴硬劈護臂岩＋雕刻石環＋腕部符文石縫核
      this.addPiece(`forearm_${side}`, fo, [
        { scale: [1.62, 2.28, 1.66], pos: [0, -1.85, -0.10], seed: baseSeed + 21, tone: 0.96, taperY: -0.18, shape: 'monolith' },
        { scale: [1.72, 0.64, 1.68], pos: [0, -1.55, -0.08], seed: baseSeed + 23, tone: 1.04, shape: 'carvedBand' },
        { scale: [1.76, 0.12, 1.72], pos: [0, -1.55, -0.08], seed: baseSeed + 24, shape: 'runeStrip', isRuneChannel: true, fistWeight: 0.8 },
        { scale: [1.46, 0.48, 1.46], pos: [0, -3.65, -0.16], seed: baseSeed + 25, shape: 'jointCore', isRuneChannel: true, fistWeight: 0.9 },
      ], new Vector3(s * 6.8, -6.2, 1.1), side);

      // 巨拳：一大塊厚重主拳岩＋4 塊指節棱岩＋拇指護岩＋拳背蓄力符文
      this.addPiece(`fist_${side}`, fi, [
        { scale: [1.86, 1.62, 1.88], pos: [0, -0.78, -0.16], seed: baseSeed + 31, tone: 1.02, taperY: -0.08, shape: 'monolith' },
        { scale: [0.54, 0.48, 0.60], pos: [s * 0.90, -1.42, -1.04], rot: [0.2, s * 0.15, 0], seed: baseSeed + 32, tone: 1.08, shape: 'knuckle' },
        { scale: [0.56, 0.50, 0.62], pos: [s * 0.30, -1.48, -1.12], rot: [0.15, 0, 0], seed: baseSeed + 33, tone: 1.04, shape: 'knuckle' },
        { scale: [0.54, 0.48, 0.60], pos: [-s * 0.30, -1.46, -1.08], rot: [0.15, -s * 0.1, 0], seed: baseSeed + 34, tone: 0.98, shape: 'knuckle' },
        { scale: [0.48, 0.44, 0.54], pos: [-s * 0.86, -1.38, -0.96], rot: [0.2, -s * 0.2, 0], seed: baseSeed + 35, tone: 0.94, shape: 'knuckle' },
        { scale: [0.62, 0.68, 0.66], pos: [-s * 1.24, -0.78, -0.58], rot: [0.1, -s * 0.3, s * 0.25], seed: baseSeed + 36, tone: 0.92, shape: 'knuckle' },
        { scale: [1.72, 0.13, 0.14], pos: [0, -0.96, -1.48], rot: [0, 0, 1.57], seed: baseSeed + 37, shape: 'runeStrip', isRuneChannel: true, fistWeight: 1.0 },
      ], new Vector3(s * 7.4, -3.5, -1.6), side);
    };

    const buildLeg = (side: BossArmSide): void => {
      const s = side === 'left' ? -1 : 1;
      const baseSeed = side === 'left' ? 400 : 500;
      const th = side === 'left' ? this.thighL : this.thighR;
      const sh = side === 'left' ? this.shinL : this.shinR;
      const ft = side === 'left' ? this.footL : this.footR;

      // 粗短大腿：單一大塊劈面腿岩＋膝關節符文石縫核
      this.addPiece(`thigh_${side}`, th, [
        { scale: [1.32, 1.62, 1.38], pos: [0, -1.28, 0], seed: baseSeed + 1, tone: 0.88, taperY: 0.12, shape: 'monolith' },
        { scale: [1.14, 0.48, 1.18], pos: [0, -2.58, 0.08], seed: baseSeed + 4, shape: 'jointCore', isRuneChannel: true },
      ], new Vector3(s * 3.1, -5.2, 0.9), null);

      // 小腿：單一大塊下擴硬劈護脛岩＋踝關節符文石縫核
      this.addPiece(`shin_${side}`, sh, [
        { scale: [1.26, 1.55, 1.32], pos: [0, -1.18, 0.04], seed: baseSeed + 11, tone: 0.85, taperY: -0.14, shape: 'monolith' },
        { scale: [1.10, 0.42, 1.12], pos: [0, -2.38, -0.15], seed: baseSeed + 13, shape: 'jointCore', isRuneChannel: true },
      ], new Vector3(s * 3.6, -2.8, -0.9), null);

      // 厚實石足：一大塊楔形底座岩＋前趾棱塊
      this.addPiece(`foot_${side}`, ft, [
        { scale: [1.62, 0.78, 2.22], pos: [0, -0.18, -0.42], seed: baseSeed + 21, tone: 0.82, taperY: -0.18, shape: 'monolith' },
        { scale: [0.80, 0.48, 0.78], pos: [s * 0.58, -0.26, -1.58], seed: baseSeed + 22, tone: 0.90, shape: 'knuckle' },
        { scale: [0.76, 0.46, 0.76], pos: [-s * 0.52, -0.26, -1.54], seed: baseSeed + 23, tone: 0.86, shape: 'knuckle' },
      ], new Vector3(s * 3.2, -0.8, -1.4), null);
    };

    buildArm('left');
    buildArm('right');
    buildLeg('left');
    buildLeg('right');
  }

  private addPiece(
    name: string,
    parent: Object3D,
    specs: readonly RockChunkSpec[],
    scatterOffset: Vector3,
    armSide: BossArmSide | null,
  ): void {
    const geo = mergeRockChunks(specs);
    this.ownedGeos.push(geo);
    const mesh = new Mesh(geo, this.mats.stoneRune);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    this.pieces.push({
      name,
      mesh,
      restPos: mesh.position.clone(),
      scatterOffset,
      scatterSpin: new Vector3(
        ((specs[0]?.seed ?? 1) % 7 - 3) * 0.45,
        (((specs[0]?.seed ?? 1) * 3) % 7 - 3) * 0.55,
        (((specs[0]?.seed ?? 1) * 5) % 7 - 3) * 0.40,
      ),
      armSide,
    });
  }

  /** 控制開局破土升起組裝進度（0 = 埋於地面四散碎塊，1 = 完整合成巨像） */
  setRiseAssembly(t: number): void {
    const inv = Math.max(0, 1 - t);
    const ease = inv * inv;
    for (const p of this.pieces) {
      p.mesh.position.copy(p.restPos).addScaledVector(p.scatterOffset, ease);
      p.mesh.rotation.set(
        p.scatterSpin.x * ease,
        p.scatterSpin.y * ease,
        p.scatterSpin.z * ease,
      );
    }
    const coreScale = Math.max(0.01, Math.min(1, (t - 0.35) / 0.55));
    this.coreMesh.scale.setScalar(coreScale);
    this.eyesMesh.scale.setScalar(Math.max(0.01, Math.min(1, (t - 0.55) / 0.35)));
    this.decorMesh.visible = t > 0.25;
  }

  /** 設定指定手臂是否完好；被打爆時隱藏該臂岩石並回傳各節點世界座標以生成動態碎片 */
  setArmIntact(side: BossArmSide, intact: boolean): Vector3[] {
    const positions: Vector3[] = [];
    this.root.updateMatrixWorld(true);
    for (const p of this.pieces) {
      if (p.armSide !== side) continue;
      if (!intact && p.mesh.visible) {
        const w = new Vector3();
        p.mesh.getWorldPosition(w);
        positions.push(w);
      }
      p.mesh.visible = intact;
    }
    return positions;
  }

  /** 死亡崩塌階段：依進度逐塊隱藏身體岩石，並回傳本幀剛脫落的石塊世界座標 */
  collapsePiecesByProgress(progress: number, droppedFlags: boolean[]): Vector3[] {
    const newlyDropped: Vector3[] = [];
    this.root.updateMatrixWorld(true);
    const n = this.pieces.length;
    for (let i = 0; i < n; i++) {
      const p = this.pieces[i]!;
      if (droppedFlags[i] || !p.mesh.visible) continue;
      const threshold = 0.22 + (i / Math.max(1, n)) * 0.62;
      if (progress >= threshold) {
        droppedFlags[i] = true;
        const w = new Vector3();
        p.mesh.getWorldPosition(w);
        newlyDropped.push(w);
        p.mesh.visible = false;
      }
    }
    if (progress >= 0.68) {
      this.decorMesh.visible = false;
      this.coreMesh.visible = false;
      this.eyesMesh.visible = false;
    }
    return newlyDropped;
  }

  /** 全部岩石與裝飾恢復顯示（對局重開用） */
  restoreAllPieces(): void {
    for (const p of this.pieces) {
      p.mesh.visible = true;
      p.mesh.position.copy(p.restPos);
      p.mesh.rotation.set(0, 0, 0);
    }
    this.decorMesh.visible = true;
    this.coreMesh.visible = true;
    this.coreMesh.scale.setScalar(1);
    this.eyesMesh.visible = true;
    this.eyesMesh.scale.setScalar(1);
  }

  getCoreWorldPos(out: Vector3): Vector3 {
    this.corePivot.getWorldPosition(out);
    return out;
  }

  getFistWorldPos(side: BossArmSide, out: Vector3): Vector3 {
    (side === 'left' ? this.fistL : this.fistR).getWorldPosition(out);
    return out;
  }

  getFootWorldPos(side: BossArmSide, out: Vector3): Vector3 {
    (side === 'left' ? this.footL : this.footR).getWorldPosition(out);
    return out;
  }

  getHeadWorldPos(out: Vector3): Vector3 {
    this.head.getWorldPosition(out);
    return out;
  }

  dispose(): void {
    for (const g of this.ownedGeos) g.dispose();
    this.ownedGeos.length = 0;
    this.root.clear();
  }
}
