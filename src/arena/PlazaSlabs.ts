import {
  Color, DodecahedronGeometry, Euler, Group, InstancedMesh, Matrix4, MeshStandardMaterial,
  Quaternion, Vector2, Vector3,
} from 'three';
import { sampleIslandHeight } from './islandGeo';
import { buildBeveledSlabGeo, getStoneTextures } from './ProceduralStoneTex';

/**
 * 中央廣場細塊石板路與石縫青苔草簇（2 個 InstancedMesh = 2 draw calls）：
 * - 每塊石板約 0.65–0.96 m，帶幾何倒角、法線貼圖、微高低差與輕微傾斜
 * - 石色為暖灰紫（受夕陽照出暖金邊緣高光），石縫與外緣生長青苔草簇
 */
export function buildPlazaSlabs(rand: () => number): Group {
  const group = new Group();
  group.name = 'plazaSlabs';

  const matrices: Matrix4[] = [];
  const colors: Color[] = [];
  const seamSpots: { x: number; z: number; r: number }[] = [];
  const p = new Vector3();
  const q = new Quaternion();
  const e = new Euler();
  const sc = new Vector3();

  // 1) 細塊錯縫石板（step = 0.90 m，單塊 0.66–0.92 m，總計 ~640 塊）
  const stepX = 0.92;
  const stepZ = 0.88;
  const palette = [
    new Color('#a99ab8'), // 暖灰紫
    new Color('#b6a4b8'), // 帶粉暖灰石
    new Color('#9487a6'), // 陰影灰紫石
    new Color('#b4a2a0'), // 夕陽暖米灰石
  ];

  for (let row = -15; row <= 15; row++) {
    const gz = row * stepZ;
    const rowShift = (row & 1) * (stepX * 0.48);
    for (let colIdx = -15; colIdx <= 15; colIdx++) {
      const x = colIdx * stepX + rowShift + (rand() - 0.5) * 0.08;
      const z = gz + (rand() - 0.5) * 0.08;
      const r = Math.hypot(x, z);
      // 偶爾留出小廢墟裂隙，外圈自然漸疏
      if (r > 13.8 || (r > 11.2 && rand() < (r - 11.2) / 2.8)) continue;
      if (r > 4.0 && rand() < 0.035) {
        seamSpots.push({ x, z, r });
        continue;
      }

      const y = sampleIslandHeight(x, z);
      const sx = 0.70 + rand() * 0.24;
      const sz = 0.66 + rand() * 0.22;
      const sy = 0.13 + rand() * 0.06;
      const hOffset = (rand() - 0.5) * 0.055;
      e.set((rand() - 0.5) * 0.06, (rand() - 0.5) * 0.14, (rand() - 0.5) * 0.06);
      q.setFromEuler(e);
      p.set(x, y + sy * 0.3 + hOffset, z);
      sc.set(sx, sy, sz);
      matrices.push(new Matrix4().compose(p, q, sc));

      const base = palette[Math.floor(rand() * palette.length)]!.clone();
      base.offsetHSL((rand() - 0.5) * 0.025, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.09);
      // 外緣石板混入柔和青苔調
      if (r > 8.6 && rand() < (r - 8.2) * 0.11) {
        base.lerp(new Color('#6d8c52'), 0.28 + rand() * 0.3);
      }
      colors.push(base);

      if (rand() < (r > 9.5 ? 0.28 : 0.075)) {
        seamSpots.push({ x: x + stepX * 0.45, z: z + stepZ * 0.42, r });
      }
    }
  }

  const tex = getStoneTextures();
  const slabGeo = buildBeveledSlabGeo();
  const slabMat = new MeshStandardMaterial({
    color: '#ffffff',
    map: tex.albedo,
    normalMap: tex.normal,
    normalScale: new Vector2(0.85, 0.85),
    roughnessMap: tex.roughness,
    roughness: 0.92,
    metalness: 0.04,
  });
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

  // 2) 石縫青苔與草叢（由內圈石縫延展至廣場外緣）
  const mossCount = Math.min(220, seamSpots.length + 60);
  const mossGeo = new DodecahedronGeometry(0.24, 0);
  const mossMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.88, metalness: 0.02 });
  const mossMesh = new InstancedMesh(mossGeo, mossMat, mossCount);
  mossMesh.receiveShadow = true;
  const mossCols = [new Color('#56853c'), new Color('#729f46'), new Color('#8eb24a'), new Color('#4c7638')];
  for (let i = 0; i < mossCount; i++) {
    const sp = seamSpots[i];
    let x = 0;
    let z = 0;
    let r = 11;
    if (sp) {
      x = sp.x; z = sp.z; r = sp.r;
    } else {
      const a = rand() * Math.PI * 2;
      r = 10.2 + rand() * 4.6;
      x = Math.cos(a) * r; z = Math.sin(a) * r;
    }
    const y = sampleIslandHeight(x, z);
    const outerMul = r > 10 ? 1.25 : 0.65;
    const sx = (0.45 + rand() * 0.75) * outerMul;
    const sy = (0.16 + rand() * 0.22) * outerMul;
    const sz = (0.45 + rand() * 0.75) * outerMul;
    e.set(0, rand() * Math.PI * 2, 0);
    q.setFromEuler(e);
    p.set(x, y + sy * 0.25 + 0.02, z);
    sc.set(sx, sy, sz);
    mossMesh.setMatrixAt(i, new Matrix4().compose(p, q, sc));
    mossMesh.setColorAt(i, mossCols[i % mossCols.length]!);
  }
  mossMesh.instanceMatrix.needsUpdate = true;
  if (mossMesh.instanceColor) mossMesh.instanceColor.needsUpdate = true;
  group.add(mossMesh);

  return group;
}
