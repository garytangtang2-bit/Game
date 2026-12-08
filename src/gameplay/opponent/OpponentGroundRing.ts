import { Color, DoubleSide, Group, Mesh, NormalBlending, PlaneGeometry, ShaderMaterial } from 'three';

export type RingPhase = 'starting' | 'active' | 'ending' | 'finished';

/**
 * 對手腳下地面軟光環（參照 00GameDevs `effects/area/spell-indicator-circle.js` 寫法）：
 * - 純 ShaderMaterial 繪製（零貼圖），以 `fwidth` 做反鋸齒與緩慢流光；
 * - 具備四段生命週期（starting → active → ending → finished）與 `seek(t)`、`dispose()`。
 */
export class OpponentGroundRing {
  readonly group = new Group();
  private readonly geometry: PlaneGeometry;
  private readonly material: ShaderMaterial;
  private readonly mesh: Mesh;
  private readonly uniforms: {
    uTime: { value: number };
    uOpacity: { value: number };
    uPulse: { value: number };
    uColor: { value: Color };
    uEdgeColor: { value: Color };
  };

  private elapsed = 0;
  private endAge = 0;
  private ending = false;
  private isFinished = false;
  private disposed = false;

  constructor(radius = 1.15, colorHex = '#b84dff', edgeHex = '#ff6ef0') {
    this.group.name = 'opponentGroundRing';
    this.uniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uPulse: { value: 0 },
      uColor: { value: new Color(colorHex) },
      uEdgeColor: { value: new Color(edgeHex) },
    };

    this.geometry = new PlaneGeometry(2.04, 2.04);
    this.geometry.rotateX(-Math.PI / 2);
    this.material = new ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: DoubleSide,
      forceSinglePass: true,
      blending: NormalBlending,
      toneMapped: false,
      vertexShader: `
        varying vec2 vPoint;
        void main() {
          vPoint = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime, uOpacity, uPulse;
        uniform vec3 uColor, uEdgeColor;
        varying vec2 vPoint;
        void main() {
          vec2 p = vPoint;
          float r = length(p);
          float aa = max(length(fwidth(p)) * 0.75, 0.002);
          float angle = atan(p.y, abs(p.x) + abs(p.y) < 1e-6 ? 1e-6 : p.x);

          // 主外環、內側柔光暈與緩慢旋轉的弧段標記
          float outerMask = smoothstep(1.0 + aa, 1.0 - aa, r);
          float ringEdge = (1.0 - smoothstep(0.03, 0.095 + aa, abs(r - 0.86)));
          float innerRing = (1.0 - smoothstep(0.015, 0.05 + aa, abs(r - 0.62))) * 0.42;
          float softFill = (1.0 - smoothstep(0.18, 0.92, r)) * 0.18;
          float arcWave = pow(0.5 + 0.5 * sin(angle * 4.0 - uTime * 2.1), 4.0);
          float pulseBoost = 1.0 + uPulse * 0.65;

          float alpha = (softFill + ringEdge * (0.58 + 0.24 * arcWave) + innerRing) * outerMask * uOpacity;
          if (alpha < 0.002) discard;

          vec3 col = mix(uColor, uEdgeColor, clamp(ringEdge * 0.82 + arcWave * 0.25 + uPulse * 0.45, 0.0, 1.0));
          col *= pulseBoost;
          gl_FragColor = vec4(col, min(0.92, alpha));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.position.y = 0.04;
    this.mesh.scale.set(radius, 1, radius);
    this.mesh.renderOrder = 3;
    this.group.add(this.mesh);
  }

  get phase(): RingPhase {
    if (this.isFinished) return 'finished';
    if (this.ending) return 'ending';
    return this.elapsed < 0.25 ? 'starting' : 'active';
  }

  get finished(): boolean {
    return this.isFinished;
  }

  /** 由時間決定外觀（支援 seek） */
  seek(t: number, pulse = 0): void {
    this.elapsed = Math.max(0, t);
    this.uniforms.uTime.value = this.elapsed;
    this.uniforms.uPulse.value = Math.max(0, Math.min(1, pulse));
    const startFade = Math.min(1, this.elapsed / 0.25);
    const endFade = this.ending ? Math.max(0, 1 - this.endAge / 0.35) : 1;
    this.uniforms.uOpacity.value = this.isFinished ? 0 : startFade * endFade;
    this.group.visible = !this.disposed && !this.isFinished;
  }

  update(dt: number, pulse = 0): void {
    if (this.disposed || this.isFinished || dt < 0) return;
    this.elapsed += dt;
    if (this.ending) {
      this.endAge += dt;
      if (this.endAge >= 0.35) this.isFinished = true;
    }
    this.seek(this.elapsed, pulse);
  }

  reset(): void {
    if (this.disposed) return;
    this.elapsed = 0;
    this.endAge = 0;
    this.ending = false;
    this.isFinished = false;
    this.seek(0, 0);
  }

  stop(): void {
    if (!this.disposed && !this.ending && !this.isFinished) {
      this.ending = true;
      this.endAge = 0;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isFinished = true;
    this.group.visible = false;
    this.group.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.group.clear();
  }
}
