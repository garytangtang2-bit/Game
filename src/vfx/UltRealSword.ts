import {
  AdditiveBlending, BackSide, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry, Plane, Points, ShaderMaterial, TorusGeometry, Vector3,
} from 'three';

/**
 * 大招巨劍（Gary 2026-12-10：「唔係元素化嘅火劍，而係一把好似真實質感嘅劍」；
 * 12-11：「大技把劍唔夠好睇」）。
 *
 * 12-11 實測舊版問題：純 PBR 金屬靠環境反射，大招時天空係暗紫紅漩渦 → 劍身反射唔到光，
 * 變成一塊扁平灰藍「紙板」，金護手變黑剪影；燒紅時成條劍變平塗粉紅柱。
 *
 * 新版（全部程式生成，冇外部素材）：
 * - 劍刃自訂 shader（唔靠環境貼圖）：
 *   ① 刻面鋼：用螢幕導數求平面法線，固定主光＋天光 → 斜面明暗分明，似打磨過嘅鋼；
 *   ② 兩邊開刃發光線（刃口色，經 bloom 泛光）→ 喺任何天色前面輪廓都清楚；
 *   ③ 中脊血槽刻符文：沿劍身一格格程序生成筆劃，逐格呼吸閃；
 *   ④ 流光：一道亮帶由劍根掃向劍尖（每 1.6 s 一次）；
 *   ⑤ 輪廓邊光（fresnel）；
 *   ⑥ 燒紅：由劍尖向上漸變（橙 → 金白），唔再係成條平塗。
 * - 劍外光暈：同一幾何放大 1.18 倍（只放大闊同厚）、背面、加法混合、fresnel 淡出。
 * - 護手、劍首：金屬加暖色自發光（唔再變黑剪影）；護手中央一粒發光寶石。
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
    uClipY: { value: number };
  };
  /** 金屬件／皮革／寶石用嘅裁切平面：保留 y ≤ 法陣高度（Gary 12-11：劍由法陣慢慢出現） */
  private readonly clipPlane = new Plane(new Vector3(0, -1, 0), CLIP_OFF);
  private readonly auraMat: ShaderMaterial;
  private readonly gemMat: MeshBasicMaterial;
  private readonly t0 = performance.now();

  /** @param length 全劍長度（m，劍尖到劍首） */
  constructor(length: number) {
    this.group.name = 'ult-real-sword';
    const bladeLen = length * 0.74;
    const bladeW = length * 0.06; // 半闊（實測 0.042 喺 34 m 外得一條線）
    const bladeT = length * 0.0105; // 半厚（中脊）

    this.bladeUniforms = {
      uTime: { value: 0 },
      uHeat: { value: 0 },
      // 預設「聖光刃」：金白刃口＋金色符文，同大招金色法陣同一套色
      uEdgeColor: { value: new Color('#fff1c4') },
      uRuneColor: { value: new Color('#ff9124') },
      uSteelDark: { value: new Color('#161b25') },
      uSteelLight: { value: new Color('#aeb8c8') },
      // 天上法陣平面世界高度：以上嘅劍身仲未穿出法陣 → shader 丟棄；CLIP_OFF＝唔裁
      uClipY: { value: CLIP_OFF },
    };
    const bladeGeo = buildBladeGeometry(bladeLen, bladeW, bladeT);
    const bladeMat = new ShaderMaterial({
      uniforms: this.bladeUniforms,
      vertexShader: BLADE_VERT,
      fragmentShader: BLADE_FRAG,
      transparent: true,
      depthWrite: true,
      fog: false,
    });
    const blade = new Mesh(bladeGeo, bladeMat);
    blade.castShadow = true;
    this.group.add(blade);

    // 劍外光暈：同一劍刃幾何，闊同厚放大，背面加法混合
    this.auraMat = new ShaderMaterial({
      uniforms: { uColor: { value: new Color('#ffd27a') }, uTime: this.bladeUniforms.uTime, uHeat: this.bladeUniforms.uHeat, uClipY: this.bladeUniforms.uClipY },
      vertexShader: AURA_VERT,
      fragmentShader: AURA_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: BackSide,
      fog: false,
    });
    const aura = new Mesh(bladeGeo, this.auraMat);
    aura.scale.set(1.18, 1.0, 1.9);
    aura.renderOrder = 51;
    this.group.add(aura);

    // 劍尖星芒（12-11 打磨）：劍尖一粒四角星，慢慢轉同閃，交代劍尖鋒利
    const tipGeo = new BufferGeometry();
    tipGeo.setAttribute('position', new Float32BufferAttribute([0, length * 0.01, 0], 3));
    const tipMat = new ShaderMaterial({
      uniforms: { uTime: this.bladeUniforms.uTime, uSize: { value: length * 0.22 }, uColor: { value: new Color('#fff4d6') }, uClipY: this.bladeUniforms.uClipY },
      vertexShader: TIP_VERT, fragmentShader: TIP_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false,
    });
    const tip = new Points(tipGeo, tipMat);
    tip.frustumCulled = false;
    tip.renderOrder = 54;
    this.group.add(tip);

    // 金屬件：暖色自發光底，喺暗天前面都係金色而唔係黑剪影
    const gold = new MeshStandardMaterial({
      color: '#d8a640', metalness: 0.85, roughness: 0.3, envMapIntensity: 1.2,
      emissive: new Color('#8a5410'), emissiveIntensity: 0.55, flatShading: true, fog: false,
    });
    // 護手（12-11 打磨）：中間粗、兩邊收幼嘅八角臂＋中央凸起金座；兩端彎鈎用同一個右邊鈎鏡像
    // （舊版左鈎用另一個旋轉角，實測甩開咗浮喺護手外面）
    const guardLen = bladeW * 5.2;
    const guardY = bladeLen + bladeT * 1.2;
    const halfLen = guardLen * 0.5;
    const hookR = bladeW * 0.55;
    const armGeo = new CylinderGeometry(bladeT * 1.05, bladeT * 1.75, halfLen, 8);
    const hookGeo = new TorusGeometry(hookR, bladeT * 0.95, 6, 12, Math.PI * 0.6);
    for (const side of [-1, 1]) {
      const wing = new Group();
      wing.scale.x = side;
      wing.position.y = guardY;
      // 臂：粗端（radiusBottom）向中央
      const arm = new Mesh(armGeo, gold);
      arm.rotation.z = -Math.PI / 2;
      arm.position.x = halfLen * 0.5;
      arm.castShadow = true;
      wing.add(arm);
      // 鈎：接喺臂尾，向劍刃方向彎
      const hook = new Mesh(hookGeo, gold);
      hook.position.set(halfLen, -hookR, 0);
      hook.rotation.z = -Math.PI * 0.1;
      wing.add(hook);
      // 鈎尾細金球收口
      const knob = new Mesh(new OctahedronGeometry(bladeT * 1.25, 1), gold);
      // 環弧由 -0.1π 開始（下端）到 0.5π（接臂）：金球放喺下端
      knob.position.set(halfLen + Math.cos(-Math.PI * 0.1) * hookR, -hookR + Math.sin(-Math.PI * 0.1) * hookR, 0);
      wing.add(knob);
      this.group.add(wing);
    }
    // 中央金座（包住劍根，托寶石）
    const block = new Mesh(new CylinderGeometry(bladeW * 0.5, bladeW * 0.62, bladeT * 3.4, 6), gold);
    block.rotation.x = Math.PI / 2;
    block.position.y = guardY;
    block.castShadow = true;
    this.group.add(block);
    // 護手中央發光寶石（前後各一粒）＋金框
    this.gemMat = new MeshBasicMaterial({ color: new Color('#ffcf6a').multiplyScalar(2.2), fog: false });
    for (const side of [-1, 1]) {
      const gem = new Mesh(new OctahedronGeometry(bladeT * 1.35, 0), this.gemMat);
      gem.position.set(0, guardY, side * bladeT * 1.85);
      gem.scale.set(1, 1.5, 0.55);
      this.group.add(gem);
      const bezel = new Mesh(new TorusGeometry(bladeT * 1.5, bladeT * 0.28, 5, 16), gold);
      bezel.position.set(0, guardY, side * bladeT * 1.75);
      bezel.scale.set(0.85, 1.25, 1);
      this.group.add(bezel);
    }
    // 手柄：深啡皮革
    const gripLen = length * 0.17;
    const leather = new MeshStandardMaterial({
      color: '#4a2c18', metalness: 0.0, roughness: 0.8, emissive: new Color('#1e0f06'), fog: false,
    });
    const grip = new Mesh(new CylinderGeometry(bladeT * 1.25, bladeT * 1.4, gripLen, 10), leather);
    grip.position.y = bladeLen + bladeT * 2.4 + gripLen * 0.5;
    this.group.add(grip);
    // 纏繩金環（3 條）
    for (let i = 1; i <= 3; i++) {
      const ring = new Mesh(new TorusGeometry(bladeT * 1.42, bladeT * 0.22, 6, 14), gold);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = bladeLen + bladeT * 2.4 + gripLen * (i / 4);
      this.group.add(ring);
    }
    // 劍首
    const pommel = new Mesh(new OctahedronGeometry(bladeT * 2.4, 1), gold);
    pommel.position.y = bladeLen + bladeT * 2.4 + gripLen + bladeT * 1.8;
    pommel.scale.set(1, 1.35, 1);
    this.group.add(pommel);
    // 實測：特效嘅天空漩渦雲層同魔法陣係半透明、喺劍身中段高度 → 不透明劍先畫，之後被雲層蓋過。
    // 半透明隊列（opacity 1、照寫深度）＋ renderOrder 50：喺雲層之後先畫，劍身完整壓喺雲前面
    this.group.traverse((o) => {
      if (o instanceof Mesh && o !== aura) {
        const m = o.material;
        if (m instanceof MeshStandardMaterial || m instanceof MeshBasicMaterial) {
          m.transparent = true;
          m.depthWrite = true;
          // 護手／手柄／寶石用 three 內建裁切（RenderPipeline 開咗 localClippingEnabled）
          m.clippingPlanes = [this.clipPlane];
        }
        o.renderOrder = 50;
      }
    });
    this.group.visible = false;
  }

  /**
   * 每格跟特效劍位置。
   * @param visible 劍係咪應該見到（特效 swordVisible）
   * @param heat 0..1 劍尖燒紅程度（墜落後段同落地後）
   * @param clipY 天上法陣平面世界高度：以上嘅部分未穿出法陣、唔畫（Infinity＝唔裁）
   */
  setState(visible: boolean, heat: number, clipY = Infinity): void {
    this.group.visible = visible;
    const c = Number.isFinite(clipY) ? clipY : CLIP_OFF;
    this.bladeUniforms.uClipY.value = c;
    this.clipPlane.constant = c;
    const h = Math.max(0, Math.min(1, heat));
    this.bladeUniforms.uHeat.value = h;
    this.bladeUniforms.uTime.value = (performance.now() - this.t0) / 1000;
  }

  dispose(): void {
    const seen = new Set<BufferGeometry>();
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof Points) {
        if (!seen.has(o.geometry)) {
          seen.add(o.geometry);
          o.geometry.dispose();
        }
        const m = o.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
    });
  }
}

/** 唔裁切時用嘅高度（GLSL uniform 唔用 Infinity） */
const CLIP_OFF = 1e6;

const BLADE_VERT = /* glsl */ `
attribute vec3 color;
attribute float aEdge;
attribute float aAlong;
varying vec3 vWorldPos;
varying float vTone;
varying float vEdge;
varying float vAlong;
varying float vSide;
void main() {
  vTone = color.r;
  vEdge = aEdge;
  vAlong = aAlong;
  vSide = sign(position.x);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BLADE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uHeat;
uniform vec3 uEdgeColor;
uniform vec3 uRuneColor;
uniform vec3 uSteelDark;
uniform vec3 uSteelLight;
uniform float uClipY;
varying vec3 vWorldPos;
varying float vTone;
varying float vEdge;
varying float vAlong;
varying float vSide;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// 符文：每格 3×4 小方格，隨機亮幾條橫／直筆劃
// 回傳 x＝筆劃、y＝筆劃外柔光（12-11 打磨：唔再係硬像素，似刻入去發光）
vec2 rune(vec2 uv, float cell) {
  vec2 g = floor(uv * vec2(3.0, 4.0));
  vec2 f = fract(uv * vec2(3.0, 4.0));
  float h = hash(g + cell * 7.13);
  float dy = abs(f.y - 0.5);
  float dx = abs(f.x - 0.5);
  float isH = step(0.55, h);
  float isV = step(h, 0.35);
  float stroke = max(isH * smoothstep(0.26, 0.16, dy), isV * smoothstep(0.26, 0.16, dx));
  float halo = max(isH * smoothstep(0.5, 0.15, dy), isV * smoothstep(0.5, 0.15, dx));
  // 外框留白：符文唔貼到格邊
  float inside = step(0.12, uv.x) * step(uv.x, 0.88) * step(0.08, uv.y) * step(uv.y, 0.92);
  return vec2(stroke, halo) * inside;
}

void main() {
  // 未穿出天上法陣嘅劍身唔畫
  float below = uClipY - vWorldPos.y;
  if (below < 0.0) discard;
  // 平面法線（刻面鋼）
  vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  vec3 v = normalize(cameraPosition - vWorldPos);
  if (dot(n, v) < 0.0) n = -n;
  vec3 L = normalize(vec3(0.35, 0.8, 0.45));
  float lam = clamp(dot(n, L) * 0.5 + 0.5, 0.0, 1.0);
  // 鏡面：半向量高光（磨光鋼）
  vec3 hv = normalize(L + v);
  float spec = pow(max(dot(n, hv), 0.0), 72.0);
  // 刻面：開刃斜面亮、中脊兩側暗（vTone 由幾何頂點色帶入）
  vec3 steel = mix(uSteelDark, uSteelLight, pow(lam, 1.6) * mix(0.3, 1.0, vTone));
  steel += vec3(1.0, 0.97, 0.9) * spec * 2.2;

  // ⑤ 輪廓邊光
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 col = steel + uEdgeColor * fres * 0.45;

  // ② 開刃發光線：vEdge 1＝刃口
  float edge = smoothstep(0.9, 1.0, vEdge);
  // 刃口近劍尖更亮（劍尖顯得更利），劍根稍收
  col += uEdgeColor * edge * mix(3.4, 2.2, smoothstep(0.0, 0.6, vAlong));

  // ③ 血槽符文：中脊附近（vEdge < 0.3），劍根 8% 到劍尖 20% 之間
  float fuller = smoothstep(0.34, 0.2, vEdge);
  float span = smoothstep(0.2, 0.26, vAlong) * smoothstep(0.93, 0.88, vAlong);
  float cells = 16.0;
  float cy = vAlong * cells;
  float cell = floor(cy);
  // 符文橫向座標：中脊 0.5，向兩邊刃口展開到 0／1
  float ex = clamp(vEdge / 0.3, 0.0, 1.0) * 0.5;
  vec2 ruv = vec2(vSide > 0.0 ? 0.5 + ex : 0.5 - ex, fract(cy));
  vec2 r = rune(ruv, cell);
  // 光波由劍根向劍尖逐格行（同流光同方向），每格有底亮唔會全黑
  float wave = 0.5 + 0.5 * sin(uTime * 4.0 + cell * 0.9);
  float breath = 0.45 + 0.55 * wave;
  // 血槽底色：凹入去嘅暗暖色
  col = mix(col, col * vec3(0.62, 0.56, 0.5), fuller * span * 0.6);
  col += uRuneColor * (r.x * 3.8 + r.y * 0.55) * fuller * span * breath;
  // 血槽兩邊金色細框線（vEdge≈0.3）：似刻槽邊緣
  float rim = smoothstep(0.035, 0.0, abs(vEdge - 0.3)) * span;
  col += uRuneColor * rim * 1.6;
  // 符文之間細菱形分隔點
  float sep = smoothstep(0.06, 0.0, min(fract(cy), 1.0 - fract(cy)) + abs(ruv.x - 0.5) * 0.35) * fuller * span;
  col += uRuneColor * sep * 2.2 * (0.6 + 0.4 * wave);

  // ④ 流光：亮帶由劍根掃向劍尖
  float sweep = fract(uTime / 1.6);
  float band = smoothstep(0.07, 0.0, abs(vAlong - (1.0 - sweep * 1.2)));
  col += uEdgeColor * band * (0.5 + edge * 1.5) * 1.2;

  // ⑥ 燒紅：由劍尖（vAlong 0）向上，heat 愈大燒得愈高
  float reach = uHeat * 0.55;
  float hot = smoothstep(reach, 0.0, vAlong) * step(0.001, uHeat);
  // 愈近劍尖愈熱：橙 → 金白
  vec3 heatCol = mix(vec3(1.0, 0.32, 0.05), vec3(1.0, 0.86, 0.55), smoothstep(reach, 0.0, vAlong));
  col = mix(col, heatCol * 2.2, hot * 0.85);

  // 穿出法陣嘅切口：貼住法陣面 2.5 m 內劍身發金白光，似由法陣入面鑄出嚟
  float seam = smoothstep(2.5, 0.0, below);
  col = mix(col, uEdgeColor * 2.6, seam * 0.75) + uEdgeColor * pow(seam, 3.0) * 2.0;

  gl_FragColor = vec4(col, 1.0);
}
`;

const AURA_VERT = /* glsl */ `
attribute float aAlong;
varying vec3 vN;
varying vec3 vV;
varying float vAlong;
varying float vWy;
void main() {
  vAlong = aAlong;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWy = wp.y;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const AURA_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uHeat;
uniform float uClipY;
varying vec3 vN;
varying vec3 vV;
varying float vAlong;
varying float vWy;
void main() {
  if (vWy > uClipY) discard;
  // 背面殼：中間（正對鏡頭）透明、邊緣亮 → 劍身外一圈光
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float glow = pow(f, 2.6);
  float pulse = 0.8 + 0.2 * sin(uTime * 4.0 + vAlong * 12.0);
  // 劍尖同劍根淡出
  float ends = smoothstep(0.0, 0.12, vAlong) * smoothstep(1.0, 0.9, vAlong);
  vec3 c = mix(uColor, vec3(1.0, 0.45, 0.12), uHeat * 0.6);
  gl_FragColor = vec4(c * glow * pulse * ends * 0.45, 1.0);
}
`;

/**
 * 劍刃幾何：八點斷面（左刃、左斜面、中脊前、右斜面、右刃、中脊後…前後對稱），
 * 沿 Y 由劍尖（0）到劍根（len）；尾段 16% 闊度同厚度收到 0 成劍尖。非索引三角形 → 平面法線。
 * 額外屬性：aEdge（0 中脊 → 1 刃口，取斷面 |x|）、aAlong（0 劍尖 → 1 劍根）。
 */
function buildBladeGeometry(len: number, halfW: number, halfT: number): BufferGeometry {
  // 斷面（x, z），逆時針：右刃 → 前右斜面 → 前中脊 → 前左斜面 → 左刃 → 後左斜面 → 後中脊 → 後右斜面
  const sec: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [0.55, 0.62], [0, 1], [-0.55, 0.62], [-1, 0], [-0.55, -0.62], [0, -1], [0.55, -0.62],
  ];
  const rings = 14;
  const ringPts: number[][] = [];
  for (let i = 0; i <= rings; i++) {
    const v = i / rings; // 0 劍尖 → 1 劍根
    const y = v * len;
    // 劍尖 16% 收窄（略帶弧度），其餘稍微由根向尖收細 12%
    const tipK = Math.min(1, v / 0.16);
    const w = halfW * (tipK < 1 ? Math.sqrt(tipK) * 0.92 : 0.88 + 0.12 * v);
    const t = halfT * (tipK < 1 ? Math.max(0.15, tipK) : 1);
    const pts: number[] = [];
    for (const [sx, sz] of sec) pts.push(sx * w, y, sz * t);
    ringPts.push(pts);
  }
  const pos: number[] = [];
  const col: number[] = [];
  const edgeA: number[] = [];
  const alongA: number[] = [];
  const n = sec.length;
  // 面 k＝斷面點 k→k+1：0、3、4、7 係開刃斜面（亮），1、2、5、6 係中脊兩側（暗，似血槽）
  const facetTone = [1.0, 0.42, 0.42, 1.0, 1.0, 0.42, 0.42, 1.0];
  for (let i = 0; i < rings; i++) {
    const a = ringPts[i]!;
    const b = ringPts[i + 1]!;
    const va = i / rings;
    const vb = (i + 1) / rings;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      const p0 = [a[k * 3]!, a[k * 3 + 1]!, a[k * 3 + 2]!];
      const p1 = [a[k2 * 3]!, a[k2 * 3 + 1]!, a[k2 * 3 + 2]!];
      const p2 = [b[k * 3]!, b[k * 3 + 1]!, b[k * 3 + 2]!];
      const p3 = [b[k2 * 3]!, b[k2 * 3 + 1]!, b[k2 * 3 + 2]!];
      pos.push(...p0, ...p2, ...p1, ...p1, ...p2, ...p3);
      const e0 = Math.abs(sec[k]![0]);
      const e1 = Math.abs(sec[k2]![0]);
      edgeA.push(e0, e0, e1, e1, e0, e1);
      alongA.push(va, vb, va, va, vb, vb);
      const tone = facetTone[k]!;
      for (let v = 0; v < 6; v++) col.push(tone, tone, tone);
    }
  }
  // 劍根封口
  const top = ringPts[rings]!;
  const cy = len;
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    pos.push(0, cy, 0, top[k2 * 3]!, top[k2 * 3 + 1]!, top[k2 * 3 + 2]!, top[k * 3]!, top[k * 3 + 1]!, top[k * 3 + 2]!);
    edgeA.push(0, Math.abs(sec[k2]![0]), Math.abs(sec[k]![0]));
    alongA.push(1, 1, 1);
    for (let v = 0; v < 3; v++) col.push(0.6, 0.6, 0.6);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setAttribute('aEdge', new Float32BufferAttribute(edgeA, 1));
  geo.setAttribute('aAlong', new Float32BufferAttribute(alongA, 1));
  geo.computeVertexNormals();
  return geo;
}

const TIP_VERT = /* glsl */ `
uniform float uTime;
uniform float uSize;
uniform float uClipY;
varying float vRot;
varying float vPulse;
void main() {
  vRot = uTime * 0.8;
  // 劍尖仲喺法陣上面（未出）就唔畫星芒
  float hidden = step(uClipY, (modelMatrix * vec4(position, 1.0)).y);
  // 一閃一閃：慢呼吸＋偶爾一下強閃
  vPulse = 0.65 + 0.35 * sin(uTime * 2.6) + 0.6 * pow(max(0.0, sin(uTime * 1.3)), 24.0);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize * vPulse * 300.0 / max(1.0, -mv.z) * (1.0 - hidden);
  gl_Position = projectionMatrix * mv;
}
`;

const TIP_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vRot;
varying float vPulse;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float cs = cos(vRot);
  float sn = sin(vRot);
  c = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  // 四角星：兩條交叉細光芒＋中心圓光
  float rays = max(smoothstep(0.035, 0.0, abs(c.x)) * smoothstep(0.5, 0.0, abs(c.y)),
                   smoothstep(0.035, 0.0, abs(c.y)) * smoothstep(0.5, 0.0, abs(c.x)));
  float core = smoothstep(0.16, 0.0, length(c));
  float a = rays * 0.9 + core * 1.2;
  gl_FragColor = vec4(uColor * a * vPulse * 1.6, 1.0);
}
`;