import { Euler, Mesh, type PerspectiveCamera, Vector3, type WebGLRenderer } from 'three';
import type { QualityLevel } from '../../render/Quality';
import type { ArenaGround, GroundHeightMetrics, GroundMemoryBreakdownKB, GroundStats } from './ArenaGround';

interface PerformanceWithMemory extends Performance {
  readonly memory?: {
    readonly usedJSHeapSize: number;
    readonly totalJSHeapSize: number;
  };
}

export interface GroundColorSample {
  readonly hex: string;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface GroundDebugReport {
  readonly quality: QualityLevel;
  readonly near: {
    readonly cameraPos: readonly [number, number, number];
    readonly lookAt: readonly [number, number, number];
    readonly groundAvgColor: GroundColorSample;
    readonly grassPatchColor: GroundColorSample;
    readonly pathAreaColor: GroundColorSample;
  };
  /** 驗收基準機位（玩家 (-14, 3, 8)、yaw 2.4、pitch -0.1）地面取樣 */
  readonly playerBench: {
    readonly cameraPos: readonly [number, number, number];
    readonly yaw: number;
    readonly pitch: number;
    readonly groundAvgColor: GroundColorSample;
  };
  readonly overview: {
    readonly cameraPos: readonly [number, number, number];
    readonly lookAt: readonly [number, number, number];
    readonly islandAvgColor: GroundColorSample;
  };
  readonly maxHeight: GroundHeightMetrics;
  readonly memory: {
    readonly jsHeapUsedMB: number | null;
    readonly jsHeapTotalMB: number | null;
    readonly groundBuffersKB: GroundMemoryBreakdownKB;
  };
  readonly grassInstanceCount: number;
  readonly flowerInstanceCount: number;
  readonly stats: GroundStats;
  readonly drawCalls: {
    readonly groundMeshesVisible: number;
    readonly nearFrameDrawCalls: number;
    readonly overviewFrameDrawCalls: number;
  };
}

export interface GroundDebugContext {
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly ground: ArenaGround;
  readonly quality: QualityLevel;
  readonly renderOnce: () => void;
  readonly sampleColor: (x: number, y: number, w: number, h: number) => {
    r: number; g: number; b: number; hex: string;
  };
}

function countVisibleMeshes(ground: ArenaGround): number {
  let n = 0;
  ground.group.traverse((obj) => {
    if (obj instanceof Mesh && obj.visible) {
      let cur = obj.parent;
      let ok = true;
      while (cur) {
        if (!cur.visible) { ok = false; break; }
        cur = cur.parent;
      }
      if (ok) n++;
    }
  });
  return n;
}

function toSample(res: { r: number; g: number; b: number; hex: string }): GroundColorSample {
  return { hex: res.hex, r: res.r, g: res.g, b: res.b };
}

/**
 * 執行 T10b 地面驗收報告（window.__game.debugGroundReport()）：
 * 暫存鏡頭 → 切至固定近景鏡頭渲染並取地面／草地／石路平均色 → 切至固定俯瞰鏡頭取全島地面色 → 還原鏡頭，
 * 同步回傳草與花總實例數、各細節實例數與實際 draw calls。
 */
export function runGroundDebugReport(ctx: GroundDebugContext): GroundDebugReport {
  const cam = ctx.camera;
  const savedPos = cam.position.clone();
  const savedQuat = cam.quaternion.clone();
  const w = ctx.renderer.domElement.clientWidth || ctx.renderer.domElement.width || 1280;
  const h = ctx.renderer.domElement.clientHeight || ctx.renderer.domElement.height || 720;

  // 1) 固定近景鏡頭：貼近草地與主石路交界，檢視草密度、花叢、石板缺角與地面底色
  const nearPos: readonly [number, number, number] = [-4.2, 4.4, 14.2];
  const nearLook: readonly [number, number, number] = [0.6, 0.8, 3.2];
  cam.position.set(nearPos[0], nearPos[1], nearPos[2]);
  cam.lookAt(nearLook[0], nearLook[1], nearLook[2]);
  cam.updateMatrixWorld(true);
  ctx.ground.update(0.016, cam);
  ctx.renderOnce();
  const nearDrawCalls = ctx.renderer.info.render.calls;
  const nearGround = toSample(ctx.sampleColor(w * 0.15, h * 0.48, w * 0.70, h * 0.44));
  const nearGrass = toSample(ctx.sampleColor(w * 0.08, h * 0.52, w * 0.28, h * 0.36));
  const nearPath = toSample(ctx.sampleColor(w * 0.42, h * 0.56, w * 0.24, h * 0.34));

  // 1b) 驗收基準機位（對應玩家 (-14, 3, 8)、yaw 2.4、pitch -0.1 之第三身鏡頭）
  const benchYaw = 2.4;
  const benchPitch = -0.1;
  const benchFwd = new Vector3(0, 0, -1).applyEuler(new Euler(benchPitch, benchYaw, 0, 'YXZ'));
  const benchPivot = new Vector3(-14, 3 + 1.68, 8);
  const benchCam = benchPivot.clone().addScaledVector(benchFwd, -4.4);
  const benchPos: readonly [number, number, number] = [
    Number(benchCam.x.toFixed(2)),
    Number(benchCam.y.toFixed(2)),
    Number(benchCam.z.toFixed(2)),
  ];
  cam.position.copy(benchCam);
  cam.lookAt(benchPivot.clone().addScaledVector(benchFwd, 12));
  cam.updateMatrixWorld(true);
  ctx.ground.update(0.016, cam);
  ctx.renderOnce();
  const benchGround = toSample(ctx.sampleColor(w * 0.12, h * 0.54, w * 0.76, h * 0.38));

  // 2) 固定俯瞰鏡頭：高空俯視主浮空島，檢視全島草地色斑與自然彎曲石路格局
  const overPos: readonly [number, number, number] = [0, 56, 26];
  const overLook: readonly [number, number, number] = [0, 0, -2];
  cam.position.set(overPos[0], overPos[1], overPos[2]);
  cam.lookAt(overLook[0], overLook[1], overLook[2]);
  cam.updateMatrixWorld(true);
  ctx.ground.update(0.016, cam);
  ctx.renderOnce();
  const overviewDrawCalls = ctx.renderer.info.render.calls;
  const islandAvg = toSample(ctx.sampleColor(w * 0.24, h * 0.24, w * 0.52, h * 0.52));

  // 3) 還原原本鏡頭
  cam.position.copy(savedPos);
  cam.quaternion.copy(savedQuat);
  cam.updateMatrixWorld(true);
  ctx.ground.update(0.016, cam);
  ctx.renderOnce();

  const stats = ctx.ground.getStats();
  const maxHeight = ctx.ground.getHeightMetrics();
  const perfMem = (typeof performance !== 'undefined' ? (performance as PerformanceWithMemory).memory : undefined);
  return {
    quality: ctx.quality,
    near: {
      cameraPos: nearPos,
      lookAt: nearLook,
      groundAvgColor: nearGround,
      grassPatchColor: nearGrass,
      pathAreaColor: nearPath,
    },
    playerBench: {
      cameraPos: benchPos,
      yaw: benchYaw,
      pitch: benchPitch,
      groundAvgColor: benchGround,
    },
    overview: {
      cameraPos: overPos,
      lookAt: overLook,
      islandAvgColor: islandAvg,
    },
    maxHeight,
    memory: {
      jsHeapUsedMB: perfMem ? Number((perfMem.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null,
      jsHeapTotalMB: perfMem ? Number((perfMem.totalJSHeapSize / (1024 * 1024)).toFixed(1)) : null,
      groundBuffersKB: ctx.ground.getMemoryBreakdownKB(),
    },
    grassInstanceCount: stats.meadowGrass + stats.painterlyGrass,
    flowerInstanceCount: stats.flowers + stats.painterlyFlowers,
    stats,
    drawCalls: {
      groundMeshesVisible: countVisibleMeshes(ctx.ground),
      nearFrameDrawCalls: nearDrawCalls,
      overviewFrameDrawCalls: overviewDrawCalls,
    },
  };
}

export interface GroundSurfaceDebugReport {
  readonly quality: QualityLevel;
  readonly drawCalls: {
    readonly groundMeshesVisible: number;
    readonly frameTotalDrawCalls: number;
  };
  readonly instances: {
    readonly flagstones: number;
    readonly curbs: number;
    readonly roadsideGravel: number;
    readonly moss: number;
    readonly pebbles: number;
    readonly meadowGrass: number;
    readonly painterlyGrass: number;
    readonly flowers: number;
    readonly fallenLeaves: number;
    readonly mushrooms: number;
    readonly surfaceTotal: number;
    readonly total: number;
  };
  readonly programs: {
    readonly rendererTotal: number;
    readonly groundMaterials: number;
  };
}

/**
 * T15b 地面表面除錯摘要（window.__game.debugGroundSurface()）：
 * 同步回傳地面可見 draw calls、各類實例數（石板／路緣石／路邊碎石／青苔／草花細節）與著色器 program 數。
 */
export function runGroundSurfaceDebug(
  renderer: WebGLRenderer,
  ground: ArenaGround,
  quality: QualityLevel,
): GroundSurfaceDebugReport {
  const stats = ground.getStats();
  const uniqueMats = new Set<unknown>();
  ground.group.traverse((obj) => {
    if (obj instanceof Mesh) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) uniqueMats.add(m);
      } else {
        uniqueMats.add(obj.material);
      }
    }
  });
  const surfaceTotal = stats.flagstones + stats.curbs + stats.roadsideGravel + stats.moss + stats.pebbles;
  const total = surfaceTotal + stats.meadowGrass + stats.painterlyGrass
    + stats.flowers + stats.painterlyFlowers + stats.fallenLeaves + stats.mushrooms;
  return {
    quality,
    drawCalls: {
      groundMeshesVisible: countVisibleMeshes(ground),
      frameTotalDrawCalls: renderer.info.render.calls,
    },
    instances: {
      flagstones: stats.flagstones,
      curbs: stats.curbs,
      roadsideGravel: stats.roadsideGravel,
      moss: stats.moss,
      pebbles: stats.pebbles,
      meadowGrass: stats.meadowGrass,
      painterlyGrass: stats.painterlyGrass,
      flowers: stats.flowers + stats.painterlyFlowers,
      fallenLeaves: stats.fallenLeaves,
      mushrooms: stats.mushrooms,
      surfaceTotal,
      total,
    },
    programs: {
      rendererTotal: renderer.info.programs?.length ?? 0,
      groundMaterials: uniqueMats.size,
    },
  };
}
