import {
  AdditiveBlending, BackSide, BufferGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry,
  Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry,
  PlaneGeometry, Points, ShaderMaterial, Shape, TorusGeometry,
} from 'three';

/**
 * 大招巨劍（Gary 2026-12-10：「唔係元素化嘅火劍，而係一把好似真實質感嘅劍」；
 * 12-11：「大技把劍唔夠好睇」→「仲未夠靚」）。
 *
 * 第三版：唔再係一條直棒＋圓柱護手，改成有設計感嘅聖騎士巨劍（全部程式生成，冇外部素材）：
 * - 劍刃：輪廓擠出（ExtrudeGeometry＋大斜角 → 真正開刃斜面），劍身中段微闊（葉形）、
 *   近護手收窄成劍根（ricasso）同一對缺口；自訂 shader：刻面鋼、刃口發光線、流光、邊光、劍尖燒紅；
 * - 血槽：兩面各一條深色凹槽，嵌發光符文（逐格呼吸閃），似刻入去；
 * - 護手：金色雙翼向劍尖掃落、帶羽毛缺口；中央圓形徽章＋前後發光寶石；
 * - 手柄纏金環、劍首金爪托寶石；
 * - 魔法感：劍身外兩個金色符文環慢慢轉、刃口火星向上飄、輪廓光暈。
 * 本地原點＝劍尖，劍身沿 +Y 向上（同 fire-god-sword 特效 swordGroup 原點一致，直接跟佢位置）。
 */
export class UltRealSword {
  readonly group = new Group();
  /** 劍刃 shader uniforms（除錯可改刃口／符文顏色比較外觀） */
  readonly bladeUniforms: {
    uTime: { value: number };
    uHeat: { value: number };
    uEdgeColor: { value: Color };
    uRuneColor: { value: Color };
    uSteelDark: { value: Color };
    uSteelLight: { value: Color };
  };
  private readonly rings: Mesh[] = [];
  private readonly t0 = performance.now();

  /** @param length 全劍長度（m，劍尖到劍首） */
  constructor(length: number) {
    this.group.name = 'ult-real-sword';
    const bladeLen = length * 0.74;
    const W = length * 0.075; // 劍刃最大半闊
    const T = length * 0.008; // 劍刃中心半厚（斜角另加）

    this.bladeUniforms = {
      uTime: { value: 0 },
      uHeat: { value: 0 },
      uEdgeColor: { value: new Color('#fff0c0') },
      uRuneColor: { value: new Color('#ff9a2a') },
      uSteelDark: { value: new Color('#141a24') },
      uSteelLight: { value: new Color('#c4cedd') },
    };

    // ── 劍刃 ──
    const bladeGeo = buildBladeGeometry(bladeLen, W, T);
    const bladeMat = new ShaderMaterial({
      uniforms: this.bladeUniforms, vertexShader: BLADE_VERT, fragmentShader: BLADE_FRAG,
      transparent: true, depthWrite: true, fog: false,
    });
    const blade = new Mesh(bladeGeo, bladeMat);
    blade.castShadow = true;
    this.group.add(blade);

    // ── 血槽符文（兩面） ──
    const fullerLen = bladeLen * 0.6;
    const fullerGeo = new PlaneGeometry(W * 0.34, fullerLen, 1, 1);
    const fullerMat = new ShaderMaterial({
      uniforms: { uTime: this.bladeUniforms.uTime, uRuneColor: this.bladeUniforms.uRuneColor },
      vertexShader: FULLER_VERT, fragmentShader: FULLER_FRAG,
      transparent: true, depthWrite: false, side: DoubleSide, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const faceZ = T + T * 1.2; // 擠出面（中心厚＋斜角厚）
    for (const side of [-1, 1]) {
      const f = new Mesh(fullerGeo, fullerMat);
      f.position.set(0, bladeLen * 0.27 + fullerLen * 0.5, side * (faceZ + length * 0.0006));
      if (side < 0) f.rotation.y = Math.PI;
      this.group.add(f);
    }

    // ── 劍外輪廓光暈 ──
    const auraMat = new ShaderMaterial({
      uniforms: { uColor: { value: new Color('#ffcf70') }, uTime: this.bladeUniforms.uTime, uHeat: this.bladeUniforms.uHeat },
      vertexShader: AURA_VERT, fragmentShader: AURA_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: BackSide, fog: false,
    });
    const aura = new Mesh(bladeGeo, auraMat);
    aura.scale.set(1.16, 1.0, 2.2);
    aura.renderOrder = 51;
    this.group.add(aura);

    // ── 金屬件材質 ──
    // 金：同劍身同一套假環境反射，染金色（唔再係啞光橙色膠）
    const gold = new ShaderMaterial({
      vertexShader: METAL_VERT, fragmentShader: GOLD_FRAG,
      transparent: true, depthWrite: true, fog: false,
    });
    const gemMat = new MeshBasicMaterial({ color: new Color('#ffd27a').multiplyScalar(2.6), fog: false });

    // ── 護手：雙翼 ──
    const guardY = bladeLen + T * 2;
    const wingGeo = buildWingGeometry(W * 3.6, W * 0.42, T * 2.2);
    for (const side of [-1, 1]) {
      const wing = new Mesh(wingGeo, gold);
      wing.position.set(0, guardY, 0);
      wing.scale.x = side;
      wing.castShadow = true;
      this.group.add(wing);
    }
    // 中央徽章（圓盤，面向 ±Z）
    const medal = new Mesh(new CylinderGeometry(W * 0.62, W * 0.62, T * 5.2, 12), gold);
    medal.rotation.x = Math.PI / 2;
    medal.position.set(0, guardY, 0);
    this.group.add(medal);
    const medalRim = new Mesh(new TorusGeometry(W * 0.62, T * 0.9, 6, 20), gold);
    medalRim.position.set(0, guardY, 0);
    this.group.add(medalRim);
    for (const side of [-1, 1]) {
      const gem = new Mesh(new OctahedronGeometry(W * 0.3, 0), gemMat);
      gem.position.set(0, guardY, side * T * 2.9);
      gem.scale.set(0.8, 1.15, 0.45);
      this.group.add(gem);
    }

    // ── 手柄（深色皮革＋金環） ──
    const gripLen = length * 0.15;
    const gripY0 = guardY + W * 0.62;
    const leather = new MeshStandardMaterial({
      color: '#3b2216', metalness: 0, roughness: 0.75, emissive: new Color('#1a0c05'), flatShading: true, fog: false,
    });
    const grip = new Mesh(new CylinderGeometry(T * 2.4, T * 2.7, gripLen, 10), leather);
    grip.position.y = gripY0 + gripLen * 0.5;
    this.group.add(grip);
    for (let i = 0; i <= 5; i++) {
      const ring = new Mesh(new TorusGeometry(T * 2.65, T * 0.38, 6, 14), gold);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = gripY0 + gripLen * (i / 5);
      this.group.add(ring);
    }
    // ── 劍首：金爪托寶石 ──
    const pomY = gripY0 + gripLen + W * 0.42;
    const pomBase = new Mesh(new CylinderGeometry(W * 0.2, T * 3.2, W * 0.32, 8), gold);
    pomBase.position.y = gripY0 + gripLen + W * 0.12;
    this.group.add(pomBase);
    const pomGem = new Mesh(new OctahedronGeometry(W * 0.3, 0), gemMat);
    pomGem.position.y = pomY;
    pomGem.scale.set(1, 1.4, 1);
    this.group.add(pomGem);
    for (let i = 0; i < 4; i++) {
      const claw = new Mesh(new OctahedronGeometry(W * 0.12, 0), gold);
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      claw.position.set(Math.cos(a) * W * 0.24, pomY - W * 0.06, Math.sin(a) * W * 0.24);
      claw.scale.set(0.6, 2.2, 0.6);
      claw.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
      this.group.add(claw);
    }

    // ── 劍身外金色符文環（兩個，慢慢轉） ──
    const ringMat = new ShaderMaterial({
      uniforms: { uTime: this.bladeUniforms.uTime, uColor: { value: new Color('#ffc861') } },
      vertexShader: RING_VERT, fragmentShader: RING_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false,
    });
    const ringSpecs: ReadonlyArray<readonly [number, number, number]> = [[0.8, W * 2.3, 0.35], [0.58, W * 1.7, -0.25]];
    for (const [v, r, tilt] of ringSpecs) {
      const ring = new Mesh(new TorusGeometry(r, W * 0.05, 4, 64), ringMat);
      ring.position.y = bladeLen * v;
      ring.rotation.set(Math.PI / 2 + tilt, 0, 0);
      ring.renderOrder = 52;
      ring.userData['spin'] = tilt > 0 ? 0.6 : -0.9;
      this.rings.push(ring);
      this.group.add(ring);
    }

    // ── 刃口火星（GPU 動畫，唔使逐格改 CPU） ──
    const sparkN = 90;
    const seeds = new Float32Array(sparkN * 3);
    for (let i = 0; i < sparkN; i++) {
      seeds[i * 3] = Math.random();
      seeds[i * 3 + 1] = Math.random();
      seeds[i * 3 + 2] = Math.random() < 0.5 ? -1 : 1;
    }
    const sparkGeo = new BufferGeometry();
    sparkGeo.setAttribute('position', new Float32BufferAttribute(new Float32Array(sparkN * 3), 3));
    sparkGeo.setAttribute('aSeed', new Float32BufferAttribute(seeds, 3));
    const sparkMat = new ShaderMaterial({
      uniforms: {
        uTime: this.bladeUniforms.uTime, uLen: { value: bladeLen }, uW: { value: W },
        uSize: { value: length * 0.03 }, uColor: { value: new Color('#ffd98a') },
      },
      vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false,
    });
    const sparks = new Points(sparkGeo, sparkMat);
    sparks.frustumCulled = false;
    sparks.renderOrder = 53;
    this.group.add(sparks);

    // 實測：特效嘅天空漩渦雲層同魔法陣係半透明、喺劍身中段高度 → 不透明劍先畫，之後被雲層蓋過。
    // 半透明隊列（opacity 1、照寫深度）＋ renderOrder 50：喺雲層之後先畫，劍身完整壓喺雲前面
    this.group.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const m = o.material;
      if (m instanceof MeshStandardMaterial || m instanceof MeshBasicMaterial) {
        m.transparent = true;
        m.depthWrite = true;
      }
      if (o.renderOrder === 0) o.renderOrder = 50;
    });
    this.group.visible = false;
  }

  /**
   * 每格跟特效劍位置。
   * @param visible 劍係咪應該見到（特效 swordVisible）
   * @param heat 0..1 劍尖燒紅程度（墜落後段同落地後）
   */
  setState(visible: boolean, heat: number): void {
    this.group.visible = visible;
    this.bladeUniforms.uHeat.value = Math.max(0, Math.min(1, heat));
    const t = (performance.now() - this.t0) / 1000;
    this.bladeUniforms.uTime.value = t;
    for (const r of this.rings) r.rotation.z = t * (r.userData['spin'] as number);
  }

  dispose(): void {
    const geos = new Set<BufferGeometry>();
    const mats = new Set<{ dispose(): void }>();
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof Points) {
        geos.add(o.geometry);
        const m = o.material;
        if (Array.isArray(m)) m.forEach((x) => mats.add(x));
        else mats.add(m);
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }
}

/** 劍刃半闊輪廓：v 0 劍尖 → 1 劍根（相對最大半闊 W） */
function bladeProfile(v: number): number {
  if (v < 0.2) return 0.9 * Math.pow(v / 0.2, 0.62); // 劍尖：微凸弧
  if (v < 0.86) return 0.9 + 0.1 * Math.sin(((v - 0.2) / 0.66) * Math.PI * 0.85); // 葉形微闊
  if (v < 0.885) return 0.62; // 缺口
  return 0.74; // 劍根
}

/**
 * 劍刃幾何：輪廓 Shape（XY）擠出，大斜角做開刃斜面；原點劍尖、+Y 向劍根。
 * 額外屬性：aEdge（0 中線 → 1 刃口）、aAlong（0 劍尖 → 1 劍根）、color.r 斜面明暗（中央平面 0.5、斜面 1.0）。
 */
function buildBladeGeometry(len: number, W: number, T: number): BufferGeometry {
  const bevel = W * 0.42;
  const shape = new Shape();
  const steps = 40;
  // 輪廓收細 bevel：擠出斜角會向外補返到真正闊度
  const inner = (v: number): number => Math.max(W * 0.02, bladeProfile(v) * W - bevel);
  shape.moveTo(0, bevel * 0.6);
  for (let i = 1; i <= steps; i++) {
    const v = i / steps;
    shape.lineTo(inner(v), v * len);
  }
  for (let i = steps; i >= 1; i--) {
    const v = i / steps;
    shape.lineTo(-inner(v), v * len);
  }
  shape.lineTo(0, bevel * 0.6);
  const geo = new ExtrudeGeometry(shape, {
    depth: T * 2, bevelEnabled: true, bevelThickness: T * 1.2, bevelSize: bevel, bevelSegments: 1, steps: 1,
  });
  geo.translate(0, 0, -T);
  const flat = geo.toNonIndexed();
  geo.dispose();
  const pos = flat.getAttribute('position');
  const n = pos.count;
  const edge = new Float32Array(n);
  const along = new Float32Array(n);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const v = Math.max(0, Math.min(1, y / len));
    const w = Math.max(1e-4, bladeProfile(v) * W);
    edge[i] = Math.min(1, Math.abs(x) / w);
    along[i] = v;
    // 中央平面（|z| 最大）0.5；斜面 1.0
    const tone = Math.abs(z) > T * 1.9 ? 0.5 : 1.0;
    col[i * 3] = tone; col[i * 3 + 1] = tone; col[i * 3 + 2] = tone;
  }
  flat.setAttribute('aEdge', new Float32BufferAttribute(edge, 1));
  flat.setAttribute('aAlong', new Float32BufferAttribute(along, 1));
  flat.setAttribute('color', new Float32BufferAttribute(col, 3));
  flat.computeVertexNormals();
  return flat;
}

/** 護手右翼（左翼用 scale.x = -1 鏡像）：向外伸、翼尖向劍尖（-Y）掃落，下緣兩個羽毛缺口 */
function buildWingGeometry(span: number, h: number, thick: number): BufferGeometry {
  const s = new Shape();
  // 上緣：由中央微微拱起，翼尖大幅向劍尖（-Y）掃落成鈎；下緣三個羽毛缺口
  s.moveTo(0, h);
  s.lineTo(span * 0.7, h * 0.75);
  s.quadraticCurveTo(span * 0.98, h * 0.55, span, -h * 5.5); // 翼尖：只係尾段急鈎落
  s.quadraticCurveTo(span * 0.86, -h * 1.2, span * 0.62, -h * 1.0);
  s.lineTo(span * 0.5, -h * 1.9); // 羽毛缺口 1
  s.lineTo(span * 0.4, -h * 0.85);
  s.lineTo(span * 0.3, -h * 1.5); // 羽毛缺口 2
  s.lineTo(span * 0.2, -h * 0.7);
  s.quadraticCurveTo(span * 0.1, -h * 0.8, 0, -h * 0.7);
  s.lineTo(0, h);
  const geo = new ExtrudeGeometry(s, {
    depth: thick * 2, bevelEnabled: true, bevelThickness: thick * 0.6, bevelSize: h * 0.12, bevelSegments: 1, steps: 1,
  });
  geo.translate(0, 0, -thick);
  return geo;
}

const BLADE_VERT = /* glsl */ `
attribute vec3 color;
attribute float aEdge;
attribute float aAlong;
varying vec3 vWorldPos;
varying float vTone;
varying float vEdge;
varying float vAlong;
void main() {
  vTone = color.r;
  vEdge = aEdge;
  vAlong = aAlong;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** 假環境反射：反射向量 y → 暗地／亮地平線（夕陽暖光）／天空，加一條亮地平線高光 */
const ENV_GLSL = /* glsl */ `
vec3 envRefl(vec3 r) {
  float y = r.y;
  vec3 ground = vec3(0.03, 0.028, 0.045);
  vec3 horizon = vec3(0.72, 0.56, 0.44);
  vec3 sky = vec3(0.14, 0.17, 0.3);
  vec3 c = y < 0.0 ? mix(horizon * 0.4, ground, smoothstep(0.0, -0.18, y)) : mix(horizon, sky, smoothstep(0.0, 0.22, y));
  // 一條窄而亮嘅地平線反光：刻面轉角度時會沿刃口掃過
  c += vec3(1.0, 0.95, 0.85) * smoothstep(0.022, 0.0, abs(y - 0.015)) * 1.6;
  return c;
}
`;

const METAL_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GOLD_FRAG = /* glsl */ `
varying vec3 vWorldPos;
${ENV_GLSL}
void main() {
  vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  vec3 v = normalize(cameraPosition - vWorldPos);
  if (dot(n, v) < 0.0) n = -n;
  vec3 L = normalize(vec3(0.35, 0.8, 0.45));
  float spec = pow(max(dot(n, normalize(L + v)), 0.0), 40.0);
  vec3 env = envRefl(reflect(-v, n));
  vec3 col = env * vec3(1.0, 0.7, 0.3) * 1.15 + vec3(0.16, 0.09, 0.02);
  col += vec3(1.0, 0.88, 0.6) * spec * 1.8;
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  col += vec3(1.0, 0.75, 0.35) * fres * 0.4;
  gl_FragColor = vec4(col, 1.0);
}
`;

const BLADE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uHeat;
uniform vec3 uEdgeColor;
uniform vec3 uSteelDark;
uniform vec3 uSteelLight;
varying vec3 vWorldPos;
varying float vTone;
varying float vEdge;
varying float vAlong;
${ENV_GLSL}
void main() {
  // 平面法線（刻面鋼）
  vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  vec3 v = normalize(cameraPosition - vWorldPos);
  if (dot(n, v) < 0.0) n = -n;
  vec3 L = normalize(vec3(0.35, 0.8, 0.45));
  float lam = clamp(dot(n, L) * 0.5 + 0.5, 0.0, 1.0);
  vec3 hv = normalize(L + v);
  float spec = pow(max(dot(n, hv), 0.0), 64.0);
  // 金屬感關鍵：假環境反射（暗地、亮地平線、天空）→ 每個刻面反射到唔同亮度
  vec3 env = envRefl(reflect(-v, n));
  // 實測 12-11：中間調 170 灰喺暗天前面似白色 → 壓暗到約 90–110，留刃口同高光做亮位
  vec3 steel = env * vec3(0.5, 0.54, 0.62) * mix(0.55, 1.0, vTone);
  steel = mix(steel, mix(uSteelDark, uSteelLight, lam) * 0.6, 0.18);
  steel += vec3(1.0, 0.96, 0.88) * spec * 2.4;
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 col = steel + uEdgeColor * fres * 0.3;
  // 刃口發光線
  float edge = smoothstep(0.9, 1.0, vEdge);
  col += uEdgeColor * edge * 2.8;
  // 流光：亮帶由劍根掃向劍尖
  float sweep = fract(uTime / 1.6);
  float band = smoothstep(0.06, 0.0, abs(vAlong - (1.05 - sweep * 1.25)));
  col += uEdgeColor * band * (0.45 + edge * 1.6) * 1.3;
  // 燒紅：由劍尖向上，橙 → 金白
  float reach = uHeat * 0.55;
  float hot = smoothstep(reach, 0.0, vAlong) * step(0.001, uHeat);
  vec3 heatCol = mix(vec3(1.0, 0.32, 0.05), vec3(1.0, 0.86, 0.55), smoothstep(reach, 0.0, vAlong));
  col = mix(col, heatCol * 2.2, hot * 0.85);
  gl_FragColor = vec4(col, 1.0);
}
`;

const FULLER_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FULLER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uRuneColor;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// 符文：每格 3×4 小方格，隨機亮橫／直筆劃
float rune(vec2 uv, float cell) {
  vec2 g = floor(uv * vec2(3.0, 4.0));
  vec2 f = fract(uv * vec2(3.0, 4.0));
  float h = hash(g + cell * 7.13);
  float horiz = step(0.55, h) * smoothstep(0.34, 0.16, abs(f.y - 0.5));
  float vert = step(h, 0.38) * smoothstep(0.34, 0.16, abs(f.x - 0.5));
  float inside = step(0.1, uv.x) * step(uv.x, 0.9) * step(0.08, uv.y) * step(uv.y, 0.92);
  return max(horiz, vert) * inside;
}
void main() {
  // 凹槽：兩端圓頭、邊緣暗角
  float dx = abs(vUv.x - 0.5) * 2.0;
  float endTaper = smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
  float body = step(dx, 1.0) * endTaper;
  vec3 groove = mix(vec3(0.05, 0.035, 0.03), vec3(0.16, 0.12, 0.1), 1.0 - dx);
  float cells = 13.0;
  float cy = vUv.y * cells;
  float cell = floor(cy);
  float r = rune(vec2(vUv.x, fract(cy)), cell);
  float breath = 0.5 + 0.5 * sin(uTime * 3.0 - cell * 0.8);
  vec3 col = groove + uRuneColor * r * (1.4 + 2.2 * breath);
  // 凹槽內淡淡底光
  col += uRuneColor * 0.12 * (1.0 - dx);
  gl_FragColor = vec4(col, body);
}
`;

const AURA_VERT = /* glsl */ `
attribute float aAlong;
varying vec3 vN;
varying vec3 vV;
varying float vAlong;
void main() {
  vAlong = aAlong;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const AURA_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uHeat;
varying vec3 vN;
varying vec3 vV;
varying float vAlong;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float glow = pow(f, 2.4);
  float pulse = 0.8 + 0.2 * sin(uTime * 4.0 + vAlong * 12.0);
  float ends = smoothstep(0.0, 0.12, vAlong) * smoothstep(1.0, 0.9, vAlong);
  vec3 c = mix(uColor, vec3(1.0, 0.45, 0.12), uHeat * 0.6);
  gl_FragColor = vec4(c * glow * pulse * ends * 0.5, 1.0);
}
`;

const RING_VERT = /* glsl */ `
varying vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RING_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
varying vec3 vLocal;
void main() {
  // 環上一段段符文刻度：按角度切 28 格，隔格亮、逐格閃
  float a = atan(vLocal.y, vLocal.x) / 6.2831853 + 0.5;
  float seg = floor(a * 28.0);
  float f = fract(a * 28.0);
  float tick = step(0.18, f) * step(f, 0.82) * step(0.35, fract(sin(seg * 12.9898) * 43758.5453));
  float flick = 0.6 + 0.4 * sin(uTime * 5.0 + seg);
  float base = 0.35;
  gl_FragColor = vec4(uColor * (base + tick * flick * 1.6), 1.0);
}
`;

const SPARK_VERT = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform float uLen;
uniform float uW;
uniform float uSize;
varying float vFade;
void main() {
  // 每粒火星沿刃口由劍尖向劍根飄（之後重生），貼住刃口外少少
  float life = fract(aSeed.x + uTime * (0.22 + aSeed.y * 0.18));
  float v = 0.08 + life * 0.85;
  float w = v < 0.2 ? 0.9 * pow(v / 0.2, 0.62) : 0.9 + 0.1 * sin(((v - 0.2) / 0.66) * 3.14159 * 0.85);
  float drift = 1.05 + aSeed.y * 0.5 + life * 0.6;
  vec3 p = vec3(aSeed.z * w * uW * drift, v * uLen, (aSeed.y - 0.5) * uW * 0.4);
  vFade = sin(life * 3.14159);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (0.5 + aSeed.y) * 300.0 / max(1.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}
`;

const SPARK_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vFade;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(uColor * a * a * vFade * 1.6, 1.0);
}
`;
