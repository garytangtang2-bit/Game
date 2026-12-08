import {
  AdditiveBlending, Color, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, type Vector3,
} from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uColor;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);

  // 外環、中環與旋轉符文刻度
  float outerRing = smoothstep(0.045, 0.012, abs(r - 0.88));
  float innerRing = smoothstep(0.035, 0.01, abs(r - 0.56));
  float runes = step(0.35, sin(a * 12.0 + uTime * 3.8)) * smoothstep(0.07, 0.01, abs(r - 0.72));
  // 六芒星幾何線條感
  float star = smoothstep(0.06, 0.01, abs(r - (0.36 + 0.14 * cos(a * 6.0 - uTime * 2.4))));
  float coreGlow = exp(-r * 3.4) * 0.65;

  float mask = clamp(outerRing + innerRing * 0.85 + runes * 0.9 + star * 0.75 + coreGlow, 0.0, 1.6);
  float alpha = mask * uAlpha * smoothstep(1.0, 0.86, r);
  if (alpha < 0.01) discard;
  vec3 col = uColor * (1.35 + outerRing * 1.1 + runes * 0.8);
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * 主角施法時於腳底展開的旋轉魔法陣光圈（1 draw call，程序化 shader）。
 */
export class MagicCircle {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private life = 0;
  private duration = 0.85;
  private time = 0;

  constructor() {
    const geo = new PlaneGeometry(3.4, 3.4);
    geo.rotateX(-Math.PI / 2);
    this.mat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uColor: { value: new Color('#ff7a1c') },
      },
    });
    this.mesh = new Mesh(geo, this.mat);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** 在施法者腳下激發法陣 */
  trigger(pos: Vector3, colorHex: string, duration = 0.9): void {
    this.mesh.position.set(pos.x, pos.y + 0.08, pos.z);
    (this.mat.uniforms['uColor']!.value as Color).set(colorHex);
    this.duration = duration;
    this.life = duration;
    this.mesh.visible = true;
  }

  update(dt: number, followPos?: Vector3): void {
    if (this.life <= 0) return;
    this.life = Math.max(0, this.life - dt);
    this.time += dt;
    if (followPos) {
      this.mesh.position.set(followPos.x, followPos.y + 0.08, followPos.z);
    }
    const p = 1 - this.life / Math.max(0.01, this.duration);
    // 快速展開後平緩淡出
    const fadeIn = Math.min(1, p * 6.5);
    const fadeOut = Math.min(1, (1 - p) * 2.2);
    const scale = 0.55 + Math.min(1, p * 4.5) * 0.65;
    this.mesh.scale.setScalar(scale);
    this.mat.uniforms['uTime']!.value = this.time;
    this.mat.uniforms['uAlpha']!.value = fadeIn * fadeOut * 0.92;
    if (this.life <= 0) this.mesh.visible = false;
  }

  reset(): void {
    this.life = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
