import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { Color, Uniform, Vector2, Vector3, type PerspectiveCamera } from 'three';

const SUN_GLOW_FRAG = /* glsl */ `
uniform vec2 uSunUv;
uniform float uSunVis;
uniform float uIntensity;
uniform vec3 uColor;
uniform vec3 uHaloColor;

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  if (uSunVis <= 0.001 || uIntensity <= 0.001) {
    outputColor = inputColor;
    return;
  }
  vec2 delta = uv - uSunUv;
  vec2 aspectDelta = vec2(delta.x * (resolution.x / max(1.0, resolution.y)), delta.y);
  float dist = length(aspectDelta);

  // 輕量 6-tap 深度遮擋徑向採樣：從當前像素往太陽方向步進，遇天空（depth > 0.992）累積體積光束
  float raySum = 0.0;
  float weight = 1.0;
  vec2 stepUv = (uSunUv - uv) * (0.48 / 6.0);
  vec2 sampleUv = uv;
  for (int i = 0; i < 6; i++) {
    sampleUv += stepUv;
    vec2 cUv = clamp(sampleUv, vec2(0.001), vec2(0.999));
    float d = readDepth(cUv);
    float skyMask = smoothstep(0.985, 0.998, d);
    raySum += skyMask * weight;
    weight *= 0.80;
  }
  raySum /= 3.6;

  // 大範圍暖粉金太陽光暈＋穿過古堡塔樓縫隙的體積光束（加入微抖動避免平滑光暈出現色帶）
  float halo = exp(-dist * 2.4) * 0.45 + exp(-dist * 7.5) * 0.65;
  float radialFade = exp(-dist * 1.65);
  vec3 shafts = uColor * raySum * radialFade * 0.95;
  vec3 bloomHalo = mix(uHaloColor, uColor, exp(-dist * 4.0)) * halo * (0.42 + 0.58 * raySum);
  float dither = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * (0.75 / 255.0);
  vec3 added = (shafts + bloomHalo) * uIntensity * uSunVis;
  outputColor = vec4(max(inputColor.rgb + added + dither, vec3(0.0)), inputColor.a);
}
`;

const FAR_DOF_FRAG = /* glsl */ `
uniform float uStrength;
uniform float uFocusStart;
uniform float uFocusEnd;

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  if (uStrength <= 0.001 || depth >= 0.9999) {
    outputColor = inputColor;
    return;
  }
  // 還原視空間線性距離（公尺），僅柔化遠景古堡與雲海，確保近景角色銳利
  float viewZ = getViewZ(depth);
  float dist = -viewZ;
  float coc = smoothstep(uFocusStart, uFocusEnd, dist) * uStrength;
  if (coc <= 0.01) {
    outputColor = inputColor;
    return;
  }
  vec2 px = texelSize * (1.1 + coc * 2.2);
  vec4 acc = inputColor * 0.36;
  acc += texture2D(inputBuffer, uv + vec2(px.x, px.y)) * 0.16;
  acc += texture2D(inputBuffer, uv + vec2(-px.x, px.y)) * 0.16;
  acc += texture2D(inputBuffer, uv + vec2(px.x, -px.y)) * 0.16;
  acc += texture2D(inputBuffer, uv + vec2(-px.x, -px.y)) * 0.16;
  outputColor = mix(inputColor, acc, clamp(coc, 0.0, 0.52));
}
`;

/** 屏幕空間夕陽大光暈與輕量體積光束（合併進既有 EffectPass，零額外 RT 切換） */
export class SunGlowEffect extends Effect {
  private readonly projVec = new Vector3();
  private readonly camFwd = new Vector3();

  constructor(intensity = 0.42) {
    super('SunGlowEffect', SUN_GLOW_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform<unknown>>([
        ['uSunUv', new Uniform(new Vector2(0.25, 0.75))],
        ['uSunVis', new Uniform(0)],
        ['uIntensity', new Uniform(intensity)],
        ['uColor', new Uniform(new Color('#ffcf86'))],
        ['uHaloColor', new Uniform(new Color('#f58eb8'))],
      ]),
    });
  }

  /** 每幀將世界太陽方向投影至螢幕 UV，視線背離太陽時自動平滑淡出 */
  updateSun(camera: PerspectiveCamera, sunDir: Vector3, enabled: boolean, intensity: number): void {
    const uInt = this.uniforms.get('uIntensity');
    if (uInt) uInt.value = enabled ? intensity : 0;
    const uVis = this.uniforms.get('uSunVis');
    if (!enabled || intensity <= 0) {
      if (uVis) uVis.value = 0;
      return;
    }
    camera.getWorldDirection(this.camFwd);
    const facing = this.camFwd.dot(sunDir);
    const vis = Math.max(0, Math.min(1, (facing + 0.15) / 0.65));
    if (uVis) uVis.value = vis;
    if (vis <= 0.001) return;

    this.projVec.copy(camera.position).addScaledVector(sunDir, 500).project(camera);
    const uv = this.uniforms.get('uSunUv')?.value as Vector2 | undefined;
    if (uv) uv.set(this.projVec.x * 0.5 + 0.5, this.projVec.y * 0.5 + 0.5);
  }
}

/** 輕微遠景景深柔化（5-tap 深度模糊，近景完全銳利、遠景柔和，可隨時開關） */
export class FarSoftDofEffect extends Effect {
  constructor(strength = 0.45) {
    super('FarSoftDofEffect', FAR_DOF_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform<unknown>>([
        ['uStrength', new Uniform(strength)],
        // 僅柔化遠於 82 m 的極遠地平線景物，確保衛星島與主角中景古堡清晰銳利
        ['uFocusStart', new Uniform(82.0)],
        ['uFocusEnd', new Uniform(245.0)],
      ]),
    });
  }

  setStrength(enabled: boolean, strength: number): void {
    const u = this.uniforms.get('uStrength');
    if (u) u.value = enabled ? Math.max(0, Math.min(1, strength)) : 0;
  }
}
