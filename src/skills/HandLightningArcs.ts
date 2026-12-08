import {
  AdditiveBlending, BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments,
} from 'three';

const BOLT_COUNT = 6;
const SEGS_PER_BOLT = 5;
const BRANCHES_PER_BOLT = 2;
const TOTAL_SEGMENTS = BOLT_COUNT * (SEGS_PER_BOLT + BRANCHES_PER_BOLT * 2);

/**
 * 掛載於主角左手（hand.l）的程序化紫色跳動電弧（單一 LineSegments = 1 draw call，零每幀 GC）。
 * 對照目標圖：施法、蓄力或懸浮時左手周圍持續閃動白心亮紫的鋸齒狀分支電弧。
 */
export class HandLightningArcs {
  readonly lines: LineSegments;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly mat: LineBasicMaterial;
  private rebuildTimer = 0;
  private activeLevel = 0;

  constructor() {
    this.positions = new Float32Array(TOTAL_SEGMENTS * 2 * 3);
    this.colors = new Float32Array(TOTAL_SEGMENTS * 2 * 3);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new BufferAttribute(this.colors, 3));

    this.mat = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    this.lines = new LineSegments(geo, this.mat);
    this.lines.name = 'handLightningArcs';
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    this.lines.renderOrder = 6;
  }

  /** 每幀更新電弧活躍程度（0..1.6），定時重繪鋸齒折線模擬高頻跳動 */
  update(dt: number, targetLevel: number): void {
    if (dt <= 0) return;
    this.activeLevel += (targetLevel - this.activeLevel) * Math.min(1, dt * 16);
    if (this.activeLevel < 0.04) {
      this.lines.visible = false;
      return;
    }
    this.lines.visible = true;
    this.mat.opacity = Math.min(1, this.activeLevel * 0.95);

    this.rebuildTimer -= dt;
    if (this.rebuildTimer <= 0) {
      // 約 22 Hz 重繪電弧路徑，呈現活靈活現的跳動感
      this.rebuildTimer = 0.038 + Math.random() * 0.022;
      this.rebuildBolts(Math.min(1.5, this.activeLevel));
    }
  }

  private rebuildBolts(power: number): void {
    let segIdx = 0;
    const maxReach = 0.62 + power * 0.78;
    const writeSeg = (
      x0: number, y0: number, z0: number,
      x1: number, y1: number, z1: number,
      bright: number,
    ): void => {
      const i = segIdx * 6;
      this.positions[i] = x0; this.positions[i + 1] = y0; this.positions[i + 2] = z0;
      this.positions[i + 3] = x1; this.positions[i + 4] = y1; this.positions[i + 5] = z1;
      // 核心偏白紫、末端偏飽和電紫（HDR 觸發 Bloom 柔暈）
      const r0 = 1.65 * bright; const g0 = 1.12 * bright; const b0 = 2.65 * bright;
      const r1 = 1.15 * bright; const g1 = 0.36 * bright; const b1 = 2.45 * bright;
      this.colors[i] = r0; this.colors[i + 1] = g0; this.colors[i + 2] = b0;
      this.colors[i + 3] = r1; this.colors[i + 4] = g1; this.colors[i + 5] = b1;
      segIdx++;
    };

    for (let b = 0; b < BOLT_COUNT; b++) {
      // 球面隨機放射方向，稍微偏左後與外側展開（貼合目標圖左手張開放電構圖）
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.35) * Math.PI * 0.85;
      const dx = Math.cos(theta) * Math.cos(phi);
      const dy = Math.sin(phi);
      const dz = Math.sin(theta) * Math.cos(phi);
      const reach = maxReach * (0.62 + Math.random() * 0.55);

      let px = 0; let py = 0; let pz = 0;
      for (let s = 1; s <= SEGS_PER_BOLT; s++) {
        const t = s / SEGS_PER_BOLT;
        const jag = (1 - t * 0.35) * (0.14 + power * 0.12);
        const nx = dx * reach * t + (Math.random() - 0.5) * jag;
        const ny = dy * reach * t + (Math.random() - 0.5) * jag;
        const nz = dz * reach * t + (Math.random() - 0.5) * jag;
        writeSeg(px, py, pz, nx, ny, nz, 1.05 - t * 0.3);

        // 中段抽出細小紫電分支
        if (s === 2 || s === 3) {
          let bx = nx; let by = ny; let bz = nz;
          const bScale = reach * 0.24;
          for (let k = 0; k < 2; k++) {
            const bnx = bx + (Math.random() - 0.5) * bScale;
            const bny = by + (Math.random() - 0.5) * bScale;
            const bnz = bz + (Math.random() - 0.5) * bScale;
            writeSeg(bx, by, bz, bnx, bny, bnz, 0.72 - k * 0.2);
            bx = bnx; by = bny; bz = bnz;
          }
        }
        px = nx; py = ny; pz = nz;
      }
    }
    this.lines.geometry.attributes['position']!.needsUpdate = true;
    this.lines.geometry.attributes['color']!.needsUpdate = true;
  }

  dispose(): void {
    this.lines.geometry.dispose();
    this.mat.dispose();
  }
}
