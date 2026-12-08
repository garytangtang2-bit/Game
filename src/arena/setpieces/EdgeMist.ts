import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Euler, Group,
  InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import { islandEdgeRadius } from '../islandGeo';
import {
  EDGE_MIST_PUFF_FRAG, EDGE_MIST_PUFF_VERT,
  EDGE_MIST_VEIL_FRAG, EDGE_MIST_VEIL_VERT,
} from './EdgeMistShaders';
import type { SetpiecePartStats } from './types';
import { createMistPuffGeometry } from './WaterfallGeo';

const RING_SEGS = 96;
const PUFF_COUNT_HIGH = 40;
const PUFF_COUNT_MEDIUM = 20;

/** 建立 2 層貼合 islandEdgeRadius(angle) 輪廓之環島霧帶幾何體（貼合雲海面 y <= -8.4，不遮擋拱洞與 8–12 m 瀑布） */
function buildEdgeMistRings(): { readonly geo: BufferGeometry; readonly singleLayerIndices: number } {
  const layers = [
    { rIn: 2.2, rOut: 14.0, yIn: -8.4, yOut: -12.6 },
    { rIn: 8.5, rOut: 26.0, yIn: -10.8, yOut: -15.4 },
  ] as const;
  const pos: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  let singleLayerIndices = 0;

  for (let li = 0; li < layers.length; li++) {
    const l = layers[li]!;
    const base = pos.length / 3;
    for (let i = 0; i <= RING_SEGS; i++) {
      const u = i / RING_SEGS;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const edge = islandEdgeRadius(a);
      const r0 = edge + l.rIn;
      const r1 = edge + l.rOut;
      pos.push(ca * r0, l.yIn, sa * r0, ca * r1, l.yOut, sa * r1);
      uv.push(u, 0, u, 1);
    }
    for (let i = 0; i < RING_SEGS; i++) {
      const v0 = base + i * 2;
      indices.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
    }
    if (li === 0) singleLayerIndices = indices.length;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return { geo, singleLayerIndices };
}

/**
 * 島邊霧系統（2 Draw Calls：環島流動淡霧帶 + 雲海交界不透明 discard 霧團）：
 * - 高畫質：雙層環島霧帶 + 40 團雲海交界霧團
 * - 中畫質：單層環島霧帶 + 20 團雲海交界霧團
 * - 低畫質：全部關閉（0 Draw Calls）
 */
export class EdgeMistSystem {
  readonly group = new Group();
  private readonly veilGeo: BufferGeometry;
  private readonly singleLayerIdx: number;
  private readonly fullLayerIdx: number;
  private readonly veilMat: ShaderMaterial;
  private readonly veilMesh: Mesh;
  private readonly puffGeo: BufferGeometry;
  private readonly puffMat: ShaderMaterial;
  private readonly puffMesh: InstancedMesh;
  private quality: QualityLevel = 'medium';

  constructor(sunDir: Vector3) {
    this.group.name = 'setpieceEdgeMist';
    const sun = sunDir.clone().normalize();

    const rings = buildEdgeMistRings();
    this.veilGeo = rings.geo;
    this.singleLayerIdx = rings.singleLayerIndices;
    this.fullLayerIdx = rings.geo.index!.count;

    this.veilMat = new ShaderMaterial({
      name: 'SetpieceEdgeMistVeil',
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sun.clone() },
        uFogColor: { value: new Color('#b892d4') },
        uOpacity: { value: 0.42 },
      },
      vertexShader: EDGE_MIST_VEIL_VERT,
      fragmentShader: EDGE_MIST_VEIL_FRAG,
    });
    this.veilMesh = new Mesh(this.veilGeo, this.veilMat);
    this.veilMesh.name = 'islandEdgeMistVeil';
    this.veilMesh.renderOrder = 2;
    this.veilMesh.castShadow = false;
    this.veilMesh.receiveShadow = false;

    this.puffGeo = createMistPuffGeometry(1);
    const puffData = new Float32Array(PUFF_COUNT_HIGH * 4);
    this.puffGeo.setAttribute('aPuffData', new InstancedBufferAttribute(puffData, 4));
    this.puffMat = new ShaderMaterial({
      name: 'SetpieceEdgeMistPuffs',
      transparent: false,
      depthWrite: true,
      side: DoubleSide,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sun.clone() },
        uFogColor: { value: new Color('#b892d4') },
      },
      vertexShader: EDGE_MIST_PUFF_VERT,
      fragmentShader: EDGE_MIST_PUFF_FRAG,
    });
    this.puffMesh = new InstancedMesh(this.puffGeo, this.puffMat, PUFF_COUNT_HIGH);
    this.puffMesh.name = 'islandEdgeMistPuffs';
    this.puffMesh.castShadow = false;
    this.puffMesh.receiveShadow = false;
    this.puffMesh.frustumCulled = false;

    this.populatePuffs(puffData);
    this.group.add(this.veilMesh, this.puffMesh);
    this.applyQuality('medium');
  }

  private populatePuffs(puffData: Float32Array): void {
    const m = new Matrix4();
    const pos = new Vector3();
    const quat = new Quaternion();
    const euler = new Euler();
    const sc = new Vector3();
    // 偶數索引均勻繞島一圈（供中畫質 20 團），奇數索引填補間隙（供高畫質 40 團）
    for (let i = 0; i < PUFF_COUNT_HIGH; i++) {
      const slot = i < PUFF_COUNT_MEDIUM ? i * 2 : (i - PUFF_COUNT_MEDIUM) * 2 + 1;
      const a = (slot / PUFF_COUNT_HIGH) * Math.PI * 2 + ((slot % 3) - 1) * 0.035;
      const edge = islandEdgeRadius(a);
      const radial = edge + 5.0 + (slot % 4) * 2.3;
      const y = -11.8 - (slot % 3) * 1.1;
      pos.set(Math.cos(a) * radial, y, Math.sin(a) * radial);
      euler.set(0, -a + (slot % 5) * 0.4, 0);
      quat.setFromEuler(euler);
      const sx = 4.6 + (slot % 3) * 1.35;
      sc.set(sx, 2.0 + (slot % 2) * 0.55, sx * 0.86);
      m.compose(pos, quat, sc);
      this.puffMesh.setMatrixAt(i, m);
      const o4 = i * 4;
      puffData[o4] = 0.13 + i * 0.19;
      puffData[o4 + 1] = (i * 0.37) % 1;
      puffData[o4 + 2] = 0.55 + (i % 3) * 0.22;
      puffData[o4 + 3] = 0.02;
    }
    this.puffMesh.instanceMatrix.needsUpdate = true;
  }

  applyQuality(level: QualityLevel): void {
    this.quality = level;
    const enabled = level !== 'low';
    this.group.visible = enabled;
    this.veilMesh.visible = enabled;
    this.puffMesh.visible = enabled;
    if (!enabled) return;
    this.veilGeo.setDrawRange(0, level === 'high' ? this.fullLayerIdx : this.singleLayerIdx);
    this.puffMesh.count = level === 'high' ? PUFF_COUNT_HIGH : PUFF_COUNT_MEDIUM;
  }

  setAtmosphere(sunDir: Vector3, fogColor: string): void {
    for (const mat of [this.veilMat, this.puffMat]) {
      (mat.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
      (mat.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
    }
  }

  update(dt: number): void {
    if (!this.group.visible) return;
    const vTime = this.veilMat.uniforms['uTime'];
    const pTime = this.puffMat.uniforms['uTime'];
    if (vTime) vTime.value = (vTime.value as number) + dt;
    if (pTime) pTime.value = (pTime.value as number) + dt;
  }

  getStats(): SetpiecePartStats {
    if (this.quality === 'low') return { count: 0, drawCalls: 0, triangles: 0 };
    const veilTris = Math.floor((this.quality === 'high' ? this.fullLayerIdx : this.singleLayerIdx) / 3);
    const puffBase = Math.floor((this.puffGeo.index?.count ?? 0) / 3);
    const layers = this.quality === 'high' ? 2 : 1;
    return { count: layers, drawCalls: 2, triangles: veilTris + this.puffMesh.count * puffBase };
  }

  dispose(): void {
    this.veilGeo.dispose();
    this.veilMat.dispose();
    this.puffMesh.dispose();
    this.puffGeo.dispose();
    this.puffMat.dispose();
  }
}
