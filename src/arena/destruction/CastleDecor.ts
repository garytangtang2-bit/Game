import {
  DoubleSide, Group, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { BannerSpec, TowerWaterfallSpec } from './types';

/** 紅色旗幡材質（帶金黃十字紋理與微風波浪擺動） */
function createBannerMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'CastleBanner',
    side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 pos = position;
  // 越靠下擺受風吹動越明顯
  float sway = (1.0 - uv.y) * 0.14 * sin(uTime * 2.6 + uv.y * 5.0 + instanceMatrix[3].x * 0.7);
  pos.z += sway;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(pos, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec2 vUv;
void main() {
  // 底部燕尾缺口
  float notch = abs(vUv.x - 0.5) * 0.34;
  if (vUv.y < 0.18 - notch) discard;
  // 深紅旗面 + 金黃邊框與十字徽記（貼近設定圖古堡紅旗）
  vec3 red = mix(vec3(0.46, 0.08, 0.11), vec3(0.72, 0.14, 0.16), vUv.y);
  float border = step(vUv.x, 0.09) + step(0.91, vUv.x) + step(0.93, vUv.y);
  float crossV = step(abs(vUv.x - 0.5), 0.065) * step(0.32, vUv.y) * step(vUv.y, 0.80);
  float crossH = step(abs(vUv.y - 0.62), 0.045) * step(0.28, vUv.x) * step(vUv.x, 0.72);
  float goldMask = clamp(border + crossV + crossH, 0.0, 1.0);
  vec3 col = mix(red, vec3(0.94, 0.74, 0.28), goldMask);
  gl_FragColor = vec4(col, 1.0);
}`,
  });
}

/** 塔身細瀑布材質（流動水霧＋夕陽暖白反光） */
function createTowerWaterfallMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'TowerWaterfall',
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  float s1 = 0.5 + 0.5 * sin(vUv.x * 22.0 + sin(vUv.y * 12.0 + uTime * 4.5) * 1.2);
  float s2 = 0.5 + 0.5 * sin(vUv.x * 40.0 - uTime * 3.0 + vUv.y * 20.0);
  float flow = smoothstep(0.22, 0.88, s1 * 0.6 + s2 * 0.4);
  float edgeX = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
  float fadeY = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.9, 1.0, vUv.y));
  vec3 col = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.94, 0.88), flow);
  float a = edgeX * fadeY * (0.45 + 0.42 * flow);
  if (a < 0.02) discard;
  gl_FragColor = vec4(col, a);
}`,
  });
}

/** 古堡裝飾容器：集中繪製所有紅旗與塔側細瀑布（共 2 draw calls） */
export class CastleDecor {
  readonly group = new Group();
  private readonly bannerMat: ShaderMaterial;
  private readonly wfMat: ShaderMaterial;
  private readonly bannerGeo: PlaneGeometry;
  private readonly wfGeo: PlaneGeometry;

  constructor(banners: readonly BannerSpec[], waterfalls: readonly TowerWaterfallSpec[]) {
    this.group.name = 'castleDecor';
    this.bannerGeo = new PlaneGeometry(1, 1, 1, 6);
    this.bannerGeo.translate(0, -0.5, 0);
    this.bannerMat = createBannerMaterial();

    this.wfGeo = new PlaneGeometry(1, 1, 1, 1);
    this.wfGeo.translate(0, -0.5, 0);
    this.wfMat = createTowerWaterfallMaterial();

    const m = new Matrix4();
    const rot = new Matrix4();
    const sc = new Matrix4();
    const pos = new Vector3();

    if (banners.length > 0) {
      const mesh = new InstancedMesh(this.bannerGeo, this.bannerMat, banners.length);
      banners.forEach((b, i) => {
        rot.makeRotationY(b.yaw);
        sc.makeScale(b.width, b.height, 1);
        m.multiplyMatrices(rot, sc);
        m.setPosition(pos.set(b.x, b.y, b.z));
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.group.add(mesh);
    }

    if (waterfalls.length > 0) {
      const wfMesh = new InstancedMesh(this.wfGeo, this.wfMat, waterfalls.length);
      wfMesh.renderOrder = 3;
      waterfalls.forEach((w, i) => {
        rot.makeRotationY(w.yaw);
        sc.makeScale(w.width, w.height, 1);
        m.multiplyMatrices(rot, sc);
        m.setPosition(pos.set(w.x, w.y, w.z));
        wfMesh.setMatrixAt(i, m);
      });
      wfMesh.instanceMatrix.needsUpdate = true;
      this.group.add(wfMesh);
    }
  }

  update(dt: number): void {
    const bt = this.bannerMat.uniforms['uTime'];
    if (bt) bt.value = (bt.value as number) + dt;
    const wt = this.wfMat.uniforms['uTime'];
    if (wt) wt.value = (wt.value as number) + dt;
  }

  dispose(): void {
    this.bannerGeo.dispose();
    this.wfGeo.dispose();
    this.bannerMat.dispose();
    this.wfMat.dispose();
  }
}
