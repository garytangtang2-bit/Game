import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Vector3,
} from 'three';

const MAIN_BOLTS = 4;
const MAIN_SEGS = 7;
const BRANCH_SEGS = 3;
const BRANCH_SLOTS = 4; // 每條主電弧抽出 4 條副分支（共 4 主弧＋16 分支）
const TOTAL_SEGS = MAIN_BOLTS * (MAIN_SEGS + BRANCH_SLOTS * BRANCH_SEGS);
const VERTS_PER_SEG = 8; // 每段以十字交叉雙片立體帶（8 頂點、4 三角形）確保任何角度皆粗實可見
const INDICES_PER_SEG = 12;

const ARC_VERT = /* glsl */ `
attribute float aGlow;
varying vec2 vUv;
varying float vGlow;
void main() {
  vUv = uv;
  vGlow = aGlow;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const ARC_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;
varying float vGlow;
void main() {
  float across = abs(vUv.y * 2.0 - 1.0);
  float core = exp(-across * across * 11.0);
  float halo = exp(-across * across * 2.6);
  // 中心白紫高能電核＋外層飽滿電紫光暈（HDR 數值觸發 Bloom 發光）
  vec3 purple = vec3(1.15, 0.18, 2.85) * halo;
  vec3 whiteCore = vec3(2.75, 2.15, 3.85) * core;
  float alpha = halo * uOpacity * vGlow;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4((purple + whiteCore) * vGlow, alpha);
}`;

/**
 * 掛載於主角座標空間的 3D 體積紫色閃電帶（單一 Mesh = 1 draw call，零每幀 GC）：
 * - 長度 2.2–4.0 m、4 主弧＋多級分支，粗度由手心漸細至電尖，additive HDR 觸發 Bloom
 * - 每 50–80 ms 重新生成鋸齒路徑，成為施法畫面主角級視覺元素
 */
/**
 * 手部電弧強度上限（R2-3，第 2 次面試官評審：左邊一條紫色閃電成日都喺度，放火放冰都見到）。
 * MageAvatar 喺任何施法期間都將電弧推到 1.45；佢有其他未提交工作唔可以改，所以由 SkillManager 每幀寫呢個上限。
 */
export const handArcsPolicy = {
  maxLevel: 1.6,
  /** R3-6：電弧伸出長度倍率（第 3 次評審：電弧向畫面左外亂飛、拉走視線） */
  reachScale: 1,
};

export class HandLightningArcs {
  readonly mesh: Mesh;
  private readonly positions: Float32Array;
  private readonly glows: Float32Array;
  private readonly mat: ShaderMaterial;
  private rebuildTimer = 0;
  private activeLevel = 0;
  private segCursor = 0;
  private readonly dir = new Vector3();
  private readonly sideA = new Vector3();
  private readonly sideB = new Vector3();
  private readonly upRef = new Vector3(0, 1, 0);
  private readonly altRef = new Vector3(1, 0, 0);

  constructor() {
    this.positions = new Float32Array(TOTAL_SEGS * VERTS_PER_SEG * 3);
    this.glows = new Float32Array(TOTAL_SEGS * VERTS_PER_SEG);
    const uvs = new Float32Array(TOTAL_SEGS * VERTS_PER_SEG * 2);
    const indices = new Uint16Array(TOTAL_SEGS * INDICES_PER_SEG);

    for (let s = 0; s < TOTAL_SEGS; s++) {
      const vb = s * VERTS_PER_SEG;
      const ib = s * INDICES_PER_SEG;
      for (let p = 0; p < 2; p++) {
        const o = (vb + p * 4) * 2;
        uvs[o] = 0; uvs[o + 1] = 0; uvs[o + 2] = 0; uvs[o + 3] = 1;
        uvs[o + 4] = 1; uvs[o + 5] = 0; uvs[o + 6] = 1; uvs[o + 7] = 1;
        const q = vb + p * 4;
        const io = ib + p * 6;
        indices[io] = q; indices[io + 1] = q + 2; indices[io + 2] = q + 1;
        indices[io + 3] = q + 1; indices[io + 4] = q + 2; indices[io + 5] = q + 3;
      }
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.positions, 3));
    geo.setAttribute('uv', new BufferAttribute(uvs, 2));
    geo.setAttribute('aGlow', new BufferAttribute(this.glows, 1));
    geo.setIndex(new BufferAttribute(indices, 1));

    this.mat = new ShaderMaterial({
      vertexShader: ARC_VERT, fragmentShader: ARC_FRAG, transparent: true,
      depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      uniforms: { uOpacity: { value: 0 } },
    });
    this.mesh = new Mesh(geo, this.mat);
    this.mesh.name = 'handLightningArcs';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 7;
  }

  /** 更新電弧強度（0..1.6），每 50–80 ms 重新隨機生成 2–4 m 粗細漸變多分支閃電 */
  update(dt: number, targetLevelIn: number, forceRebuild = false): void {
    // R2-3：由 SkillManager 決定上限（放雷先全開；放其他元素時唔出，等玩家唔會以為自己放緊雷）
    const targetLevel = Math.min(targetLevelIn, handArcsPolicy.maxLevel);
    if (dt > 0) this.activeLevel += (targetLevel - this.activeLevel) * Math.min(1, dt * 14);
    else this.activeLevel = targetLevel;
    if (this.activeLevel < 0.04) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    this.mat.uniforms['uOpacity']!.value = Math.min(1, this.activeLevel * 0.96);

    this.rebuildTimer -= dt;
    if (forceRebuild || this.rebuildTimer <= 0) {
      this.rebuildTimer = 0.05 + Math.random() * 0.03; // 50–80 ms 重生形狀
      this.rebuildBolts(Math.min(1.5, this.activeLevel));
    }
  }

  private pushRibbon(
    x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    w0: number, w1: number, g0: number, g1: number,
  ): void {
    if (this.segCursor >= TOTAL_SEGS) return;
    this.dir.set(x1 - x0, y1 - y0, z1 - z0);
    const len = this.dir.length();
    if (len < 1e-4) return;
    this.dir.divideScalar(len);
    const ref = Math.abs(this.dir.y) > 0.88 ? this.altRef : this.upRef;
    this.sideA.crossVectors(this.dir, ref).normalize();
    this.sideB.crossVectors(this.dir, this.sideA).normalize();

    const vb = this.segCursor * VERTS_PER_SEG;
    const writePlane = (off: number, ax: number, ay: number, az: number): void => {
      const p = (vb + off) * 3;
      this.positions[p] = x0 - ax * w0; this.positions[p + 1] = y0 - ay * w0; this.positions[p + 2] = z0 - az * w0;
      this.positions[p + 3] = x0 + ax * w0; this.positions[p + 4] = y0 + ay * w0; this.positions[p + 5] = z0 + az * w0;
      this.positions[p + 6] = x1 - ax * w1; this.positions[p + 7] = y1 - ay * w1; this.positions[p + 8] = z1 - az * w1;
      this.positions[p + 9] = x1 + ax * w1; this.positions[p + 10] = y1 + ay * w1; this.positions[p + 11] = z1 + az * w1;
      this.glows[vb + off] = g0; this.glows[vb + off + 1] = g0;
      this.glows[vb + off + 2] = g1; this.glows[vb + off + 3] = g1;
    };
    writePlane(0, this.sideA.x, this.sideA.y, this.sideA.z);
    writePlane(4, this.sideB.x, this.sideB.y, this.sideB.z);
    this.segCursor++;
  }

  private rebuildBolts(power: number): void {
    this.segCursor = 0;
    // 4 條主電弧展開方向（角色空間：左 -X、前 -Z、上 +Y、後下 +Z/-Y，呼應目標圖左手大閃電）
    const baseDirs: readonly (readonly [number, number, number])[] = [
      [-0.90, 0.24, -0.35], [-0.82, -0.25, 0.52], [-0.55, 0.62, -0.55], [-0.72, -0.55, 0.40],
    ];
    for (let b = 0; b < MAIN_BOLTS; b++) {
      const bd = baseDirs[b]!;
      const reach = (2.1 + Math.random() * 1.65) * (0.78 + power * 0.22) * handArcsPolicy.reachScale; // 2.1–4.0 m × 倍率
      const dx = bd[0] + (Math.random() - 0.5) * 0.45;
      const dy = bd[1] + (Math.random() - 0.5) * 0.42;
      const dz = bd[2] + (Math.random() - 0.5) * 0.45;
      const inv = 1 / Math.hypot(dx, dy, dz);
      let px = 0; let py = 0; let pz = 0;
      let branches = 0;
      for (let s = 1; s <= MAIN_SEGS; s++) {
        const t0 = (s - 1) / MAIN_SEGS;
        const t1 = s / MAIN_SEGS;
        const jag = (1 - t1 * 0.25) * 0.46;
        const nx = dx * inv * reach * t1 + (Math.random() - 0.5) * jag;
        const ny = dy * inv * reach * t1 + (Math.random() - 0.5) * jag;
        const nz = dz * inv * reach * t1 + (Math.random() - 0.5) * jag;
        const w0 = (0.145 - t0 * 0.115) * (0.85 + Math.random() * 0.35);
        const w1 = (0.145 - t1 * 0.115) * (0.85 + Math.random() * 0.35);
        this.pushRibbon(px, py, pz, nx, ny, nz, w0, w1, 1.35 - t0 * 0.45, 1.35 - t1 * 0.45);
        if (s >= 2 && s <= 5 && branches < BRANCH_SLOTS) {
          branches++;
          let bx = nx; let by = ny; let bz = nz;
          const bReach = reach * (0.36 + Math.random() * 0.28);
          const bdx = dx * inv + (Math.random() - 0.5) * 1.15;
          const bdy = dy * inv + (Math.random() - 0.5) * 1.05;
          const bdz = dz * inv + (Math.random() - 0.5) * 1.15;
          const binv = 1 / Math.hypot(bdx, bdy, bdz);
          for (let k = 1; k <= BRANCH_SEGS; k++) {
            const bt = k / BRANCH_SEGS;
            const bnx = bx + (bdx * binv * bReach) / BRANCH_SEGS + (Math.random() - 0.5) * 0.32;
            const bny = by + (bdy * binv * bReach) / BRANCH_SEGS + (Math.random() - 0.5) * 0.32;
            const bnz = bz + (bdz * binv * bReach) / BRANCH_SEGS + (Math.random() - 0.5) * 0.32;
            this.pushRibbon(bx, by, bz, bnx, bny, bnz, 0.068 * (1 - bt * 0.72), 0.022, 0.95 * (1 - bt * 0.4), 0.52);
            bx = bnx; by = bny; bz = bnz;
          }
        }
        px = nx; py = ny; pz = nz;
      }
    }
    for (let s = this.segCursor; s < TOTAL_SEGS; s++) {
      const o = s * VERTS_PER_SEG * 3;
      this.positions.fill(0, o, o + VERTS_PER_SEG * 3);
    }
    this.mesh.geometry.attributes['position']!.needsUpdate = true;
    this.mesh.geometry.attributes['aGlow']!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
