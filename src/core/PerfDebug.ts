import {
  InstancedBufferGeometry, InstancedMesh, Line, Mesh, Points,
  type Object3D, type Scene, type WebGLRenderer,
} from 'three';

export type PerfGroupKey =
  | 'sky'
  | 'clouds'
  | 'distant islands'
  | 'buildings'
  | 'ground/flagstones'
  | 'grass'
  | 'island body'
  | 'props'
  | 'characters'
  | 'VFX'
  | 'debris'
  | 'other';

export interface PerfGroupRow {
  group: PerfGroupKey;
  drawCalls: number;
  triangles: number;
  shadowDrawCalls: number;
  shadowTriangles: number;
  noFrustumCull: number;
}

export interface PerfDebugReport {
  quality: string;
  renderScale: number;
  pixelRatio: number;
  groups: PerfGroupRow[];
  sceneTotal: { drawCalls: number; triangles: number; shadowDrawCalls: number; shadowTriangles: number };
  rendererInfo: {
    calls: number;
    triangles: number;
    points: number;
    lines: number;
    geometries: number;
    textures: number;
    programs: number;
  };
}

const GROUP_ORDER: readonly PerfGroupKey[] = [
  'sky', 'clouds', 'distant islands', 'buildings', 'ground/flagstones',
  'grass', 'island body', 'props', 'characters', 'VFX', 'debris', 'other',
];

/** 判斷物件於場景階層中屬於哪一個效能分類群組 */
function classifyObject(obj: Object3D, roots: PerfRoots): PerfGroupKey {
  let cur: Object3D | null = obj;
  while (cur) {
    if (cur === roots.sky) return 'sky';
    if (cur === roots.clouds) return 'clouds';
    if (cur === roots.avatar || cur === roots.opponent) return 'characters';
    if (cur === roots.vfx || cur === roots.skills) return 'VFX';
    const n = cur.name;
    if (n === 'distantIslands') return 'distant islands';
    if (n === 'fractureShards' || n === 'debrisParticles' || n === 'destructionGroundCracks') return 'debris';
    if (n === 'destructionSystem') return 'buildings';
    if (n === 'standardFlagstoneFloor' || n === 'plazaSlabs') return 'ground/flagstones';
    if (n === 'painterlyGrassField') return 'grass';
    if (n === 'islandTop' || n === 'islandUnderside') return 'island body';
    if (n === 'islandProps') return 'props';
    cur = cur.parent;
  }
  return 'other';
}

export interface PerfRoots {
  readonly sky: Object3D | null;
  readonly clouds: Object3D;
  readonly avatar: Object3D;
  readonly opponent: Object3D;
  readonly vfx: Object3D;
  readonly skills: Object3D;
}

/** 計算單一可見 Mesh 的有效三角形數量（含 drawRange 與 InstancedMesh / InstancedBufferGeometry） */
function countMeshTriangles(obj: Mesh): number {
  const geo = obj.geometry;
  const rawCount = geo.index ? geo.index.count : (geo.attributes['position']?.count ?? 0);
  const drawStart = Math.max(0, geo.drawRange.start);
  const drawCount = Math.min(Math.max(0, rawCount - drawStart), geo.drawRange.count);
  const baseTris = Math.floor(drawCount / 3);
  if (baseTris <= 0) return 0;
  if (obj instanceof InstancedMesh) return baseTris * Math.max(0, obj.count);
  if (geo instanceof InstancedBufferGeometry) return baseTris * Math.max(0, geo.instanceCount);
  return baseTris;
}

/** 遍歷場景統計各頂層群組之 Draw Calls 與三角形數，並彙整 renderer.info */
export function collectPerfDebugReport(
  scene: Scene,
  renderer: WebGLRenderer,
  roots: PerfRoots,
  meta: { quality: string; renderScale: number; pixelRatio: number },
): PerfDebugReport {
  const map = new Map<PerfGroupKey, PerfGroupRow>();
  for (const g of GROUP_ORDER) {
    map.set(g, { group: g, drawCalls: 0, triangles: 0, shadowDrawCalls: 0, shadowTriangles: 0, noFrustumCull: 0 });
  }

  const walk = (node: Object3D): void => {
    if (!node.visible) return;
    if (node instanceof Mesh) {
      const tris = countMeshTriangles(node);
      if (tris > 0) {
        const row = map.get(classifyObject(node, roots))!;
        row.drawCalls += 1;
        row.triangles += tris;
        if (node.castShadow) {
          row.shadowDrawCalls += 1;
          row.shadowTriangles += tris;
        }
        if (!node.frustumCulled) row.noFrustumCull += 1;
      }
    } else if (node instanceof Points || node instanceof Line) {
      const row = map.get(classifyObject(node, roots))!;
      row.drawCalls += 1;
      if (!node.frustumCulled) row.noFrustumCull += 1;
    }
    for (const child of node.children) walk(child);
  };
  walk(scene);

  const groups = GROUP_ORDER.map((g) => map.get(g)!).filter((r) => r.drawCalls > 0 || r.group !== 'other');
  const sceneTotal = { drawCalls: 0, triangles: 0, shadowDrawCalls: 0, shadowTriangles: 0 };
  for (const r of groups) {
    sceneTotal.drawCalls += r.drawCalls;
    sceneTotal.triangles += r.triangles;
    sceneTotal.shadowDrawCalls += r.shadowDrawCalls;
    sceneTotal.shadowTriangles += r.shadowTriangles;
  }

  const info = renderer.info;
  return {
    quality: meta.quality,
    renderScale: meta.renderScale,
    pixelRatio: meta.pixelRatio,
    groups,
    sceneTotal,
    rendererInfo: {
      calls: info.render.calls,
      triangles: info.render.triangles,
      points: info.render.points,
      lines: info.render.lines,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
    },
  };
}
