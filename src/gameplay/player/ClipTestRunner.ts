import { Vector2, Vector3 } from 'three';
import { buildArenaBuildings } from '../../arena/destruction/arenaBuildings';
import type { StaticBoxSpec } from '../../arena/destruction/types';
import type { Input } from '../../core/Input';
import { FIXED_DT } from '../../core/Time';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import {
  CHAR_CAPSULE_HALF_HEIGHT, CHAR_CAPSULE_RADIUS, isInsideMainIslandSurface,
  resolveCharacterPairSeparation, sampleVisualGroundY,
} from '../character/CharacterPhysics';
import type { CharacterRenderStats } from '../character/KayKitRig';
import type { Opponent } from '../opponent/Opponent';
import type { MageAvatar } from './MageAvatar';
import type { PlayerController } from './PlayerController';

export interface ClipTestCaseResult {
  readonly label: string;
  readonly kind: 'building-face' | 'opponent' | 'head-on';
  readonly steps: number;
  readonly maxPenetrationM: number;
  readonly minClearanceM: number;
}

export interface ClipTestReport {
  readonly passed: boolean;
  readonly thresholdM: number;
  readonly maxPenetrationM: number;
  readonly maxBuildingPenetrationM: number;
  readonly maxOpponentPenetrationM: number;
  readonly maxFootErrorM: number;
  readonly capsuleRadiusM: number;
  readonly capsuleHeightM: number;
  readonly playerStats: CharacterRenderStats;
  readonly opponentStats: CharacterRenderStats;
  readonly cases: readonly ClipTestCaseResult[];
}

export interface ClipTestContext {
  readonly physics: PhysicsWorld;
  readonly input: Input;
  readonly player: PlayerController;
  readonly avatar: MageAvatar;
  readonly opponent: Opponent;
  readonly playerAlive: boolean;
}

/** 計算角色膠囊（直立線段）與旋轉靜態方盒碰撞體的穿透深度（m，0 = 無穿透） */
function capsuleBoxPenetration(
  px: number, py: number, pz: number, box: StaticBoxSpec,
): { pen: number; clearance: number } {
  const dx = px - box.x;
  const dz = pz - box.z;
  const c = Math.cos(-box.yaw);
  const s = Math.sin(-box.yaw);
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;

  const capBotY = py + CHAR_CAPSULE_RADIUS;
  const capTopY = py + CHAR_CAPSULE_RADIUS + CHAR_CAPSULE_HALF_HEIGHT * 2;
  const boxMinY = box.y - box.hy;
  const boxMaxY = box.y + box.hy;

  // 垂直軸線段到方盒 Y 區間的最短距離
  let dy = 0;
  if (capTopY < boxMinY) dy = boxMinY - capTopY;
  else if (capBotY > boxMaxY) dy = capBotY - boxMaxY;

  const qx = Math.max(0, Math.abs(lx) - box.hx);
  const qz = Math.max(0, Math.abs(lz) - box.hz);
  const outsideDist = Math.hypot(qx, dy, qz);

  if (outsideDist > 0) {
    const pen = Math.max(0, CHAR_CAPSULE_RADIUS - outsideDist);
    return { pen, clearance: outsideDist - CHAR_CAPSULE_RADIUS };
  }
  // 膠囊軸心已進入盒內：計算距離最近盒面的深度
  const insideDepth = Math.min(box.hx - Math.abs(lx), box.hz - Math.abs(lz));
  const pen = CHAR_CAPSULE_RADIUS + Math.max(0, insideDepth);
  return { pen, clearance: -pen };
}

/** 計算主角與對手膠囊的水平重疊深度（m） */
function capsulePairPenetration(
  ax: number, ay: number, az: number, bx: number, by: number, bz: number,
): { pen: number; clearance: number } {
  if (Math.abs(ay - by) > CHAR_CAPSULE_HALF_HEIGHT * 2 + CHAR_CAPSULE_RADIUS * 2) {
    return { pen: 0, clearance: 99 };
  }
  const dist = Math.hypot(ax - bx, az - bz);
  const sumR = CHAR_CAPSULE_RADIUS * 2;
  return { pen: Math.max(0, sumR - dist), clearance: dist - sumR };
}

interface FaceProbe {
  readonly label: string;
  readonly box: StaticBoxSpec;
  readonly startX: number;
  readonly startZ: number;
  readonly yaw: number;
}

/** 為主浮空島上每棟建築的底層靜態碰撞面產生正面推進測試點 */
function collectMainIslandFaceProbes(): { allBoxes: StaticBoxSpec[]; probes: FaceProbe[] } {
  const buildings = buildArenaBuildings();
  const allBoxes: StaticBoxSpec[] = [];
  const probes: FaceProbe[] = [];
  const mainIds = new Set([0, 1, 2, 3, 4, 5]);
  const faceDirs: readonly { tag: string; nx: number; nz: number }[] = [
    { tag: '+Z', nx: 0, nz: 1 },
    { tag: '-Z', nx: 0, nz: -1 },
    { tag: '+X', nx: 1, nz: 0 },
    { tag: '-X', nx: -1, nz: 0 },
  ];

  for (const b of buildings) {
    for (const c of b.colliders) allBoxes.push(c);
    if (!mainIds.has(b.id)) continue;
    const baseBoxes = b.colliders.filter((c) => c.minLayer === 0);
    baseBoxes.forEach((box, bi) => {
      const cos = Math.cos(box.yaw);
      const sin = Math.sin(box.yaw);
      for (const f of faceDirs) {
        const wnx = f.nx * cos + f.nz * sin;
        const wnz = -f.nx * sin + f.nz * cos;
        const halfExtent = f.nx !== 0 ? box.hx : box.hz;
        const distOut = halfExtent + CHAR_CAPSULE_RADIUS + 1.55;
        const sx = box.x + wnx * distOut;
        const sz = box.z + wnz * distOut;
        if (!isInsideMainIslandSurface(sx, sz, 2.2)) continue;
        const sy = sampleVisualGroundY(sx, sz) + 0.02;
        if (allBoxes.some((ob) => capsuleBoxPenetration(sx, sy, sz, ob).pen > 0.001)) continue;
        // 朝向盒面法線反方向直撞
        const yaw = Math.atan2(wnx, wnz);
        probes.push({ label: `${b.name}#${bi}(${f.tag})`, box, startX: sx, startZ: sz, yaw });
      }
    });
  }
  return { allBoxes, probes };
}

/**
 * 除錯防穿模壓力測試（window.__game.debugClipTest）：
 * 依序將主角直行＋衝刺推向每棟主島建築各立面、靜止對手與雙方對衝各 2 秒（120 物理步），
 * 量度最大穿透深度（須 < 0.03 m）、雙腳貼地誤差與角色渲染統計。
 */
export function runDebugClipTest(ctx: ClipTestContext, stepsPerCase = 120): ClipTestReport {
  const { physics, input, player, avatar, opponent } = ctx;
  const savedPlayerPos = player.position;
  const savedPlayerYaw = player.yaw;
  const savedPlayerControls = player.controlsEnabled;
  const savedScript = player.scriptedInput;
  const savedOppPos = opponent.position.clone();
  const savedOppYaw = opponent.mover.yaw;
  const savedOppAi = opponent.aiEnabled;

  opponent.aiEnabled = false;
  player.controlsEnabled = true;

  const { allBoxes, probes } = collectMainIslandFaceProbes();
  const cases: ClipTestCaseResult[] = [];
  let maxBuildingPen = 0;
  let maxOppPen = 0;
  let maxFootError = 0;
  const moveFwd = new Vector2(0, 1);
  const startVec = new Vector3();
  const oppDir = new Vector3();

  // 1) 逐一推向主島所有建築立面（含第 40 步衝刺測撞牆）
  for (const pr of probes) {
    startVec.set(pr.startX, sampleVisualGroundY(pr.startX, pr.startZ) + 0.02, pr.startZ);
    player.teleport(startVec, pr.yaw);
    let caseMaxPen = 0;
    let caseMinClear = 99;
    for (let s = 0; s < stepsPerCase; s++) {
      player.scriptedInput = { move: moveFwd, sprint: s === 40 };
      player.fixedUpdate(FIXED_DT, input, pr.yaw);
      physics.step();
      const pt = player.body.translation();
      for (const box of allBoxes) {
        const res = capsuleBoxPenetration(pt.x, pt.y, pt.z, box);
        if (res.pen > caseMaxPen) caseMaxPen = res.pen;
        if (res.clearance < caseMinClear) caseMinClear = res.clearance;
      }
      if (s % 10 === 0) {
        physics.interpolate(1);
        avatar.update(FIXED_DT, {
          velocity: player.velocity, verticalSpeed: player.verticalSpeed,
          yaw: player.yaw, grounded: player.grounded, dashing: player.dashing, hovering: player.hovering,
        });
        if (avatar.footErrorM > maxFootError) maxFootError = avatar.footErrorM;
      }
    }
    if (caseMaxPen > maxBuildingPen) maxBuildingPen = caseMaxPen;
    cases.push({
      label: pr.label, kind: 'building-face', steps: stepsPerCase,
      maxPenetrationM: Number(caseMaxPen.toFixed(4)),
      minClearanceM: Number(caseMinClear.toFixed(4)),
    });
  }

  // 2) 主角直行＋衝刺撞向對手 + 3) 主角與對手相向對衝
  const runFighterCase = (label: string, kind: 'opponent' | 'head-on'): void => {
    const pStart = new Vector3(0, sampleVisualGroundY(0, 4.2) + 0.02, 4.2);
    const oStart = new Vector3(0, sampleVisualGroundY(0, 1.4) + 0.02, 1.4);
    player.teleport(pStart, 0);
    opponent.mover.reset(oStart, Math.PI);
    let caseMaxPen = 0;
    let caseMinClear = 99;
    for (let s = 0; s < stepsPerCase; s++) {
      player.scriptedInput = { move: moveFwd, sprint: s === 36 };
      player.fixedUpdate(FIXED_DT, input, 0);
      if (kind === 'head-on') {
        oppDir.set(0, 0, 1);
        opponent.mover.fixedUpdate(FIXED_DT, {
          moveDir: oppDir, faceYaw: Math.PI, wantDash: false, dashDir: oppDir, wantJump: false, holdHover: false,
        });
      } else {
        opponent.mover.fixedUpdate(FIXED_DT, null);
      }
      physics.step();
      resolveCharacterPairSeparation(
        physics,
        { body: player.body, collider: player.collider, controller: player.controller, alive: true, velocity: player.velocity },
        { body: opponent.mover.body, collider: opponent.mover.collider, controller: opponent.mover.controller, alive: opponent.alive, velocity: opponent.mover.velocity },
      );
      const pt = player.body.translation();
      const ot = opponent.mover.body.translation();
      const res = capsulePairPenetration(pt.x, pt.y, pt.z, ot.x, ot.y, ot.z);
      if (res.pen > caseMaxPen) caseMaxPen = res.pen;
      if (res.clearance < caseMinClear) caseMinClear = res.clearance;
    }
    if (caseMaxPen > maxOppPen) maxOppPen = caseMaxPen;
    cases.push({
      label, kind, steps: stepsPerCase,
      maxPenetrationM: Number(caseMaxPen.toFixed(4)),
      minClearanceM: Number(caseMinClear.toFixed(4)),
    });
  };
  runFighterCase('opponent-static', 'opponent');
  runFighterCase('opponent-head-on', 'head-on');

  // 還原測試前狀態
  player.scriptedInput = savedScript;
  player.controlsEnabled = savedPlayerControls;
  player.teleport(savedPlayerPos, savedPlayerYaw);
  opponent.mover.reset(savedOppPos, savedOppYaw);
  opponent.aiEnabled = savedOppAi;
  physics.interpolate(1);

  const maxPen = Math.max(maxBuildingPen, maxOppPen);
  const report: ClipTestReport = {
    passed: maxPen < 0.03,
    thresholdM: 0.03,
    maxPenetrationM: Number(maxPen.toFixed(4)),
    maxBuildingPenetrationM: Number(maxBuildingPen.toFixed(4)),
    maxOpponentPenetrationM: Number(maxOppPen.toFixed(4)),
    maxFootErrorM: Number(maxFootError.toFixed(4)),
    capsuleRadiusM: CHAR_CAPSULE_RADIUS,
    capsuleHeightM: CHAR_CAPSULE_HALF_HEIGHT * 2 + CHAR_CAPSULE_RADIUS * 2,
    playerStats: avatar.getRenderStats(),
    opponentStats: opponent.getRenderStats(),
    cases,
  };
  console.log(
    `[debugClipTest] ${report.passed ? 'PASS' : 'FAIL'} | maxPen=${report.maxPenetrationM}m (建築 ${report.maxBuildingPenetrationM}m / 對手 ${report.maxOpponentPenetrationM}m) | footErr=${report.maxFootErrorM}m | 主角 ${report.playerStats.drawCalls} DC / ${report.playerStats.triangles} tris | 對手 ${report.opponentStats.drawCalls} DC / ${report.opponentStats.triangles} tris`,
    report,
  );
  return report;
}
