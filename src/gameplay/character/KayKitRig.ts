import {
  AdditiveBlending, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  NearestFilter, type Object3D, PlaneGeometry, SphereGeometry,
} from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';

/** 為角色材質加上視角 Fresnel 邊緣光，在夕陽背光下仍能看清輪廓 */
export function attachFresnelRim(mat: MeshStandardMaterial, hex: string, strength: number, power = 2.4): void {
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
      m.roughness = Math.max(0.55, m.roughness);
      attachFresnelRim(m, rimHex, rimStrength, 2.3);
    }
  });
}

/**
 * 掛載於上背骨（chest）的動態飄動披風布條（單一 Mesh，1 draw call）。
 * 以簡化二階彈簧模擬後擺角度，並對尾端頂點疊加風浪起伏。
 */
export class FlowingCape {
  readonly mesh: Mesh;
  private readonly geo: PlaneGeometry;
  private readonly basePos: Float32Array;
  private pitch = 0.16;
  private pitchVel = 0;
  private sway = 0;
  private swayVel = 0;
  private phase = 0;

  constructor(colorHex: string, rimHex: string) {
    this.geo = new PlaneGeometry(0.68, 1.18, 2, 5);
    // 將上緣移至原點，讓披風從肩背向下自然垂落，下擺略微加寬
    const pos = this.geo.attributes['position']!;
    for (let i = 0; i < pos.count; i++) {
      const y0 = pos.getY(i) - 0.59;
      const t = Math.min(1, Math.max(0, -y0 / 1.18));
      const x = pos.getX(i) * (0.72 + t * 0.65);
      const z = -0.06 - t * 0.14;
      pos.setXYZ(i, x, y0, z);
    }
    this.geo.computeVertexNormals();
    this.basePos = new Float32Array(pos.array as ArrayLike<number>);

    const mat = new MeshStandardMaterial({
      color: colorHex,
      roughness: 0.72,
      metalness: 0.06,
      side: DoubleSide,
    });
    attachFresnelRim(mat, rimHex, 0.9, 2.2);
    this.mesh = new Mesh(this.geo, mat);
    this.mesh.name = 'flowingCape';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // 掛在 chest 骨後側（KayKit 角色朝 +Z，背部在 -Z）
    this.mesh.position.set(0, 0.24, -0.22);
  }

  update(dt: number, speed: number, verticalSpeed: number, dashing: boolean): void {
    if (dt <= 0) return;
    this.phase += dt * (4.2 + speed * 1.15);
    // 速度越快、衝刺或下墜時披風向後抬起越多
    const targetPitch = Math.min(1.15, 0.14 + speed * 0.085 + (dashing ? 0.35 : 0) + Math.max(0, -verticalSpeed) * 0.04);
    const targetSway = Math.sin(this.phase * 0.8) * (0.04 + speed * 0.012);
    // 二階彈簧阻尼積分
    const k = 38;
    const damp = 8.5;
    this.pitchVel += ((targetPitch - this.pitch) * k - this.pitchVel * damp) * dt;
    this.pitch += this.pitchVel * dt;
    this.swayVel += ((targetSway - this.sway) * 28 - this.swayVel * 7.0) * dt;
    this.sway += this.swayVel * dt;

    const pos = this.geo.attributes['position']!;
    const amp = 0.045 + Math.min(0.16, speed * 0.016);
    for (let i = 0; i < pos.count; i++) {
      const bx = this.basePos[i * 3]!;
      const by = this.basePos[i * 3 + 1]!;
      const bz = this.basePos[i * 3 + 2]!;
      const t = Math.min(1, Math.max(0, -by / 1.18));
      const bend = t * t;
      const wave = Math.sin(this.phase - t * 3.6 + bx * 2.5) * amp * bend;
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
