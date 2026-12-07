import { Camera, Color, PlaneGeometry, ShaderMaterial, UniformsLib, Vector3, type Object3D } from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { windUniforms } from '../world/Wind';
import { LAYER_REFLECT, LAYER_SHARED } from './Layers';

/**
 * 取得 Reflector 內部的鏡像相機（three r16x 起提供 getReflectionCamera，型別定義未收錄）。
 * 鏡像相機是第一次渲染時由主相機 clone 出來的，圖層也跟著複製；要每幀改回反射專用圖層。
 */
function reflectionCameraOf(reflector: Reflector, camera: Camera): Camera | null {
  const fn: unknown = Reflect.get(reflector, 'getReflectionCamera');
  if (typeof fn !== 'function') return null;
  const result: unknown = fn.call(reflector, camera);
  return result instanceof Camera ? result : null;
}

/**
 * 河水：平面反射（Reflector：以鏡像相機把場景渲染到半解析度貼圖，斜截近平面避免水下物體入鏡）。
 *
 * 水色 = mix(水體顏色, 反射, 菲涅耳)。漣漪以數組行進正弦波的解析導數求法線，
 * 同時用來擾動反射貼圖座標，讓倒影隨水波輕晃。
 * 低畫質時跳過反射 pass（省一次整個場景的渲染），以天空地平線色代替。
 */
const WATER_SHADER = {
  name: 'CanalWater',
  uniforms: {
    color: { value: new Color(1, 1, 1) },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uTime: windUniforms.uTime,
    uDeep: { value: new Color(0.012, 0.022, 0.018) },
    uFallback: { value: new Color(0.3, 0.25, 0.25) },
    uReflect: { value: 1 },
    ...UniformsLib.fog,
  },
  vertexShader: /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vReflUv;
varying vec3 vWorld;
#include <fog_pars_vertex>
void main() {
  vReflUv = textureMatrix * vec4(position, 1.0);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uFallback;
uniform float uReflect;
varying vec4 vReflUv;
varying vec3 vWorld;
#include <fog_pars_fragment>

// 高度場 h = Σ a·sin(k·p + ωt) 的梯度：振幅小、方向分散，模擬無風河面的細碎漣漪
vec2 rippleGrad(vec2 p, float t) {
  vec2 g = vec2(0.0);
  vec2 k;
  k = vec2(1.9, 0.7);  g += 0.010 * cos(dot(k, p) + t * 1.7) * k;
  k = vec2(-1.2, 2.3); g += 0.008 * cos(dot(k, p) + t * 2.1) * k;
  k = vec2(3.7, -2.9); g += 0.004 * cos(dot(k, p) + t * 2.9) * k;
  k = vec2(-5.3, -4.1); g += 0.0025 * cos(dot(k, p) + t * 3.6) * k;
  k = vec2(8.1, 6.7);  g += 0.0012 * cos(dot(k, p) - t * 4.3) * k;
  // 沿河道（Z）的緩慢流動
  k = vec2(0.35, 1.3); g += 0.018 * cos(dot(k, p) - t * 0.9) * k;
  return g;
}

void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float dist = length(cameraPosition - vWorld);
  vec2 g = rippleGrad(vWorld.xz, uTime);
  // 遠處的高頻漣漪在像素內抵消：依距離衰減，避免閃爍
  g *= 1.0 / (1.0 + dist * 0.04);
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  float cosT = max(dot(n, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
  vec3 refl;
  if (uReflect > 0.5) {
    vec2 uv = vReflUv.xy / vReflUv.w + n.xz * 0.06;
    refl = texture2D(tDiffuse, uv).rgb;
  } else {
    refl = uFallback;
  }
  // 水體：近看較清（帶綠），遠看與倒影融合
  vec3 col = mix(uDeep, refl, clamp(fres * 1.15 + 0.12, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`,
};

export class CanalWater {
  readonly mesh: Reflector;
  private readonly material: ShaderMaterial;
  private readonly renderReflection: Reflector['onBeforeRender'];
  private reflectionEnabled = true;
  private scale = 0.5;

  constructor(width: number, length: number, center: Vector3, fallback: Color) {
    this.mesh = new Reflector(new PlaneGeometry(width, length), {
      shader: WATER_SHADER,
      textureWidth: 512,
      textureHeight: 512,
      clipBias: 0.003,
      multisample: 0,
    });
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.copy(center);
    this.mesh.name = 'water';
    this.mesh.updateMatrixWorld();
    const mat = this.mesh.material;
    if (!(mat instanceof ShaderMaterial)) throw new Error('Reflector 材質型別不符');
    this.material = mat;
    mat.fog = true;
    // Reflector 會複製 uniform 物件；時間要改回共用的風場 uniform 才會每幀更新
    mat.uniforms.uTime = windUniforms.uTime;
    const fb = mat.uniforms.uFallback;
    if (fb) (fb.value as Color).copy(fallback);
    const original = this.mesh.onBeforeRender;
    let warned = false;
    // 反射只看共用圖層 + 低模建築（半解析度、被波紋扭曲，精細瓦楞看不出來）
    this.renderReflection = (renderer, scene, camera, geometry, material, group): void => {
      const rc = reflectionCameraOf(this.mesh, camera);
      if (rc) {
        rc.layers.set(LAYER_SHARED);
        rc.layers.enable(LAYER_REFLECT);
      } else if (!warned) {
        warned = true;
        console.warn('CanalWater：取不到鏡像相機，反射會缺少低模建築');
      }
      original.call(this.mesh, renderer, scene, camera, geometry, material, group);
    };
    this.mesh.onBeforeRender = this.renderReflection;
  }

  /** 品質切換：反射開關與解析度比例 */
  setQuality(reflection: boolean, scale: number): void {
    this.reflectionEnabled = reflection;
    this.scale = scale;
    this.mesh.onBeforeRender = reflection ? this.renderReflection : (): void => {};
    const u = this.material.uniforms.uReflect;
    if (u) u.value = reflection ? 1 : 0;
  }

  /** 依畫布實際像素更新反射貼圖大小 */
  setSize(width: number, height: number): void {
    if (!this.reflectionEnabled) return;
    this.mesh.getRenderTarget().setSize(Math.max(64, Math.round(width * this.scale)), Math.max(64, Math.round(height * this.scale)));
  }

  addTo(parent: Object3D): void {
    parent.add(this.mesh);
  }
}
