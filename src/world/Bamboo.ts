import { CylinderGeometry, IcosahedronGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type Scene } from 'three';
import { addShaderPatch } from '../render/ShaderPatches';
import { mulberry32 } from './Noise';

/** 全域風場 uniform（每幀更新時間） */
export const windUniforms = {
  uTime: { value: 0 },
  uWindStrength: { value: 1 },
};

/**
 * 竹林風動（vertex shader）：
 *  位移量 ∝ (世界高度 / 竹高)²：根部不動、頂端擺幅最大；
 *  相位取實例的世界座標，使竹林呈現風浪由一側掃過的感覺。
 *  竹竿與竹葉用相同公式，因此葉叢永遠跟住竿頂。
 */
function windPatch(shader: Parameters<Parameters<typeof addShaderPatch>[1]>[0]): void {
  shader.uniforms.uTime = windUniforms.uTime;
  shader.uniforms.uWindStrength = windUniforms.uWindStrength;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWindStrength;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 wBase = instanceMatrix[3].xyz;
  float wy = (instanceMatrix * vec4(transformed, 1.0)).y;
  float bend = clamp(wy / 11.0, 0.0, 1.0);
  bend *= bend;
  float phase = dot(wBase.xz, vec2(0.11, 0.07));
  float gust = sin(uTime * 0.6 + phase * 0.5) * 0.5 + 0.5;
  float sway = sin(uTime * 1.7 + phase) * 0.35 + sin(uTime * 3.1 + phase * 1.7) * 0.12;
  vec3 wOff = vec3(sway * (0.6 + gust), 0.0, sway * 0.35) * bend * uWindStrength;
  // 實例矩陣含旋轉縮放：把世界空間位移轉回物件空間
  transformed += inverse(mat3(instanceMatrix)) * wOff;
#endif`);
}

export interface BambooOptions {
  /** 竹林分布區域（世界座標 AABB，xz） */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  count: number;
  seed: number;
}

/** 生成竹林：竹竿與葉叢各一個 InstancedMesh */
export function createBamboo(scene: Scene, opts: BambooOptions): InstancedMesh[] {
  const rnd = mulberry32(opts.seed);
  const stalkGeo = new CylinderGeometry(0.05, 0.065, 1, 6, 10);
  stalkGeo.translate(0, 0.5, 0);
  const leafGeo = new IcosahedronGeometry(1, 0);
  const stalkMat = new MeshStandardMaterial({ color: 0x6f7d3f, roughness: 0.55 });
  const leafMat = new MeshStandardMaterial({ color: 0x3f5a2a, roughness: 0.8, flatShading: true });
  addShaderPatch(stalkMat, windPatch, 'wind');
  addShaderPatch(leafMat, windPatch, 'wind');

  const leavesPer = 4;
  const stalks = new InstancedMesh(stalkGeo, stalkMat, opts.count);
  const leaves = new InstancedMesh(leafGeo, leafMat, opts.count * leavesPer);
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const s = new Vector3();
  const axis = new Vector3();
  let li = 0;
  for (let i = 0; i < opts.count; i++) {
    // 叢生：以群聚方式分布，比均勻撒點自然
    const x = opts.minX + rnd() * (opts.maxX - opts.minX);
    const z = opts.minZ + rnd() * (opts.maxZ - opts.minZ);
    const h = 7 + rnd() * 4.5;
    axis.set(rnd() - 0.5, 0, rnd() - 0.5).normalize();
    q.setFromAxisAngle(axis, (rnd() - 0.5) * 0.12);
    p.set(x, 0, z);
    const r = 0.8 + rnd() * 0.5;
    s.set(r, h, r);
    stalks.setMatrixAt(i, m.compose(p, q, s));
    for (let k = 0; k < leavesPer; k++) {
      const t = 0.62 + (k / leavesPer) * 0.38;
      const top = new Vector3(0, h * t, 0).applyQuaternion(q).add(p);
      top.x += (rnd() - 0.5) * 1.2;
      top.z += (rnd() - 0.5) * 1.2;
      const ls = 0.9 + rnd() * 0.8;
      leaves.setMatrixAt(li++, m.compose(top, new Quaternion().setFromAxisAngle(axis, rnd() * 3), s.set(ls * 1.3, ls * 0.55, ls)));
      s.set(r, h, r);
    }
  }
  for (const mesh of [stalks, leaves]) {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
  stalks.name = 'bamboo:stalks';
  leaves.name = 'bamboo:leaves';
  return [stalks, leaves];
}
