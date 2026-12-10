import {
  BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial,
  OctahedronGeometry, TorusGeometry,
} from 'three';

/**
 * 大招寫實巨劍（Gary 2026-12-10：「大招打落去嘅時候唔係元素化嘅火劍，而係一把好似真實質感嘅劍」）。
 *
 * 全部程式生成（冇外部素材）：
 * - 劍刃：六邊形斷面（中脊＋兩邊開刃斜面），沿長度收窄，尾段 16% 收成劍尖；平面法線令斜面各自反光；
 * - 護手：金屬橫檔＋兩端向下彎；手柄：深啡皮革；劍首：金色八面體；
 * - 材質：MeshStandardMaterial 金屬 PBR（鋼刃 metalness 1／roughness 0.24，靠場景環境貼圖反光），
 *   劍尖落地前逐步燒紅（emissive），交代高速墜落嘅摩擦熱。
 * 本地原點＝劍尖，劍身沿 +Y 向上（同 fire-god-sword 特效 swordGroup 原點一致，直接跟佢位置）。
 */
export class UltRealSword {
  readonly group = new Group();
  private readonly bladeMat: MeshStandardMaterial;
  private readonly heatColor = new Color('#ff6a1a');
  private readonly steelGlow = new Color('#c8d4e6');
  private readonly tmpColor = new Color();

  /** @param length 全劍長度（m，劍尖到劍首） */
  constructor(length: number) {
    this.group.name = 'ult-real-sword';
    const bladeLen = length * 0.74;
    const bladeW = length * 0.06; // 半闊（實測 0.042 喺 34 m 外得一條線）
    const bladeT = length * 0.0105; // 半厚（中脊）
    // 實測（12-10 22:xx）：亮鋼色反射紫色天空 → 同天空同色、加埋霧，成把劍「隱形」。
    // 改：深鋼身（頂點色中間兩面 0.42）＋開刃斜面亮（1.0），環境反射減半，關霧 → 天空前面輪廓清楚
    this.bladeMat = new MeshStandardMaterial({
      color: '#c3cad4', metalness: 1.0, roughness: 0.3, envMapIntensity: 1.5,
      emissive: new Color('#000000'), flatShading: true, vertexColors: true, fog: false,
    });
    const blade = new Mesh(buildBladeGeometry(bladeLen, bladeW, bladeT), this.bladeMat);
    blade.castShadow = true;
    this.group.add(blade);

    const gold = new MeshStandardMaterial({ color: '#c99a3a', metalness: 1.0, roughness: 0.32, envMapIntensity: 1.4, fog: false });
    // 護手：橫檔（扁長八角柱）
    const guardLen = bladeW * 5.2;
    const guard = new Mesh(new CylinderGeometry(bladeT * 1.6, bladeT * 1.6, guardLen, 8), gold);
    guard.rotation.z = Math.PI / 2;
    guard.position.y = bladeLen + bladeT * 1.2;
    guard.castShadow = true;
    this.group.add(guard);
    // 護手兩端向劍刃方向彎（半圓環切一半）
    for (const side of [-1, 1]) {
      const hook = new Mesh(new TorusGeometry(bladeW * 0.55, bladeT * 1.1, 6, 10, Math.PI * 0.6), gold);
      hook.position.set(side * guardLen * 0.5, bladeLen + bladeT * 1.2 - bladeW * 0.55, 0);
      hook.rotation.z = side > 0 ? -Math.PI * 0.1 : Math.PI * 1.1;
      this.group.add(hook);
    }
    // 手柄：深啡皮革
    const gripLen = length * 0.17;
    const leather = new MeshStandardMaterial({ color: '#3a2214', metalness: 0.0, roughness: 0.82, fog: false });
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
    // 實測：特效嘅天空漩渦雲層同魔法陣係半透明、喺劍身中段高度 → 不透明劍先畫，之後被雲層蓋過，成把劍睇唔到。
    // 改為半透明隊列（opacity 1、照寫深度）＋ renderOrder 50：喺雲層之後先畫，劍身完整壓喺雲前面
    this.group.traverse((o) => {
      if (o instanceof Mesh && o.material instanceof MeshStandardMaterial) {
        o.material.transparent = true;
        o.material.depthWrite = true;
        o.renderOrder = 50;
      }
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
    const h = Math.max(0, Math.min(1, heat));
    // 底光 0.10（實測純金屬對住紫色天變到黑色剪影）＋劍尖燒紅
    this.bladeMat.emissive.copy(this.steelGlow).multiplyScalar(0.08).add(this.tmpColor.copy(this.heatColor).multiplyScalar(h * 0.55));
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        const m = o.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
    });
  }
}

/**
 * 劍刃幾何：六點斷面（左刃、左斜面、中脊前、右斜面、右刃、中脊後…前後對稱），
 * 沿 Y 由劍尖（0）到劍根（len）；尾段 16% 闊度同厚度收到 0 成劍尖。非索引三角形 → 平面法線。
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
  const n = sec.length;
  // 面 k＝斷面點 k→k+1：0、3、4、7 係開刃斜面（亮），1、2、5、6 係中脊兩側（暗，似血槽）
  const facetTone = [1.0, 0.42, 0.42, 1.0, 1.0, 0.42, 0.42, 1.0];
  for (let i = 0; i < rings; i++) {
    const a = ringPts[i]!;
    const b = ringPts[i + 1]!;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      const p0 = [a[k * 3]!, a[k * 3 + 1]!, a[k * 3 + 2]!];
      const p1 = [a[k2 * 3]!, a[k2 * 3 + 1]!, a[k2 * 3 + 2]!];
      const p2 = [b[k * 3]!, b[k * 3 + 1]!, b[k * 3 + 2]!];
      const p3 = [b[k2 * 3]!, b[k2 * 3 + 1]!, b[k2 * 3 + 2]!];
      pos.push(...p0, ...p2, ...p1, ...p1, ...p2, ...p3);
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
    for (let v = 0; v < 3; v++) col.push(0.6, 0.6, 0.6);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}
