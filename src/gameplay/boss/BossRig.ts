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

    // 1) 建立分層骨架樞軸位置（企直腳底 y = 0，頭頂 y ≈ 15.0 m）
    this.pelvis.position.set(0, 6.2, 0);
    this.spine.position.set(0, 1.5, 0);
    this.chest.position.set(0, 2.2, 0); // 世界 y ≈ 9.9
    this.head.position.set(0, 3.55, -0.45); // 世界 y ≈ 13.45，頭頂 ≈ 15.0
    this.corePivot.position.set(0, 0.3, -2.05);
    this.coreFlapL.position.set(-1.15, 0.3, -2.25);
    this.coreFlapR.position.set(1.15, 0.3, -2.25);

    this.shoulderL.position.set(-3.8, 1.65, 0.05);
    this.upperArmL.position.set(-0.55, -0.5, 0);
    this.forearmL.position.set(0, -3.55, 0);
    this.fistL.position.set(0, -3.15, -0.15);

    this.shoulderR.position.set(3.8, 1.65, 0.05);
    this.upperArmR.position.set(0.55, -0.5, 0);
    this.forearmR.position.set(0, -3.55, 0);
    this.fistR.position.set(0, -3.15, -0.15);

    this.thighL.position.set(-1.75, -0.4, 0);
    this.shinL.position.set(0, -2.85, 0.15);
    this.footL.position.set(0, -2.65, -0.25);

    this.thighR.position.set(1.75, -0.4, 0);
    this.shinR.position.set(0, -2.85, 0.15);
    this.footR.position.set(0, -2.65, -0.25);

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

  /** 裝配頭、胸（含核心石框）、護岩板、脊椎、盆骨等中軸岩石（每部位 1–3 塊劈面巨岩＋嵌入小岩＋窄符文線） */
  private buildBodyRocks(): void {
    // 盆骨（2 塊寬厚劈面基岩＋側嵌小岩）
    this.addPiece('pelvisRock', this.pelvis, [
      { scale: [2.25, 1.25, 1.65], pos: [0, 0, 0], seed: 101, detail: 2, tone: 0.90 },
      { scale: [1.45, 0.85, 1.32], pos: [-1.12, 0.25, 0.18], rot: [0.1, 0.22, 0.18], seed: 102, detail: 1, tone: 0.84 },
      { scale: [1.45, 0.85, 1.32], pos: [1.12, 0.25, 0.18], rot: [0.1, -0.22, -0.18], seed: 103, detail: 1, tone: 0.87 },
      { scale: [0.68, 0.45, 0.58], pos: [0.0, -0.55, -0.95], rot: [0.2, 0.1, 0.0], seed: 104, detail: 1, tone: 0.78 },
    ], new Vector3(0, -6.5, 0.8), null);

    // 脊椎（2 塊窄腰劈面岩＋1 道狹窄腰部接縫符文條）
    this.addPiece('spineRock', this.spine, [
      { scale: [1.62, 1.32, 1.32], pos: [0, 0.48, 0.15], seed: 111, detail: 2, tone: 0.84 },
      { scale: [1.18, 0.92, 1.15], pos: [0, 1.18, 0.34], seed: 112, detail: 1, tone: 0.92 },
      { scale: [2.15, 0.14, 1.55], pos: [0, 0.82, 0.16], seed: 113, shape: 'runeStrip', isRuneChannel: true },
    ], new Vector3(0.4, -7.8, -0.6), null);

    // 寬大厚重胸腔（3 塊劈面巨岩＋嵌入小石＋核心八角石框＋少數窄符文刻線）
    this.addPiece('chestRock', this.chest, [
      { scale: [3.25, 2.15, 2.02], pos: [0, 0.78, 0.48], seed: 121, detail: 2, tone: 0.96, mossTop: 0.8 },
      { scale: [2.05, 1.52, 1.52], pos: [-1.88, 1.28, -0.12], rot: [0.12, 0.26, 0.20], seed: 122, detail: 2, tone: 1.04, mossTop: 0.9 },
      { scale: [2.05, 1.52, 1.52], pos: [1.88, 1.28, -0.12], rot: [0.12, -0.26, -0.20], seed: 123, detail: 2, tone: 0.98, mossTop: 0.9 },
      // 嵌入式稜角小岩增加輪廓層次
      { scale: [0.82, 0.65, 0.72], pos: [-2.75, 0.25, -0.65], rot: [0.3, 0.5, -0.2], seed: 124, detail: 1, tone: 0.86 },
      { scale: [0.78, 0.62, 0.68], pos: [2.68, 0.35, -0.62], rot: [-0.2, -0.4, 0.25], seed: 125, detail: 1, tone: 0.88 },
      // 胸口核心外圍厚重雕石框（stone frame around chest core）
      { scale: [1.46, 1.56, 0.62], pos: [0, 0.30, -1.78], seed: 126, tone: 0.94, shape: 'coreFrame' },
      // 胸前 4 道細窄雕刻符文溝槽（斜向延伸，總面積極小）
      { scale: [0.11, 1.35, 0.10], pos: [-1.72, 1.08, -1.32], rot: [0.12, 0.25, 0.68], seed: 127, shape: 'runeStrip', isRuneChannel: true },
      { scale: [0.11, 1.35, 0.10], pos: [1.72, 1.08, -1.32], rot: [0.12, -0.25, -0.68], seed: 128, shape: 'runeStrip', isRuneChannel: true },
      { scale: [0.10, 0.95, 0.10], pos: [-1.42, -0.42, -1.28], rot: [-0.1, 0.18, -0.52], seed: 129, shape: 'runeStrip', isRuneChannel: true },
      { scale: [0.10, 0.95, 0.10], pos: [1.42, -0.42, -1.28], rot: [-0.1, -0.18, 0.52], seed: 130, shape: 'runeStrip', isRuneChannel: true },
    ], new Vector3(-0.6, -9.8, 0.5), null);

    // 胸口核心兩側可開合護岩板（光束蓄力時外展）
    this.addPiece('coreFlapLRock', this.coreFlapL, [
      { scale: [0.78, 1.12, 0.42], pos: [0.18, 0, 0], rot: [0, 0.26, 0.12], seed: 131, detail: 1, tone: 0.92 },
    ], new Vector3(-2.4, -9.5, -1.8), null);
    this.addPiece('coreFlapRRock', this.coreFlapR, [
      { scale: [0.78, 1.12, 0.42], pos: [-0.18, 0, 0], rot: [0, -0.26, -0.12], seed: 132, detail: 1, tone: 0.92 },
    ], new Vector3(2.4, -9.5, -1.8), null);

    // 頭部（2 塊古拙雕面巨岩＋突出的眉脊護岩遮掩狹窄雙眼縫＋窄頸縫）
    this.addPiece('headRock', this.head, [
      { scale: [1.42, 1.32, 1.32], pos: [0, 0.12, 0.05], seed: 141, detail: 2, tone: 0.95, mossTop: 0.7 },
      { scale: [1.35, 0.42, 0.72], pos: [0, 0.52, -0.82], rot: [0.12, 0, 0], seed: 143, detail: 1, tone: 1.02, mossTop: 0.6 },
      { scale: [1.08, 0.62, 1.02], pos: [0, 1.08, 0.18], rot: [-0.15, 0, 0], seed: 142, detail: 1, tone: 1.05, mossTop: 0.85 },
      { scale: [1.18, 0.11, 1.02], pos: [0, -0.78, 0.0], seed: 144, shape: 'runeStrip', isRuneChannel: true },
    ], new Vector3(0, -13.2, -1.2), null);
  }

  /** 裝配雙臂（可獨立破壞，含前臂雕石環與拳頭指節岩）與雙腿劈面巨岩 */
  private buildLimbRocks(): void {
    const buildArm = (side: BossArmSide): void => {
      const s = side === 'left' ? -1 : 1;
      const baseSeed = side === 'left' ? 200 : 300;
      const sh = side === 'left' ? this.shoulderL : this.shoulderR;
      const up = side === 'left' ? this.upperArmL : this.upperArmR;
      const fo = side === 'left' ? this.forearmL : this.forearmR;
      const fi = side === 'left' ? this.fistL : this.fistR;

      // 巨肩岩甲（2 塊劈面巨岩＋嵌入小岩＋肩部窄縫）
      this.addPiece(`shoulder_${side}`, sh, [
        { scale: [1.55, 1.35, 1.55], pos: [s * 0.25, 0.45, 0], seed: baseSeed + 1, detail: 2, tone: 1.02, mossTop: 0.9 },
        { scale: [1.05, 0.95, 1.15], pos: [s * 0.95, 0.85, -0.2], rot: [0.1, 0, -s * 0.35], seed: baseSeed + 2, detail: 1, tone: 0.92, mossTop: 0.75 },
        { scale: [0.58, 0.48, 0.54], pos: [s * 1.12, 0.12, 0.62], rot: [0.3, s * 0.4, 0.2], seed: baseSeed + 3, detail: 1, tone: 0.84 },
        { scale: [0.12, 1.25, 0.12], pos: [s * 0.15, 0.10, -0.95], rot: [0.2, 0, s * 0.4], seed: baseSeed + 4, shape: 'runeStrip', isRuneChannel: true },
      ], new Vector3(s * 5.2, -11.4, 0.6), side);

      // 上臂（2 塊劈面岩＋肘部窄縫）
      this.addPiece(`upperArm_${side}`, up, [
        { scale: [1.05, 1.85, 1.08], pos: [0, -1.55, 0], seed: baseSeed + 11, detail: 2, tone: 0.90 },
        { scale: [0.82, 0.92, 0.88], pos: [s * 0.35, -2.65, 0.15], seed: baseSeed + 12, detail: 1, tone: 0.84 },
        { scale: [0.10, 1.15, 0.10], pos: [s * 0.72, -1.55, -0.35], rot: [0, 0, s * 0.08], seed: baseSeed + 13, shape: 'runeStrip', isRuneChannel: true },
      ], new Vector3(s * 6.0, -9.2, -1.2), side);

      // 前臂（2 塊粗壯護岩＋雕刻石環 carvedBand＋2 道窄符文刻線）
      this.addPiece(`forearm_${side}`, fo, [
        { scale: [1.22, 1.85, 1.25], pos: [0, -1.45, -0.08], seed: baseSeed + 21, detail: 2, tone: 0.96 },
        { scale: [0.95, 1.15, 0.92], pos: [s * 0.42, -2.15, 0.18], seed: baseSeed + 22, detail: 1, tone: 0.88 },
        { scale: [1.34, 0.56, 1.32], pos: [0, -1.35, -0.06], seed: baseSeed + 23, tone: 1.04, shape: 'carvedBand' },
        { scale: [1.38, 0.10, 1.36], pos: [0, -1.35, -0.06], seed: baseSeed + 24, shape: 'runeStrip', isRuneChannel: true, fistWeight: 0.75 },
        { scale: [0.10, 1.25, 0.10], pos: [s * 0.86, -1.75, -0.42], rot: [0.05, 0, s * 0.12], seed: baseSeed + 25, shape: 'runeStrip', isRuneChannel: true, fistWeight: 0.8 },
      ], new Vector3(s * 6.8, -6.2, 1.1), side);

      // 重拳（主拳核＋4 塊突出指節棱岩 knuckle＋拇指護岩＋窄指節符文縫）
      this.addPiece(`fist_${side}`, fi, [
        { scale: [1.46, 1.32, 1.48], pos: [0, -0.62, -0.12], seed: baseSeed + 31, detail: 2, tone: 1.02 },
        // 4 塊突出拳頭指節岩（fist knuckle rocks）
        { scale: [0.46, 0.42, 0.52], pos: [s * 0.72, -1.18, -0.78], rot: [0.2, s * 0.15, 0], seed: baseSeed + 32, detail: 1, tone: 1.08, shape: 'knuckle' },
        { scale: [0.48, 0.44, 0.54], pos: [s * 0.24, -1.24, -0.86], rot: [0.15, 0, 0], seed: baseSeed + 33, detail: 1, tone: 1.04, shape: 'knuckle' },
        { scale: [0.46, 0.42, 0.52], pos: [-s * 0.24, -1.22, -0.82], rot: [0.15, -s * 0.1, 0], seed: baseSeed + 34, detail: 1, tone: 0.98, shape: 'knuckle' },
        { scale: [0.42, 0.38, 0.48], pos: [-s * 0.68, -1.15, -0.70], rot: [0.2, -s * 0.2, 0], seed: baseSeed + 35, detail: 1, tone: 0.94, shape: 'knuckle' },
        // 側方拇指護岩
        { scale: [0.52, 0.58, 0.56], pos: [-s * 0.98, -0.65, -0.45], rot: [0.1, -s * 0.3, s * 0.25], seed: baseSeed + 36, detail: 1, tone: 0.92, shape: 'knuckle' },
        // 拳背與腕縫窄符文溝槽（重拳蓄力時增亮）
        { scale: [1.42, 0.11, 0.12], pos: [0, -0.82, -1.16], rot: [0, 0, 1.57], seed: baseSeed + 37, shape: 'runeStrip', isRuneChannel: true, fistWeight: 1.0 },
        { scale: [1.35, 0.10, 1.32], pos: [0, -0.05, -0.12], seed: baseSeed + 38, shape: 'runeStrip', isRuneChannel: true, fistWeight: 1.0 },
      ], new Vector3(s * 7.4, -3.5, -1.6), side);
    };

    const buildLeg = (side: BossArmSide): void => {
      const s = side === 'left' ? -1 : 1;
      const baseSeed = side === 'left' ? 400 : 500;
      const th = side === 'left' ? this.thighL : this.thighR;
      const sh = side === 'left' ? this.shinL : this.shinR;
      const ft = side === 'left' ? this.footL : this.footR;

      this.addPiece(`thigh_${side}`, th, [
        { scale: [1.35, 1.75, 1.42], pos: [0, -1.35, 0], seed: baseSeed + 1, detail: 2, tone: 0.88 },
        { scale: [1.02, 0.95, 1.12], pos: [s * 0.25, -2.35, -0.22], seed: baseSeed + 2, detail: 1, tone: 0.95 },
        { scale: [0.62, 0.52, 0.58], pos: [s * 0.85, -1.15, 0.35], rot: [0.2, s * 0.4, 0.1], seed: baseSeed + 3, detail: 1, tone: 0.82 },
        { scale: [1.22, 0.10, 1.18], pos: [0, -2.55, -0.10], seed: baseSeed + 4, shape: 'runeStrip', isRuneChannel: true },
      ], new Vector3(s * 3.1, -5.2, 0.9), null);

      this.addPiece(`shin_${side}`, sh, [
        { scale: [1.28, 1.65, 1.32], pos: [0, -1.25, 0.05], seed: baseSeed + 11, detail: 2, tone: 0.85 },
        { scale: [0.68, 0.72, 0.65], pos: [s * 0.45, -0.85, -0.68], rot: [0.15, s * 0.2, 0], seed: baseSeed + 12, detail: 1, tone: 0.92 },
      ], new Vector3(s * 3.6, -2.8, -0.9), null);

      this.addPiece(`foot_${side}`, ft, [
        { scale: [1.55, 0.72, 2.05], pos: [0, -0.12, -0.35], seed: baseSeed + 21, detail: 2, tone: 0.82 },
        { scale: [0.78, 0.46, 0.76], pos: [s * 0.55, -0.22, -1.45], seed: baseSeed + 22, detail: 1, tone: 0.90, shape: 'knuckle' },
        { scale: [0.74, 0.44, 0.74], pos: [-s * 0.48, -0.22, -1.42], seed: baseSeed + 23, detail: 1, tone: 0.86, shape: 'knuckle' },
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
