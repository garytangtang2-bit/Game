import {
  BoxGeometry, Color, DodecahedronGeometry, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3,
} from 'three';
import { sampleIslandHeight } from './islandGeo';

/**
 * 中央廣場灰紫石板地與邊緣青苔草叢（共 2 個 InstancedMesh = 2 draw calls）：
 * - 石板依同心圓與格狀錯縫排列，帶有縫隙、高低差與灰紫色階變化
 * - 外緣（r = 10..15 m）滲入青苔石塊與草叢，自然過渡至草地
 */
export function buildPlazaSlabs(rand: () => number): Group {
  const group = new Group();
  group.name = 'plazaSlabs';

  const matrices: Matrix4[] = [];
  const colors: Color[] = [];
  const p = new Vector3();
  const q = new Quaternion();
  const sc = new Vector3();
  const up = new Vector3(0, 1, 0);

  // 1) 中央圓形石板（r = 0..13.6 m，留出石縫與微高低起伏）
  const step = 1.62;
  for (let gx = -13.5; gx <= 13.5; gx += step) {
    for (let gz = -13.5; gz <= 13.5; gz += step) {
      const rowOffset = (Math.round(gz / step) & 1) * (step * 0.48);
      const x = gx + rowOffset + (rand() - 0.5) * 0.16;
      const z = gz + (rand() - 0.5) * 0.16;
      const r = Math.hypot(x, z);
      // 外緣做自然缺口，讓草地滲入石板縫
      if (r > 13.8 || (r > 11.4 && rand() < (r - 11.4) / 3.0)) continue;

      const y = sampleIslandHeight(x, z);
      const hOffset = (rand() - 0.5) * 0.065;
      const sx = 1.32 + (rand() - 0.5) * 0.22;
      const sy = 0.14 + rand() * 0.06;
      const sz = 1.34 + (rand() - 0.5) * 0.22;
      const yaw = (rand() - 0.5) * 0.14;
      q.setFromAxisAngle(up, yaw);
      p.set(x, y + sy * 0.35 + hOffset, z);
      sc.set(sx, sy, sz);
      matrices.push(new Matrix4().compose(p, q, sc));

      // 灰紫色石板色調，外圈混入少許青苔綠意
      const col = new Color('#8c8398');
      col.offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.12);
      if (r > 9.5 && rand() < (r - 9.2) * 0.14) {
        col.lerp(new Color('#5f8746'), 0.35 + rand() * 0.35);
      }
      colors.push(col);
    }
  }

  const slabGeo = new BoxGeometry(1, 1, 1);
  const slabMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.9, metalness: 0.04 });
  const slabMesh = new InstancedMesh(slabGeo, slabMat, matrices.length);
  slabMesh.receiveShadow = true;
  slabMesh.castShadow = false;
  for (let i = 0; i < matrices.length; i++) {
    slabMesh.setMatrixAt(i, matrices[i]!);
    slabMesh.setColorAt(i, colors[i]!);
  }
  slabMesh.instanceMatrix.needsUpdate = true;
  if (slabMesh.instanceColor) slabMesh.instanceColor.needsUpdate = true;
  group.add(slabMesh);

  // 2) 廣場邊緣青苔與低矮草簇（沿 r = 9.5..14.8 m 滲入石縫）
  const mossCount = 110;
  const mossGeo = new DodecahedronGeometry(0.32, 0);
  const mossMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.88, metalness: 0.02 });
  const mossMesh = new InstancedMesh(mossGeo, mossMat, mossCount);
  mossMesh.receiveShadow = true;
  const mossColors = [new Color('#4f8236'), new Color('#699c3e'), new Color('#7fb044')];
  for (let i = 0; i < mossCount; i++) {
    const angle = rand() * Math.PI * 2;
    const r = 9.6 + Math.pow(rand(), 0.7) * 5.2;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const y = sampleIslandHeight(x, z);
    const sx = 0.8 + rand() * 1.4;
    const sy = 0.22 + rand() * 0.32;
    const sz = 0.8 + rand() * 1.3;
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    p.set(x, y + sy * 0.18, z);
    sc.set(sx, sy, sz);
    mossMesh.setMatrixAt(i, new Matrix4().compose(p, q, sc));
    mossMesh.setColorAt(i, mossColors[i % mossColors.length]!);
  }
  mossMesh.instanceMatrix.needsUpdate = true;
  if (mossMesh.instanceColor) mossMesh.instanceColor.needsUpdate = true;
  group.add(mossMesh);

  return group;
}
