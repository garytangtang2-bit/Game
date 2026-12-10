import { CylinderGeometry, Group, Mesh, ShaderMaterial, Vector3 } from 'three';
import { makeBeamMat } from './SimpleBossBeam';

/**
 * R5-2（第 5 次面試官評審：天雷喺 Boss 身上淡、閃電偏薄）→ 由天直插落地嘅雷擊。
 * Gary 2026-12-10：「落雷太直，完全唔似落雷」→ 由一條直圓柱改成鋸齒形雷電：
 * - 主幹 12 段折線，每段左右亂擺（中段最大、近地面收細，準確劈中落點）
 * - 兩條分叉由主幹中段斜斜劈出，較幼、較早熄
 * - 第二下閃光時重新生成一條新形狀（真雷會「劈啪」閃幾下，每下唔同路徑）
 * 每段係一支細圓柱：白芯＋紫色外光，重用 Boss 光束 shader（同一 program，唔會多編譯）。
 * Gary 12-10「雷電太細條」：主幹加粗一倍、分叉 4 條、連劈三下、落點地面白紫衝擊圈、天頂雲層閃光。
 * 平時縮到 0.0001 但留喺場景，令 warmup 時已經編譯好。
 */
const HEIGHT = 34;
/** Gary 12-10「雷電太細條」：劈三下（每下新路徑）→ 壽命 0.34 → 0.52 s */
// 12-10 最後調整（F6「一下就完」，參考片重擊餘韻 0.6–2 s）：0.52 → 0.95 s，三下劈落平均拉開
const LIFE = 0.95;
const MAIN_SEGS = 12;
const BRANCHES = 4;
const BRANCH_SEGS = 6;
/** 主幹白芯／紫光半徑（米）：Gary 12-10 嫌幼 → 約加粗一倍 */
// R7-3（第 7 次評審：雷柱仍然似一條紫線）→ 再粗 50%
const CORE_R = 1.0;
const GLOW_R = 3.9;
/** 第 2、3 下閃光換新路徑嘅時間比例 */
const REJAG_AT = [0.3, 0.6] as const;

interface BoltLine {
  readonly cores: Mesh[];
  readonly glows: Mesh[];
  readonly pts: Vector3[];
  /** 粗幼倍數（分叉較幼） */
  readonly widthMul: number;
}

export class LightningPillar {
  readonly group = new Group();
  private readonly coreMat: ShaderMaterial;
  private readonly glowMat: ShaderMaterial;
  private readonly branchCoreMat: ShaderMaterial;
  private readonly branchGlowMat: ShaderMaterial;
  private readonly main: BoltLine;
  private readonly branches: BoltLine[] = [];
  private readonly up = new Vector3(0, 1, 0);
  private readonly tmpDir = new Vector3();
  private age = LIFE;
  private time = 0;
  /** 已經換咗幾多次新路徑 */
  private rejagCount = 0;
  /** 落點地面衝擊圈（白芯＋紫光，向外擴散）同天頂雲層閃光盤 */
  private readonly ringCore: Mesh;
  private readonly ringGlow: Mesh;
  private readonly skyFlash: Mesh;
  private readonly ringCoreMat: ShaderMaterial;
  private readonly ringGlowMat: ShaderMaterial;
  private readonly skyMat: ShaderMaterial;

  constructor() {
    this.group.name = 'lightning-pillar';
    const geo = new CylinderGeometry(1, 1, 1, 10, 1, true);
    // 每段圓柱底喺原點，向上 1 m，再按兩點距離拉長
    geo.translate(0, 0.5, 0);
    this.coreMat = makeBeamMat('#ffffff', 2.2, 0.6);
    this.glowMat = makeBeamMat('#9a4bff', 1.1, 1.2);
    this.branchCoreMat = makeBeamMat('#f4e8ff', 2.2, 0.6);
    this.branchGlowMat = makeBeamMat('#8a3cff', 1.1, 1.2);
    this.main = this.makeLine(geo, MAIN_SEGS, 1, this.coreMat, this.glowMat);
    for (let b = 0; b < BRANCHES; b++) {
      this.branches.push(this.makeLine(geo, BRANCH_SEGS, 0.42, this.branchCoreMat, this.branchGlowMat));
    }
    // 衝擊圈／雲層閃光：同一個光束 shader（唔會多編譯 program），用矮闊開口圓柱做一圈光牆
    this.ringCoreMat = makeBeamMat('#ffffff', 2.2, 0.6);
    this.ringGlowMat = makeBeamMat('#a35cff', 1.1, 1.2);
    this.skyMat = makeBeamMat('#c9a2ff', 1.1, 1.2);
    this.ringCore = new Mesh(geo, this.ringCoreMat);
    this.ringGlow = new Mesh(geo, this.ringGlowMat);
    this.skyFlash = new Mesh(geo, this.skyMat);
    for (const m of [this.ringCore, this.ringGlow, this.skyFlash]) {
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.group.scale.setScalar(0.0001);
  }

  private makeLine(geo: CylinderGeometry, segs: number, widthMul: number, coreMat: ShaderMaterial, glowMat: ShaderMaterial): BoltLine {
    const line: BoltLine = { cores: [], glows: [], pts: [], widthMul };
    for (let i = 0; i <= segs; i++) line.pts.push(new Vector3());
    for (let i = 0; i < segs; i++) {
      const g = new Mesh(geo, glowMat);
      const c = new Mesh(geo, coreMat);
      g.frustumCulled = false;
      c.frustumCulled = false;
      line.glows.push(g);
      line.cores.push(c);
      this.group.add(g, c);
    }
    return line;
  }

  /** 喺地面落點觸發一下 */
  strike(ground: Vector3): void {
    this.age = 0;
    this.rejagCount = 0;
    this.group.position.copy(ground);
    this.buildPath();
  }

  /** 生成一條新嘅鋸齒路徑（主幹＋分叉），座標相對落點 */
  private buildPath(): void {
    const pts = this.main.pts;
    // 頂端喺天上偏少少，唔好直上直落
    const topX = (Math.random() - 0.5) * 6;
    const topZ = (Math.random() - 0.5) * 6;
    for (let i = 0; i <= MAIN_SEGS; i++) {
      const k = i / MAIN_SEGS; // 0＝天頂、1＝地面
      const y = HEIGHT * (1 - k);
      // 擺幅：中段最大、兩端收到 0（準確劈中落點）
      const amp = i === 0 || i === MAIN_SEGS ? 0 : 2.4 * Math.sin(k * Math.PI) * (0.55 + 0.45 * (1 - k));
      pts[i]!.set(
        topX * (1 - k) + (Math.random() - 0.5) * 2 * amp,
        y,
        topZ * (1 - k) + (Math.random() - 0.5) * 2 * amp,
      );
    }
    // 分叉：由主幹第 3–8 點劈出，向外向下
    for (const br of this.branches) {
      const startIdx = 3 + Math.floor(Math.random() * 6);
      br.pts[0]!.copy(pts[startIdx]!);
      const ang = Math.random() * Math.PI * 2;
      const ox = Math.cos(ang);
      const oz = Math.sin(ang);
      for (let i = 1; i < br.pts.length; i++) {
        const prev = br.pts[i - 1]!;
        br.pts[i]!.set(
          prev.x + ox * (1.2 + Math.random() * 1.2) + (Math.random() - 0.5) * 1.4,
          prev.y - (1.6 + Math.random() * 1.6),
          prev.z + oz * (1.2 + Math.random() * 1.2) + (Math.random() - 0.5) * 1.4,
        );
      }
    }
  }

  /** 將一條折線每段圓柱擺到兩點之間 */
  private layoutLine(line: BoltLine, w: number, taper: boolean): void {
    for (let i = 0; i < line.cores.length; i++) {
      const a = line.pts[i]!;
      const b = line.pts[i + 1]!;
      this.tmpDir.subVectors(b, a);
      const len = Math.max(0.001, this.tmpDir.length());
      this.tmpDir.divideScalar(len);
      // 分叉越出越幼
      const tip = taper ? 1 - (i / line.cores.length) * 0.7 : 1;
      const rc = CORE_R * line.widthMul * w * tip;
      const rg = GLOW_R * line.widthMul * w * tip;
      const core = line.cores[i]!;
      const glow = line.glows[i]!;
      core.position.copy(a);
      glow.position.copy(a);
      core.quaternion.setFromUnitVectors(this.up, this.tmpDir);
      glow.quaternion.copy(core.quaternion);
      // 每段稍為長少少，接駁位唔會穿窿
      core.scale.set(rc, len + rc * 0.6, rc);
      glow.scale.set(rg, len + rc * 0.6, rg);
    }
  }

  update(dt: number): void {
    this.time += dt;
    for (const m of [this.coreMat, this.glowMat, this.branchCoreMat, this.branchGlowMat, this.ringCoreMat, this.ringGlowMat, this.skyMat]) {
      m.uniforms.uTime!.value = this.time;
    }
    if (this.age >= LIFE) {
      this.group.scale.setScalar(0.0001);
      return;
    }
    this.age += dt;
    const t = Math.min(1, this.age / LIFE);
    // 光度：劈落全亮 → 跌暗 → 第二下（新路徑）→ 跌暗 → 第三下（新路徑）→ 收
    const nextRejag = REJAG_AT[this.rejagCount];
    if (nextRejag !== undefined && t >= nextRejag) {
      this.rejagCount++;
      this.buildPath();
    }
    const flicker = t < 0.22 ? 1 : t < 0.3 ? 0.3 : t < 0.5 ? 1 : t < 0.6 ? 0.3 : t < 0.72 ? 1 : 1 - (t - 0.72) / 0.28;
    // 闊度：開頭最粗，後段收窄
    const w = 1 - 0.5 * t * t;
    // 地面衝擊圈：0.25 s 內由 1 m 擴到 11 m，光牆由 1.4 m 高壓到 0.3 m
    const rt = Math.min(1, this.age / 0.25);
    const ringR = 1 + 10 * (1 - (1 - rt) * (1 - rt));
    const ringH = 1.4 - 1.1 * rt;
    this.ringCore.scale.set(ringR * 0.97, ringH * 0.6, ringR * 0.97);
    this.ringGlow.scale.set(ringR, ringH, ringR);
    this.ringCore.position.set(0, 0.05, 0);
    this.ringGlow.position.set(0, 0.05, 0);
    const ringFade = 1 - rt;
    this.ringCoreMat.uniforms.uOpacity!.value = 1.6 * ringFade;
    this.ringGlowMat.uniforms.uOpacity!.value = 1.0 * ringFade;
    // 天頂雲層閃光：雷頂位置一個扁闊光盤，跟住每下閃
    const top = this.main.pts[0]!;
    this.skyFlash.position.set(top.x, top.y - 0.6, top.z);
    this.skyFlash.scale.set(9, 1.2, 9);
    this.skyMat.uniforms.uOpacity!.value = 0.55 * flicker;
    this.group.scale.setScalar(1);
    this.layoutLine(this.main, w, false);
    for (const br of this.branches) this.layoutLine(br, w, true);
    this.coreMat.uniforms.uOpacity!.value = 1.5 * flicker;
    this.glowMat.uniforms.uOpacity!.value = 0.85 * flicker;
    // 分叉後段先熄
    const brFade = flicker * (t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.2));
    this.branchCoreMat.uniforms.uOpacity!.value = 1.3 * brFade;
    this.branchGlowMat.uniforms.uOpacity!.value = 0.7 * brFade;
  }
}
