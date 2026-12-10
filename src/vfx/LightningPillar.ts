import { CylinderGeometry, Group, Mesh, ShaderMaterial, Vector3 } from 'three';
import { makeBeamMat } from './SimpleBossBeam';

/**
 * R5-2（第 5 次面試官評審：天雷喺 Boss 身上淡、閃電偏薄）：
 * 命中嗰下由天直插落地嘅粗雷柱——白芯（直徑約 1.8 m）＋紫色外光（直徑約 4.8 m；Boss 喺 25 m 外，1 m 睇落得一條線），
 * 0.34 s 內閃兩下再收窄消失。重用 Boss 光束 shader（同一 program，唔會多編譯）。
 * 平時縮到 0.0001 但留喺場景，令 warmup 時已經編譯好。
 */
const HEIGHT = 34;
const LIFE = 0.34;

export class LightningPillar {
  readonly group = new Group();
  private readonly core: Mesh;
  private readonly glow: Mesh;
  private readonly coreMat: ShaderMaterial;
  private readonly glowMat: ShaderMaterial;
  private age = LIFE;
  private time = 0;

  constructor() {
    this.group.name = 'lightning-pillar';
    const geo = new CylinderGeometry(1, 1, 1, 16, 1, true);
    // 圓柱底喺原點，向上 HEIGHT
    geo.translate(0, 0.5, 0);
    this.coreMat = makeBeamMat('#ffffff', 2.2, 0.6);
    this.glowMat = makeBeamMat('#9a4bff', 1.1, 1.2);
    this.core = new Mesh(geo, this.coreMat);
    this.glow = new Mesh(geo, this.glowMat);
    this.core.frustumCulled = false;
    this.glow.frustumCulled = false;
    this.group.add(this.glow, this.core);
    this.group.scale.setScalar(0.0001);
  }

  /** 喺地面落點觸發一下 */
  strike(ground: Vector3): void {
    this.age = 0;
    this.group.position.copy(ground);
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
    const t = Math.min(1, this.age / LIFE);
    // 光度：即時全亮 → 0.12 s 跌一跌 → 0.16 s 再閃一下 → 收
    const flicker = t < 0.3 ? 1 : t < 0.42 ? 0.45 : t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
    // 闊度：開頭最粗，後段收窄成一條線
    const w = 1 - 0.75 * t * t;
    this.group.scale.set(1, HEIGHT, 1);
    this.core.scale.set(0.9 * w, 1, 0.9 * w);
    this.glow.scale.set(2.4 * w, 1, 2.4 * w);
    this.coreMat.uniforms.uOpacity!.value = 1.4 * flicker;
    this.glowMat.uniforms.uOpacity!.value = 0.9 * flicker;
  }
}
