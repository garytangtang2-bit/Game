import {
  Color, Light, PerspectiveCamera, UnsignedByteType, Vector3, WebGLRenderTarget,
  type Object3D, type Scene, type WebGLRenderer,
} from 'three';

/**
 * 單獨將 Boss 渲染至 256×256 離屏 RenderTarget，量度發光像素（emissive 貢獻 > 閾值）
 * 佔 Boss 可見像素的百分比（T12b 目標 ≤ 7%）。
 *
 * 步驟：
 * 1) 暫時隱藏場景內除 bossRoot 與燈光外的頂層物件，於透明背景渲染一次取得 Boss 可見像素遮罩；
 * 2) 暫時關閉場景全部燈光與 environment（僅保留 totalEmissiveRadiance 輸出），再渲染一次統計發光像素；
 * 3) 完整還原場景與渲染器狀態後回傳百分比數值（例如 3.45 代表 3.45%）。
 */
export function measureBossGlowRatio(
  renderer: WebGLRenderer,
  scene: Scene,
  bossRoot: Object3D,
  bossPos: Vector3,
  bossYaw: number,
): number {
  const size = 256;
  const rt = new WebGLRenderTarget(size, size, { type: UnsignedByteType });

  // 構造正對 Boss 正面（本地 -Z）的量度鏡頭，涵蓋 15 m 全身剪影
  const forward = new Vector3(-Math.sin(bossYaw), 0, -Math.cos(bossYaw)).normalize();
  const target = new Vector3(bossPos.x, bossPos.y + 7.2, bossPos.z);
  const cam = new PerspectiveCamera(42, 1, 0.5, 120);
  cam.position.copy(target).addScaledVector(forward, 23.5);
  cam.position.y += 1.2;
  cam.lookAt(target);
  cam.updateMatrixWorld(true);

  const savedTopVis: [Object3D, boolean][] = [];
  const savedLights: [Light, boolean][] = [];
  const prevBg = scene.background;
  const prevEnv = scene.environment;
  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevXr = renderer.xr.enabled;
  const prevShadowAuto = renderer.shadowMap.autoUpdate;
  const prevClearColor = new Color();
  renderer.getClearColor(prevClearColor);
  const prevClearAlpha = renderer.getClearAlpha();

  const maskBuf = new Uint8Array(size * size * 4);
  const glowBuf = new Uint8Array(size * size * 4);

  try {
    // 僅保留 bossRoot 與所有燈光可見
    for (const child of scene.children) {
      if (child === bossRoot) continue;
      let containsLight = false;
      child.traverse((o) => {
        if (o instanceof Light) containsLight = true;
      });
      if (!containsLight && child.visible) {
        savedTopVis.push([child, true]);
        child.visible = false;
      }
    }
    scene.traverse((o) => {
      if (o instanceof Light) savedLights.push([o, o.visible]);
    });

    scene.background = null;
    renderer.xr.enabled = false;
    renderer.autoClear = true;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);

    // Pass 1：正常光照，取得 Boss 可見像素遮罩（alpha > 0）
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, maskBuf);

    // Pass 2：關閉全部燈光與環境貼圖，只保留自發光（emissive）貢獻
    for (const [light] of savedLights) light.visible = false;
    scene.environment = null;
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, glowBuf);
  } finally {
    for (const [light, vis] of savedLights) light.visible = vis;
    for (const [obj, vis] of savedTopVis) obj.visible = vis;
    scene.background = prevBg;
    scene.environment = prevEnv;
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    renderer.autoClear = prevAutoClear;
    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    rt.dispose();
  }

  // 統計發光像素佔比（閾值 110/255 ≈ 0.43 sRGB，涵蓋符文縫／核心／雙眼並排除微弱邊緣輪廓光）
  const EMISSIVE_THRESHOLD = 110;
  let bossPixels = 0;
  let glowPixels = 0;
  for (let i = 0; i < maskBuf.length; i += 4) {
    if ((maskBuf[i + 3] ?? 0) === 0) continue;
    bossPixels++;
    const r = glowBuf[i] ?? 0;
    const g = glowBuf[i + 1] ?? 0;
    const b = glowBuf[i + 2] ?? 0;
    if (Math.max(r, g, b) > EMISSIVE_THRESHOLD) glowPixels++;
  }

  const ratio = bossPixels > 0 ? Number(((glowPixels / bossPixels) * 100).toFixed(2)) : 0;
  console.log(
    `[debugBossGlowRatio] ${ratio}% (${glowPixels}/${bossPixels} px) | 門檻 ≤ 7% | 達標: ${ratio <= 7 ? '是' : '否'}`,
  );
  return ratio;
}
