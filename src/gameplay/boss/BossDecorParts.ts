import {
  BoxGeometry, type BufferGeometry, CatmullRomCurve3, Color,
  CylinderGeometry, IcosahedronGeometry, Matrix4, Quaternion, TorusGeometry, Vector3,
} from 'three';

export type DecorPushFn = (
  geo: BufferGeometry,
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
  baseColor: Color,
  windTop: number,
  kind: number,
  invertWind?: boolean,
) => void;

const COL_BRONZE_DARK = new Color('#4c4134');
const COL_BRONZE_TRIM = new Color('#7a6443');
const COL_IRON_CHAIN = new Color('#3c3938');
const COL_IRON_EDGE = new Color('#58514a');
const COL_RUBBLE_A = new Color('#6c645c');
const COL_RUBBLE_B = new Color('#53565c');

const TMP_P = new Vector3();
const TMP_T = new Vector3();
const TMP_UP = new Vector3(0, 1, 0);
const TMP_Q = new Quaternion();
const TMP_Q_SPIN = new Quaternion();
const TMP_MAT = new Matrix4();
const TMP_SCALE = new Vector3(1, 1, 1);

/**
 * 建構 Boss 剪影細節裝飾（全部合併進 BossDecorBuilder 單一幾何，零額外 draw call）：
 * - kind = 0：肩背斷柱根部碎石塊與銳利石棘
 * - kind = 2：古代風化青銅／鑄鐵肩甲護片、鉚釘扣環、以及鎖鏈垂掛結構
 */
export function appendAncientArmorAndChains(push: DecorPushFn, rng: () => number): void {
  // 1) 古代金屬肩甲護片＋鎖骨銅扣＋鉚釘（避開胸口核心與頭部，加強肩線層次）
  for (const side of [-1, 1] as const) {
    // 雙層階梯式肩甲板（上層寬護片＋下層斜護片）
    push(new BoxGeometry(1.55, 0.24, 1.85), side * 3.15, 2.48, -0.25, 0.14, side * 0.18, -side * 0.32, COL_BRONZE_DARK, 0, 2);
    push(new BoxGeometry(1.32, 0.18, 1.55), side * 3.55, 2.02, -0.38, 0.18, side * 0.22, -side * 0.56, COL_BRONZE_TRIM, 0, 2);
    // 護片邊緣凸起銅肋與三枚鉚釘
    push(new BoxGeometry(0.18, 0.30, 1.92), side * 3.82, 2.34, -0.26, 0.14, side * 0.18, -side * 0.34, COL_BRONZE_TRIM, 0, 2);
    for (let r = -1; r <= 1; r++) {
      push(
        new CylinderGeometry(0.09, 0.11, 0.16, 6),
        side * 3.05, 2.64, -0.25 + r * 0.56,
        0.14, 0, -side * 0.32,
        COL_BRONZE_TRIM, 0, 2,
      );
    }
    // 胸前上緣古代銅鎖扣護條（襯托八角核心框上方）
    push(new BoxGeometry(1.28, 0.36, 0.26), side * 1.92, 1.96, -1.78, -0.18, side * 0.34, -side * 0.24, COL_BRONZE_DARK, 0, 2);
    push(new BoxGeometry(1.12, 0.12, 0.30), side * 1.92, 2.12, -1.80, -0.18, side * 0.34, -side * 0.24, COL_BRONZE_TRIM, 0, 2);
    // 斷柱固定鐵環（鎖鏈起點錨環）
    push(new TorusGeometry(0.36, 0.085, 6, 12), side * 3.05, 2.75, -0.15, 0.3, side * 0.4, 0, COL_IRON_EDGE, 0, 2);
  }

  // 2) 沉重古代垂掛鐵鎖鏈（交替 90° 互扣 3D 鏈環，沿懸鏈曲線排列）
  const chainCurves: { pts: Vector3[]; links: number; wind: number; inv: boolean }[] = [
    // 左斷柱 → 背部石拱環懸垂鎖鏈
    {
      pts: [
        new Vector3(-3.05, 2.75, 0.18),
        new Vector3(-1.95, 2.05, 1.38),
        new Vector3(-0.35, 1.88, 1.72),
        new Vector3(1.45, 2.18, 1.48),
        new Vector3(2.95, 2.65, 0.12),
      ],
      links: 18, wind: 0.06, inv: false,
    },
    // 左肩側垂落斷裂鎖鏈（隨風微微擺動）
    {
      pts: [
        new Vector3(-3.35, 2.55, -0.35),
        new Vector3(-3.88, 1.45, -0.58),
        new Vector3(-4.02, 0.35, -0.45),
        new Vector3(-3.92, -0.72, -0.28),
      ],
      links: 10, wind: 0.22, inv: true,
    },
    // 右肩側垂落斷裂鎖鏈
    {
      pts: [
        new Vector3(3.25, 2.48, -0.32),
        new Vector3(3.82, 1.38, -0.52),
        new Vector3(3.96, 0.28, -0.38),
        new Vector3(3.86, -0.68, -0.22),
      ],
      links: 10, wind: 0.22, inv: true,
    },
  ];

  for (const chain of chainCurves) {
    const curve = new CatmullRomCurve3(chain.pts);
    for (let i = 0; i < chain.links; i++) {
      const t = (i + 0.5) / chain.links;
      curve.getPoint(t, TMP_P);
      curve.getTangent(t, TMP_T).normalize();
      TMP_Q.setFromUnitVectors(TMP_UP, TMP_T);
      TMP_Q_SPIN.setFromAxisAngle(TMP_UP, (i % 2) * (Math.PI * 0.5));
      TMP_Q.multiply(TMP_Q_SPIN);
      const linkGeo = new TorusGeometry(0.17, 0.052, 5, 10);
      linkGeo.scale(0.82, 1.32, 0.82);
      TMP_MAT.compose(TMP_P, TMP_Q, TMP_SCALE);
      linkGeo.applyMatrix4(TMP_MAT);
      const wMul = chain.inv ? t * t : Math.sin(t * Math.PI);
      push(linkGeo, 0, 0, 0, 0, 0, 0, i % 2 === 0 ? COL_IRON_CHAIN : COL_IRON_EDGE, chain.wind * wMul, 2);
    }
  }

  // 3) 肩脊與斷柱基部稜角碎石堆與斜刺岩片（豐富剪影輪廓）
  for (let i = 0; i < 16; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (1.05 + rng() * 2.85);
    const y = 2.25 + rng() * 1.05;
    const z = -0.85 + rng() * 2.25;
    const g = new IcosahedronGeometry(0.32 + rng() * 0.28, 0);
    g.scale(1.25, 0.65 + rng() * 0.75, 0.85);
    push(
      g, x, y, z,
      (rng() - 0.5) * 0.9, rng() * 6.28, -side * (0.25 + rng() * 0.5),
      i % 2 === 0 ? COL_RUBBLE_A : COL_RUBBLE_B,
      0, 0,
    );
  }
}
