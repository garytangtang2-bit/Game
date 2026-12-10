import {
  BufferAttribute, BufferGeometry, Color, Euler, Matrix4, Mesh, type Object3D,
  Quaternion, ShaderMaterial, type SkinnedMesh, SphereGeometry, Vector3,
} from 'three';

const EYE_VERT = /* glsl */ `
varying vec3 vNormalV;
varying vec3 vViewDir;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

const EYE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
varying vec3 vNormalV;
varying vec3 vViewDir;
void main() {
  // 中心亮、邊緣柔和衰減，讓細小發光眼喺深影兜帽內被 bloom 輕輕點亮而唔似車頭燈
  float ndv = clamp(abs(dot(normalize(vNormalV), normalize(vViewDir))), 0.0, 1.0);
  float core = pow(ndv, 0.72);
  vec3 col = mix(uColor * 0.78, uColor * 1.18 + vec3(0.18), core) * uIntensity;
  gl_FragColor = vec4(col, 1.0);
}
`;

interface FaceMetrics {
  readonly eyeX: number;
  readonly eyeY: number;
  readonly eyeZ: number;
  readonly halfW: number;
  readonly halfH: number;
  readonly halfD: number;
}

/** 掃描頭部網格膚色頂點於頭骨本地空間的實際位置，精準貼合兜帽陰影面表面 */
function measureFaceMetrics(model: Object3D, headAcc: Object3D): FaceMetrics {
  let headMesh: SkinnedMesh | null = null;
  model.traverse((o) => {
    const sm = o as SkinnedMesh;
    if (!headMesh && sm.isSkinnedMesh && /head/i.test(sm.name)) headMesh = sm;
  });
  if (!headMesh) {
    return { eyeX: 0.115, eyeY: 0.43, eyeZ: 0.34, halfW: 0.044, halfH: 0.020, halfD: 0.015 };
  }
  const hm: SkinnedMesh = headMesh;
  model.updateMatrixWorld(true);
  const pos = hm.geometry.getAttribute('position');
  const uv = hm.geometry.getAttribute('uv');
  const pts: Vector3[] = [];
  const tmp = new Vector3();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < pos.count; i++) {
    if (uv) {
      const cx = Math.floor(uv.getX(i) * 8.0);
      const cy = Math.floor(uv.getY(i) * 4.0);
      if (!(cy < 0.5 && cx < 2.5)) continue;
    }
    hm.getVertexPosition(i, tmp);
    hm.localToWorld(tmp);
    headAcc.worldToLocal(tmp);
    pts.push(tmp.clone());
    if (tmp.x < minX) minX = tmp.x;
    if (tmp.x > maxX) maxX = tmp.x;
    if (tmp.y < minY) minY = tmp.y;
    if (tmp.y > maxY) maxY = tmp.y;
    if (tmp.z > maxZ) maxZ = tmp.z;
  }
  if (pts.length < 4 || maxX - minX < 0.05) {
    return { eyeX: 0.115, eyeY: 0.43, eyeZ: 0.34, halfW: 0.044, halfH: 0.020, halfD: 0.015 };
  }
  const faceW = maxX - minX;
  const faceH = Math.max(0.1, maxY - minY);
  const eyeX = faceW * 0.185;
  const eyeY = minY + faceH * 0.56;
  // 搵距離目標眼位最近嘅面頂點 Z，再往前推少少保證永不穿入面內
  let nearZ = maxZ;
  let bestD2 = Infinity;
  for (const p of pts) {
    const dx = Math.abs(p.x) - eyeX;
    const dy = p.y - eyeY;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      nearZ = p.z;
    }
  }
  return {
    eyeX,
    eyeY,
    eyeZ: nearZ + faceW * 0.026,
    halfW: faceW * 0.084,
    halfH: faceW * 0.038,
    halfD: faceW * 0.028,
  };
}

/** 合併左右兩粒細小發光橢圓眼為單一網格（1 draw call），掛載於頭骨並隨元素即時換色（零重編） */
export class HeroEyes {
  readonly mesh: Mesh;
  private readonly geo: BufferGeometry;
  private readonly mat: ShaderMaterial;
  private readonly uColor = { value: new Color('#ff8224') };
  private readonly tmpA = new Color();
  private readonly tmpB = new Color();

  constructor(model: Object3D, headAcc: Object3D, initialLeftHex = '#ff6a1a', initialRightHex = '#ffaa33') {
    const m = measureFaceMetrics(model, headAcc);
    const unit = new SphereGeometry(1, 10, 8);
    const nonIdx = unit.index ? unit.toNonIndexed() : unit;
    unit.dispose();
    const srcPos = nonIdx.getAttribute('position');
    const count = srcPos.count;
    const outPos = new Float32Array(count * 2 * 3);
    const outNrm = new Float32Array(count * 2 * 3);
    const mat4 = new Matrix4();
    const quat = new Quaternion();
    const scl = new Vector3(m.halfW, m.halfH, m.halfD);

    let offset = 0;
    for (const side of [-1, 1] as const) {
      const g = nonIdx.clone();
      // 微微向內斜 8°，帶神秘銳利法師眼神
      quat.setFromEuler(new Euler(0, side * 0.14, -side * 0.14));
      mat4.compose(new Vector3(side * m.eyeX, m.eyeY, m.eyeZ), quat, scl);
      g.applyMatrix4(mat4);
      outPos.set(g.getAttribute('position').array as ArrayLike<number>, offset);
      outNrm.set(g.getAttribute('normal').array as ArrayLike<number>, offset);
      offset += count * 3;
      g.dispose();
    }
    nonIdx.dispose();

    this.geo = new BufferGeometry();
    this.geo.setAttribute('position', new BufferAttribute(outPos, 3));
    this.geo.setAttribute('normal', new BufferAttribute(outNrm, 3));
    this.geo.computeBoundingSphere();

    this.mat = new ShaderMaterial({
      vertexShader: EYE_VERT,
      fragmentShader: EYE_FRAG,
      uniforms: { uColor: this.uColor, uIntensity: { value: 1.72 } },
      toneMapped: false,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.name = 'charHeroEyes';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.setElementColors(initialLeftHex, initialRightHex);
    headAcc.add(this.mesh);
  }

  /** 跟隨目前元素平滑更新自發光眼色（只改 uniform 數值，絕不換材質或觸發著色器編譯） */
  setElementColors(leftHex: string, rightHex: string): void {
    this.tmpA.set(leftHex);
    this.tmpB.set(rightHex);
    this.uColor.value.copy(this.tmpA).lerp(this.tmpB, 0.32);
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
