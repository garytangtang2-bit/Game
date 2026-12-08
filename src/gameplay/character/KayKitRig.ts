import {
  AdditiveBlending, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  NearestFilter, type Object3D, PlaneGeometry, SphereGeometry, Vector2,
} from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import { createCapeTextures } from './CapeTexture';

/** 為角色材質加上極細的視角 Fresnel 輪廓光（高次方、低強度，避免整人發光） */
export function attachFresnelRim(mat: MeshStandardMaterial, hex: string, strength: number, power = 4.0): void {
  const rimCol = new Color(hex);
  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uRimColor'] = { value: rimCol };
      shader.uniforms['uRimStrength'] = { value: strength };
      shader.uniforms['uRimPower'] = { value: power };
      shader.fragmentShader =
        `uniform vec3 uRimColor;\nuniform float uRimStrength;\nuniform float uRimPower;\n` +
        shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 rimN = normalize(normal);
          vec3 rimV = normalize(vViewPosition);
          float rimF = pow(1.0 - clamp(abs(dot(rimN, rimV)), 0.0, 1.0), uRimPower);
          totalEmissiveRadiance += uRimColor * rimF * uRimStrength;`,
        );
    },
    `kaykit_rim_${hex}_${strength}`,
  );
}

/** 設定 KayKit 模型陰影、像素清晰貼圖過濾與邊緣光 */
export function styleKayKitModel(root: Object3D, rimHex: string, rimStrength: number): void {
  const patched = new Set<MeshStandardMaterial>();
  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof MeshStandardMaterial) || patched.has(m)) continue;
      patched.add(m);
      if (m.map) {
        m.map.magFilter = NearestFilter;
        m.map.needsUpdate = true;
      }
      m.roughness = Math.max(0.62, m.roughness);
      attachFresnelRim(m, rimHex, rimStrength, 4.0);
    }
  });
}

export interface CapeStyle {
  baseHex: string;
  darkHex: string;
  trimHex: string;
  trimLightHex: string;
  rimHex: string;
}

/**
 * 掛載於上背骨（chest）的動態飄動披風布條（單一 Mesh，1 draw call）。
 * 採用程序化布褶＋金／銀滾邊貼圖，上窄下寬略帶微揚，避免死蓋腰帶小袋與靴子。
 */
export class FlowingCape {
  readonly mesh: Mesh;
  private readonly geo: PlaneGeometry;
  private readonly basePos: Float32Array;
  private pitch = 0.44;
  private pitchVel = 0;
  private sway = 0;
  private swayVel = 0;
  private phase = 0;

  constructor(style: CapeStyle) {
    // 加長加寬披風（1.38 m）並增加細分，營造目標圖迎風大擺幅長披風
    this.geo = new PlaneGeometry(0.66, 1.38, 6, 9);
    const pos = this.geo.attributes['position']!;
    for (let i = 0; i < pos.count; i++) {
      const y0 = pos.getY(i) - 0.69;
      const t = Math.min(1, Math.max(0, -y0 / 1.38));
      const rawX = pos.getX(i);
      const x = rawX * (0.54 + t * 0.86);
      const foldZ = Math.cos((rawX / 0.33) * Math.PI * 2.0) * 0.036 * t;
      const z = -0.06 - t * 0.22 + foldZ;
      pos.setXYZ(i, x, y0, z);
    }
    this.geo.computeVertexNormals();
    this.basePos = new Float32Array(pos.array as ArrayLike<number>);

    const { map, normalMap } = createCapeTextures(
      style.baseHex, style.darkHex, style.trimHex, style.trimLightHex,
    );
    const mat = new MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new Vector2(0.75, 0.75),
      roughness: 0.74,
      metalness: 0.12,
      side: DoubleSide,
    });
    attachFresnelRim(mat, style.rimHex, 0.2, 4.6);
    this.mesh = new Mesh(this.geo, mat);
    this.mesh.name = 'flowingCape';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.position.set(0, 0.28, -0.22);
  }

  update(dt: number, speed: number, verticalSpeed: number, dashing: boolean): void {
    if (dt <= 0) return;
    this.phase += dt * (5.2 + speed * 1.25);
    // 靜止亦帶夕陽高空強風向後飄揚，移動／衝刺／施法時大片拉長擺動
    const targetPitch = Math.min(1.42, 0.46 + speed * 0.1 + (dashing ? 0.42 : 0) + Math.max(0, -verticalSpeed) * 0.05);
    const targetSway = 0.16 + Math.sin(this.phase * 0.9) * (0.11 + speed * 0.02);
    const k = 34;
    const damp = 7.5;
    this.pitchVel += ((targetPitch - this.pitch) * k - this.pitchVel * damp) * dt;
    this.pitch += this.pitchVel * dt;
    this.swayVel += ((targetSway - this.sway) * 24 - this.swayVel * 6.2) * dt;
    this.sway += this.swayVel * dt;

    const pos = this.geo.attributes['position']!;
    const amp = 0.085 + Math.min(0.24, speed * 0.022);
    for (let i = 0; i < pos.count; i++) {
      const bx = this.basePos[i * 3]!;
      const by = this.basePos[i * 3 + 1]!;
      const bz = this.basePos[i * 3 + 2]!;
      const t = Math.min(1, Math.max(0, -by / 1.38));
      const bend = t * t;
      const wave = Math.sin(this.phase - t * 4.2 + bx * 3.5) * amp * bend;
      const sinP = Math.sin(this.pitch * t);
      const cosP = Math.cos(this.pitch * t);
      const ny = by * cosP;
      const nz = bz + by * sinP + wave;
      const nx = bx + this.sway * bend;
      pos.setXYZ(i, nx, ny, nz);
    }
    pos.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}

/** 雙手施法發光球（主角：左手火光、右手紫電光） */
export class HandGlowRig {
  readonly left = new Group();
  readonly right = new Group();
  private readonly leftMat: MeshBasicMaterial;
  private readonly rightMat: MeshBasicMaterial;
  private intensity = 0;
  private phase = 0;

  constructor(leftHex: string, rightHex: string) {
    const geo = new SphereGeometry(0.14, 10, 8);
    this.leftMat = new MeshBasicMaterial({
      color: leftHex, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false,
    });
    this.rightMat = new MeshBasicMaterial({
      color: rightHex, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false,
    });
    this.left.add(new Mesh(geo, this.leftMat));
    this.right.add(new Mesh(geo, this.rightMat));
    this.left.visible = false;
    this.right.visible = false;
  }

  setColors(leftHex: string, rightHex: string): void {
    this.leftMat.color.set(leftHex);
    this.rightMat.color.set(rightHex);
  }

  update(dt: number, targetIntensity: number, boostL = 0, boostR = 0): void {
    this.phase += dt * 11;
    this.intensity += (targetIntensity - this.intensity) * Math.min(1, dt * 12);
    const effL = this.intensity + boostL;
    const effR = this.intensity + boostR;
    this.left.visible = effL > 0.02;
    this.right.visible = effR > 0.02;
    if (!this.left.visible && !this.right.visible) return;
    const pulseL = 0.85 + Math.sin(this.phase) * 0.2;
    const pulseR = 0.85 + Math.cos(this.phase * 1.3) * 0.2;
    this.left.scale.setScalar((0.6 + effL * 0.95) * pulseL);
    this.right.scale.setScalar((0.6 + effR * 0.95) * pulseR);
    this.leftMat.opacity = Math.min(1.0, effL * 0.88);
    this.rightMat.opacity = Math.min(1.0, effR * 0.88);
  }
}
