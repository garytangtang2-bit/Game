import { Matrix4, type Object3D, type SkinnedMesh, Vector3 } from 'three';

/** 長袍與披肩幾何累加緩衝（共用同一 SkinnedMesh 與材質，零額外 draw call） */
export interface RobeGeometrySink {
  readonly pos: number[];
  readonly uvs: number[];
  readonly skinIdx: number[];
  readonly skinW: number[];
  readonly zones: number[];
  readonly flex: number[];
  readonly index: number[];
}

export function createRobeSink(): RobeGeometrySink {
  return { pos: [], uvs: [], skinIdx: [], skinW: [], zones: [], flex: [], index: [] };
}

/** 計算蒙皮網格於模型空間的實時包圍盒（已計入 HeroProportions 骨骼拉長） */
export function measureSkinnedBoundsInModel(
  model: Object3D,
  mesh: SkinnedMesh,
): { min: Vector3; max: Vector3 } {
  const pos = mesh.geometry.getAttribute('position');
  const v = new Vector3();
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, v);
    mesh.localToWorld(v);
    model.worldToLocal(v);
    min.min(v);
    max.max(v);
  }
  return { min, max };
}

/** 取得某骨骼節點於模型空間的實時位置 */
export function getBoneModelPos(model: Object3D, bone: Object3D): Vector3 {
  const p = bone.getWorldPosition(new Vector3());
  return model.worldToLocal(p);
}

/**
 * 仿射蒙皮投影器：預先快取每條骨骼嘅 model-space 蒙皮矩陣，
 * 令我們可以直接以「拉長後模型空間」設計長袍落腳高度同披肩覆臂長度，
 * 再反算回 `Rogue_Body` 綁定空間頂點，避免受腿長 2.4x／臂長 1.6x 縮放影響而量錯長度。
 */
export class SkinSpaceProjector {
  private readonly boneMats: Matrix4[];
  private readonly blended = new Matrix4();
  private readonly invBlended = new Matrix4();
  private readonly tmp = new Vector3();

  constructor(model: Object3D, src: SkinnedMesh) {
    model.updateMatrixWorld(true);
    const invModel = model.matrixWorld.clone().invert();
    const prefix = new Matrix4()
      .multiplyMatrices(invModel, src.matrixWorld)
      .multiply(src.bindMatrixInverse);
    this.boneMats = src.skeleton.bones.map((bone, idx) => {
      const m = new Matrix4().multiplyMatrices(prefix, bone.matrixWorld);
      const bi = src.skeleton.boneInverses[idx];
      if (bi) m.multiply(bi);
      m.multiply(src.bindMatrix);
      return m;
    });
  }

  /** 將目標模型空間點 (mx, my, mz) 按指定骨骼權重反算為綁定空間頂點 */
  toBindSpace(
    mx: number,
    my: number,
    mz: number,
    indices: readonly [number, number, number, number],
    weights: readonly [number, number, number, number],
  ): readonly [number, number, number] {
    const out = this.blended.elements;
    out.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = weights[k]!;
      if (w <= 1e-6) continue;
      const bm = this.boneMats[indices[k]!]?.elements;
      if (!bm) continue;
      for (let e = 0; e < 16; e++) out[e] = out[e]! + bm[e]! * w;
    }
    if (Math.abs(this.blended.determinant()) < 1e-8) {
      return [mx, my, mz];
    }
    this.invBlended.copy(this.blended).invert();
    this.tmp.set(mx, my, mz).applyMatrix4(this.invBlended);
    return [this.tmp.x, this.tmp.y, this.tmp.z];
  }
}

export interface WrapLayerSpec {
  readonly rows: number;
  readonly cols: number;
  readonly zone: number;
  readonly uv: readonly [number, number];
  readonly innerOffset: number;
  /** 給定歸一化列參數 d (0..1) 與環角 a (-PI..PI；0=+Z 正前方)，回傳模型空間座標、骨骼權重與擺動柔度 */
  readonly sample: (d: number, a: number) => {
    pos: readonly [number, number, number];
    indices: readonly [number, number, number, number];
    weights: readonly [number, number, number, number];
    flex: number;
  };
  /** 給定 d 回傳正前開衩半角（弧度；0 表示閉合，>0 表示在 +Z 正中左右分開） */
  readonly frontSlitHalfRad: (d: number) => number;
}

/** 寫入一層雙面開衩布片（外表面＋略微內縮的內表面，由底望上零穿孔） */
export function appendLayeredWrap(
  sink: RobeGeometrySink,
  proj: SkinSpaceProjector,
  spec: WrapLayerSpec,
): void {
  const { rows, cols, zone, uv, innerOffset } = spec;
  for (const isInner of [false, true]) {
    const base = sink.pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const d = r / rows;
      const halfSlit = spec.frontSlitHalfRad(d);
      const spanA = Math.PI * 2 - halfSlit * 2;
      for (let c = 0; c <= cols; c++) {
        // 由正前左緣（+halfSlit）經左側、背後、右側繞到正前右緣（2PI - halfSlit）
        const aRaw = halfSlit + (c / cols) * spanA;
        const a = aRaw > Math.PI ? aRaw - Math.PI * 2 : aRaw;
        const s = spec.sample(d, a);
        let [mx, my, mz] = s.pos;
        if (isInner) {
          mx -= Math.sin(a) * innerOffset;
          mz -= Math.cos(a) * innerOffset;
        }
        const [bx, by, bz] = proj.toBindSpace(mx, my, mz, s.indices, s.weights);
        sink.pos.push(bx, by, bz);
        sink.uvs.push(uv[0], uv[1]);
        sink.skinIdx.push(s.indices[0], s.indices[1], s.indices[2], s.indices[3]);
        sink.skinW.push(s.weights[0], s.weights[1], s.weights[2], s.weights[3]);
        sink.zones.push(zone);
        sink.flex.push(s.flex);
      }
    }
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = base + r * stride + c;
        const b = a + 1;
        const d0 = a + stride;
        const e = d0 + 1;
        if (isInner) sink.index.push(a, b, d0, b, e, d0);
        else sink.index.push(a, d0, b, b, d0, e);
      }
    }
  }
}
