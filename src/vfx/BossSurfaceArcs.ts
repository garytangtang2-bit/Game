import { CylinderGeometry, Group, Mesh, ShaderMaterial, Vector3 } from 'three';
import { makeBeamMat } from './SimpleBossBeam';

/**
 * R7-3（第 7 次面試官評審：雷系命中 Boss 冇受擊反應）→ Boss 身表面電弧爬行 0.35 s。
 * 喺目標圓柱表面（半徑＝目標半徑＋0.15 m）畫 ARCS 條短鋸齒電弧：
 * 每條沿身體橫向繞行（同時上下擺），每 REJAG_SEC 秒換一次形狀＝「劈啪」跳動，
 * 起點沿圓周慢慢移位＝爬行感；後段淡出。
 * 每段係一支細圓柱（白芯＋紫光），重用 Boss 光束 shader（同 LightningPillar 同一 program，唔會多編譯）。
 * 平時縮到 0.0001 但留喺場景，warmup 時已經編譯好。
 */
const ARCS = 5;
const SEGS = 6;
const LIFE = 0.35;
const REJAG_SEC = 0.06;
// 第一版 0.09／0.36 喺 Boss 身上似頭髮絲、同主雷柱撞埋 → 加粗約 50%
const CORE_R = 0.14;
const GLOW_R = 0.55;
/** 每條電弧繞身體嘅弧度（約 70°） */
const ARC_SPAN = 1.2;

interface Arc {
  readonly cores: Mesh[];
  readonly glows: Mesh[];
  readonly pts: Vector3[];
  /** 起始角度、高度比例、爬行速度（弧度／秒） */
  ang: number;
  hk: number;
  crawl: number;
}

export class BossSurfaceArcs {
  readonly group = new Group();
  private readonly coreMat: ShaderMaterial;
  private readonly glowMat: ShaderMaterial;
  private readonly arcs: Arc[] = [];
  private readonly up = new Vector3(0, 1, 0);
  private readonly tmpDir = new Vector3();
  private readonly center = new Vector3();
  private radius = 1;
  private height = 1;
  private age = LIFE;
  private sinceJag = 0;
  private time = 0;

  constructor() {
    this.group.name = 'boss-surface-arcs';
    const geo = new CylinderGeometry(1, 1, 1, 6, 1, true);
    geo.translate(0, 0.5, 0);
    this.coreMat = makeBeamMat('#ffffff', 2.2, 0.6);
    this.glowMat = makeBeamMat('#a35cff', 1.1, 1.2);
    for (let a = 0; a < ARCS; a++) {
      const arc: Arc = { cores: [], glows: [], pts: [], ang: 0, hk: 0, crawl: 0 };
      for (let i = 0; i <= SEGS; i++) arc.pts.push(new Vector3());
      for (let i = 0; i < SEGS; i++) {
        const g = new Mesh(geo, this.glowMat);
        const c = new Mesh(geo, this.coreMat);
        g.frustumCulled = false;
        c.frustumCulled = false;
        arc.glows.push(g);
        arc.cores.push(c);
        this.group.add(g, c);
      }
      this.arcs.push(arc);
    }
    this.group.scale.setScalar(0.0001);
  }

  /** 喺目標身上觸發：base＝目標腳底位置 */
  trigger(base: Vector3, radius: number, height: number): void {
    this.center.copy(base);
    this.radius = radius + 0.15;
    this.height = height;
    this.age = 0;
    this.sinceJag = 0;
    const face = Math.random() * Math.PI * 2;
    this.arcs.forEach((arc, i) => {
      // 5 條平均分佈身體四周，高度由腰到膊頭
      arc.ang = face + (i / ARCS) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
      arc.hk = 0.3 + Math.random() * 0.55;
      arc.crawl = (Math.random() < 0.5 ? -1 : 1) * (2.5 + Math.random() * 2.5);
    });
    this.rejag();
  }

  /** 為每條電弧生成一條新鋸齒路徑（貼住目標圓柱表面，向外微凸） */
  private rejag(): void {
    for (const arc of this.arcs) {
      const h0 = arc.hk * this.height;
      for (let i = 0; i <= SEGS; i++) {
        const k = i / SEGS;
        const a = arc.ang + (k - 0.5) * ARC_SPAN;
        const r = this.radius * (1 + Math.random() * 0.12);
        const y = h0 + (Math.random() - 0.5) * this.height * 0.14 + (k - 0.5) * this.height * 0.08;
        arc.pts[i]!.set(Math.cos(a) * r, y, Math.sin(a) * r);
      }
    }
  }

  private layout(arc: Arc, w: number): void {
    for (let i = 0; i < SEGS; i++) {
      const a = arc.pts[i]!;
      const b = arc.pts[i + 1]!;
      this.tmpDir.subVectors(b, a);
      const len = Math.max(0.001, this.tmpDir.length());
      this.tmpDir.divideScalar(len);
      const core = arc.cores[i]!;
      const glow = arc.glows[i]!;
      core.position.copy(a);
      glow.position.copy(a);
      core.quaternion.setFromUnitVectors(this.up, this.tmpDir);
      glow.quaternion.copy(core.quaternion);
      core.scale.set(CORE_R * w, len + CORE_R, CORE_R * w);
      glow.scale.set(GLOW_R * w, len + CORE_R, GLOW_R * w);
    }
  }

  update(dt: number): void {
    this.time += dt;
    this.coreMat.uniforms.uTime!.value = this.time;
    this.glowMat.uniforms.uTime!.value = this.time;
    if (this.age >= LIFE) {
      this.group.scale.setScalar(0.0001);
      return;
    }
    this.age += dt;
    this.sinceJag += dt;
    // 爬行：起點沿身體圓周移動
    for (const arc of this.arcs) arc.ang += arc.crawl * dt;
    if (this.sinceJag >= REJAG_SEC) {
      this.sinceJag = 0;
      this.rejag();
    }
    const t = Math.min(1, this.age / LIFE);
    // 光度：頭 60% 全亮（逐格閃爍），之後淡出
    const flicker = (Math.random() < 0.2 ? 0.45 : 1) * (t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4);
    this.group.position.copy(this.center);
    this.group.scale.setScalar(1);
    for (const arc of this.arcs) this.layout(arc, 1 - 0.4 * t);
    this.coreMat.uniforms.uOpacity!.value = 1.6 * flicker;
    this.glowMat.uniforms.uOpacity!.value = 0.9 * flicker;
  }
}
