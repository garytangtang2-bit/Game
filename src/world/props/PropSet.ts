import { Euler, Group, InstancedMesh, Matrix4, Quaternion, Vector3, type Material } from 'three';
import { LAYER_DETAIL, LAYER_PROP } from '../../render/Layers';
import { addShaderPatch } from '../../render/ShaderPatches';
import type { PropLibrary, PropName } from './PropLibrary';

/** 會投影、也需要碰撞體的大件道具（小件的接觸陰影交給 N8AO） */
const CASTERS = new Set<PropName>([
  'teaTable', 'stool', 'armchair', 'cabinet', 'commode', 'consoleTable', 'screen', 'displayShelf', 'stallTable',
  'basket1', 'basket2', 'crate1', 'crate2', 'bucket1', 'bucket2', 'ladder', 'stoolWood', 'pot', 'clayPot', 'vaseAntique',
]);

/** 需要碰撞體的道具（玩家、Boss 會撞到的） */
const SOLID = new Set<PropName>(['teaTable', 'cabinet', 'commode', 'consoleTable', 'displayShelf', 'stallTable', 'crate1', 'crate2', 'screen']);

export interface PropCollider {
  center: Vector3;
  half: Vector3;
  rotation: Quaternion;
}

/** 店內油燈的顏色（乘在道具底色上，當作自發光；與 House 店內牆面的燈光相近） */
const LAMP_GLSL = 'vec3(1.15, 0.62, 0.28)';

/**
 * 店內道具的材質變體：店內在房屋陰影裏，太陽照不到，改由油燈照亮（底色 × 燈光當自發光）。
 * 同一個來源材質只複製一次。
 */
function interiorVariant(cache: Map<Material, Material>, src: Material): Material {
  let m = cache.get(src);
  if (!m) {
    m = src.clone();
    addShaderPatch(m, (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * ${LAMP_GLSL};`,
      );
    }, 'prop-interior');
    cache.set(src, m);
  }
  return m;
}

interface Bucket {
  name: PropName;
  interior: boolean;
  mats: Matrix4[];
}

/**
 * 道具擺放清單：同一種道具的所有擺放合成一個 InstancedMesh（每個子網格一個 draw call）。
 * 擺放以「底部中心」為原點（Poly Haven 模型慣例）。店內道具另成一組（油燈照明材質、不投影、無碰撞）。
 */
export class PropSet {
  private readonly items = new Map<string, Bucket>();
  /** 每種道具的擺放數（統計用） */
  readonly counts: Partial<Record<PropName, number>> = {};

  /** rotY：繞 Y 軸；tilt：[繞 X, 繞 Z]（例如靠牆的掃帚、傾倒的籃）；interior：擺在店內（油燈照明） */
  add(name: PropName, x: number, y: number, z: number, rotY = 0, scale = 1, tilt: readonly [number, number] = [0, 0], interior = false): void {
    const m = new Matrix4().compose(
      new Vector3(x, y, z),
      new Quaternion().setFromEuler(new Euler(tilt[0], rotY, tilt[1], 'YXZ')),
      new Vector3(scale, scale, scale),
    );
    this.addMatrix(name, m, interior);
  }

  addMatrix(name: PropName, m: Matrix4, interior = false): void {
    const key = `${name}|${interior ? 'in' : 'out'}`;
    let b = this.items.get(key);
    if (!b) {
      b = { name, interior, mats: [] };
      this.items.set(key, b);
    }
    b.mats.push(m);
    this.counts[name] = (this.counts[name] ?? 0) + 1;
  }

  /** 道具在世界中的外框高度（擺東西在桌面上時用） */
  static topOf(lib: PropLibrary, name: PropName, scale = 1): number {
    return lib[name].bounds.max.y * scale;
  }

  build(lib: PropLibrary): { group: Group; colliders: PropCollider[]; triangles: number } {
    const group = new Group();
    group.name = 'props';
    const colliders: PropCollider[] = [];
    let triangles = 0;
    const tmp = new Matrix4();
    const variants = new Map<Material, Material>();
    for (const { name, interior, mats } of this.items.values()) {
      const def = lib[name];
      const cast = !interior && CASTERS.has(name);
      for (const part of def.parts) {
        const material = interior ? interiorVariant(variants, part.material) : part.material;
        const mesh = new InstancedMesh(part.geometry, material, mats.length);
        mats.forEach((m, i) => mesh.setMatrixAt(i, tmp.multiplyMatrices(m, part.matrix)));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.castShadow = cast;
        mesh.receiveShadow = true;
        mesh.layers.set(cast ? LAYER_PROP : LAYER_DETAIL);
        mesh.name = `prop:${name}${interior ? ':in' : ''}`;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
        const idx = part.geometry.index;
        triangles += ((idx ? idx.count : part.geometry.getAttribute('position').count) / 3) * mats.length;
      }
      if (!interior && SOLID.has(name)) {
        const b = def.bounds;
        const localCenter = b.getCenter(new Vector3());
        const half = b.getSize(new Vector3()).multiplyScalar(0.5);
        for (const m of mats) {
          const pos = new Vector3();
          const rot = new Quaternion();
          const scl = new Vector3();
          m.decompose(pos, rot, scl);
          colliders.push({ center: localCenter.clone().applyMatrix4(m), half: half.clone().multiply(scl), rotation: rot });
        }
      }
    }
    return { group, colliders, triangles };
  }
}
