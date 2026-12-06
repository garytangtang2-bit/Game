import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3, type Scene } from 'three';
import { fbm2 } from './Noise';

/**
 * 遠景與邊界地形：
 *  - 三層遠山環（低多邊形 + 霧的大氣透視，近深遠淺）
 *  - 近處山壁（噪聲位移平面，作為西、北邊界）
 *  - 台地擋土牆與山谷地面
 * 遠山不投影、不受 CSM 影響（太遠），以 vertex color 做上下明暗。
 */
export function createBackdrop(scene: Scene): Mesh[] {
  const out: Mesh[] = [];
  const layers = [
    { radius: 170, minH: 30, maxH: 85, color: 0x3c3a45, seed: 1, freq: 3.5 },
    { radius: 300, minH: 70, maxH: 160, color: 0x4a4a5a, seed: 2, freq: 2.6 },
    { radius: 520, minH: 110, maxH: 260, color: 0x5a5c70, seed: 3, freq: 2.0 },
  ];
  for (const L of layers) {
    const mesh = new Mesh(mountainRing(L.radius, L.minH, L.maxH, L.seed, L.freq), new MeshStandardMaterial({
      color: L.color, roughness: 1, vertexColors: true, flatShading: true,
    }));
    mesh.name = `mountains:${L.radius}`;
    scene.add(mesh);
    out.push(mesh);
  }
  return out;
}

/** 山脈環：沿圓周的一圈山脊，山腳延伸到谷底（y = -60） */
function mountainRing(radius: number, minH: number, maxH: number, seed: number, freq: number): BufferGeometry {
  const seg = 160;
  const rows = 6;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const top = new Color(1.0, 0.96, 0.93);
  const bottom = new Color(0.55, 0.55, 0.62);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const n = fbm2(Math.cos(a) * freq + seed * 17, Math.sin(a) * freq + seed * 31, 5);
    // 山峰更尖：把噪聲提高次方
    const ridge = minH + (maxH - minH) * Math.pow(n, 1.6);
    for (let r = 0; r <= rows; r++) {
      const t = r / rows; // 0 = 谷底，1 = 山脊
      const y = -60 + (ridge + 60) * t;
      // 越往下越外擴，形成山坡
      const rr = radius + (1 - t) * radius * 0.25 + (fbm2(a * 9 + seed, t * 3) - 0.5) * radius * 0.06;
      pos.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
      const c = bottom.clone().lerp(top, t);
      col.push(c.r, c.g, c.b);
    }
  }
  const row = rows + 1;
  for (let i = 0; i < seg; i++) {
    for (let r = 0; r < rows; r++) {
      const a = i * row + r;
      const b = a + row;
      // 法線朝向圓心（玩家看到的是內側）
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface CliffOptions {
  width: number;
  height: number;
  /** 平面中心（底邊中點） */
  origin: Vector3;
  /** 面向（法線）方向的 y 軸旋轉 */
  rotationY: number;
  seed: number;
  depth: number;
}

/** 山壁：噪聲位移的平面，頂部起伏、表面凹凸 */
export function createCliff(material: MeshStandardMaterial, o: CliffOptions): Mesh {
  const g = new PlaneGeometry(o.width, o.height, 48, 24);
  g.translate(0, o.height / 2, 0);
  const p = g.attributes.position;
  if (p) {
    const v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const u = v.x / o.width;
      const h = v.y / o.height;
      const n = fbm2(u * 6 + o.seed, h * 4, 5);
      // 越高越向後退（傾斜崖面）並加入凹凸
      const z = (n - 0.5) * o.depth - h * h * o.depth * 1.2;
      // 頂部輪廓起伏
      const topN = fbm2(u * 7 + o.seed * 3, 7, 4);
      const y = v.y * (0.35 + topN * 1.05);
      p.setXYZ(i, v.x, y, z);
    }
  }
  g.computeVertexNormals();
  const mesh = new Mesh(g, material);
  mesh.position.copy(o.origin);
  mesh.rotation.y = o.rotationY;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
