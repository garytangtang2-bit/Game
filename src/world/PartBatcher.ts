import { DynamicDrawUsage, InstancedMesh, Matrix4, type BufferGeometry, type MeshStandardMaterial, type Scene } from 'three';
import type { MatKey } from './Materials';
import type { PartShape } from './PartGeometry';

export interface PartHandle {
  key: string;
  index: number;
}

interface Batch {
  shape: PartShape;
  material: MatKey;
  matrices: Matrix4[];
  mesh: InstancedMesh | null;
}

/**
 * 部件批次渲染：同一（形狀 × 材質）的所有部件合成一個 InstancedMesh。
 * 整個廣場上百個柱、樑、屋頂、燈籠只需十多個 draw call。
 * 部件被破壞時以 hide() 把該實例縮成 0，碎片另行生成（里程碑 5）。
 */
export class PartBatcher {
  private readonly batches = new Map<string, Batch>();
  private static readonly ZERO = new Matrix4().makeScale(0, 0, 0);

  constructor(
    private readonly geometries: Record<PartShape, BufferGeometry>,
    private readonly materials: Record<MatKey, MeshStandardMaterial>,
  ) {}

  add(shape: PartShape, material: MatKey, matrix: Matrix4): PartHandle {
    const key = `${shape}|${material}`;
    let b = this.batches.get(key);
    if (!b) {
      b = { shape, material, matrices: [], mesh: null };
      this.batches.set(key, b);
    }
    if (b.mesh) throw new Error('PartBatcher 已 finalize，不能再加入部件');
    b.matrices.push(matrix.clone());
    return { key, index: b.matrices.length - 1 };
  }

  /** 建立所有 InstancedMesh 並加入場景 */
  finalize(scene: Scene): void {
    for (const b of this.batches.values()) {
      const mesh = new InstancedMesh(this.geometries[b.shape], this.materials[b.material], b.matrices.length);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      b.matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.name = `parts:${b.shape}:${b.material}`;
      b.mesh = mesh;
      scene.add(mesh);
    }
  }

  setMatrix(h: PartHandle, m: Matrix4): void {
    const b = this.batches.get(h.key);
    if (!b?.mesh) return;
    b.mesh.setMatrixAt(h.index, m);
    b.mesh.instanceMatrix.needsUpdate = true;
  }

  hide(h: PartHandle): void {
    this.setMatrix(h, PartBatcher.ZERO);
  }

  /** 恢復原狀（重試時重置場景） */
  restore(h: PartHandle): void {
    const b = this.batches.get(h.key);
    const m = b?.matrices[h.index];
    if (m) this.setMatrix(h, m);
  }

  get meshCount(): number {
    return this.batches.size;
  }

  get instanceCount(): number {
    let n = 0;
    for (const b of this.batches.values()) n += b.matrices.length;
    return n;
  }
}
