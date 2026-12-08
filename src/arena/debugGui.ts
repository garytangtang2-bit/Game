import type GUI from 'lil-gui';
import type { Settings } from '../core/Settings';
import { AI_PRESETS, downloadTuningJson, type AiDifficulty, type ArenaTuning } from './tuning';

export interface DebugGuiCallbacks {
  onQualityChange: (q: Settings['quality']) => void;
  onDynamicResChange: (v: boolean) => void;
  onPhysicsWireframeChange: (v: boolean) => void;
  onTimeScaleChange: (v: number) => void;
  onLightOrFogChange: () => void;
  onBloomChange: () => void;
  onPostChange: () => void;
  onCloudsChange: () => void;
  onTestShake: () => void;
  onResetBuildings: () => void;
  onSkillBurstTest: () => void;
  onCameraChange: () => void;
}

export interface DebugGuiHandle {
  setDynamicBodyCount: (n: number) => void;
}

/**
 * 建立 ?debug 專用的 lil-gui 調參面板：
 * 包含移動參數、光線、霧、bloom、雲海顏色，以及「匯出 JSON」按鈕。
 */
export function setupArenaDebugGui(
  gui: GUI,
  tuning: ArenaTuning,
  settings: Settings,
  cb: DebugGuiCallbacks,
): DebugGuiHandle {
  // ── 系統與效能 ──
  const sys = gui.addFolder('系統');
  const sysParams = {
    quality: settings.quality,
    dynamicResolution: settings.dynamicResolution,
    physicsWireframe: false,
    timeScale: 1,
    shake: cb.onTestShake,
    exportJson: () => downloadTuningJson(tuning),
  };
  sys.add(sysParams, 'quality', { 低: 'low', 中: 'medium', 高: 'high' }).name('畫質').onChange(cb.onQualityChange);
  sys.add(sysParams, 'dynamicResolution').name('動態解析度').onChange(cb.onDynamicResChange);
  sys.add(sysParams, 'physicsWireframe').name('物理碰撞線框').onChange(cb.onPhysicsWireframeChange);
  sys.add(sysParams, 'timeScale', 0.1, 1, 0.05).name('時間倍率').onChange(cb.onTimeScaleChange);
  sys.add(sysParams, 'shake').name('測試鏡頭震動');
  sys.add(sysParams, 'exportJson').name('匯出 JSON');

  // ── 移動參數 ──
  const mv = gui.addFolder('移動參數');
  const m = tuning.move;
  mv.add(m, 'runSpeed', 3, 15, 0.2).name('跑速 (m/s)');
  mv.add(m, 'jumpSpeed', 5, 18, 0.2).name('一段跳初速');
  mv.add(m, 'doubleJumpSpeed', 5, 18, 0.2).name('二段跳初速');
  mv.add(m, 'dashSpeed', 10, 40, 0.5).name('衝刺速度');
  mv.add(m, 'dashDuration', 0.1, 0.6, 0.01).name('衝刺時長 (s)');
  mv.add(m, 'dashCooldown', 0.2, 2.5, 0.05).name('衝刺冷卻 (s)');
  mv.add(m, 'hoverFallSpeed', 0.2, 6, 0.1).name('懸浮下落速');
  mv.add(m, 'hoverStaminaDrain', 5, 80, 1).name('懸浮體力消耗');
  mv.add(m, 'staminaRegen', 10, 100, 1).name('體力回復速');
  mv.add(m, 'gravity', 10, 45, 0.5).name('重力');
  mv.close();

  // ── 光線（天空太陽與場景主光源分離調整） ──
  const lt = gui.addFolder('光線');
  const l = tuning.light;
  lt.add(l.sunDiscDir, 'elevationDeg', 3, 60, 0.5).name('天空太陽仰角').onChange(cb.onLightOrFogChange);
  lt.add(l.sunDiscDir, 'azimuthDeg', 0, 360, 1).name('天空太陽方位').onChange(cb.onLightOrFogChange);
  lt.add(l.keyLightDir, 'elevationDeg', 10, 75, 0.5).name('主光源仰角').onChange(cb.onLightOrFogChange);
  lt.add(l.keyLightDir, 'azimuthDeg', 0, 360, 1).name('主光源方位').onChange(cb.onLightOrFogChange);
  lt.add(l, 'sunIntensity', 0, 8, 0.1).name('主光強度').onChange(cb.onLightOrFogChange);
  lt.addColor(l, 'sunColor').name('主光顏色').onChange(cb.onLightOrFogChange);
  lt.add(l, 'hemiIntensity', 0, 2.5, 0.05).name('半球光強度').onChange(cb.onLightOrFogChange);
  lt.addColor(l, 'hemiSkyColor').name('半球天空色').onChange(cb.onLightOrFogChange);
  lt.addColor(l, 'hemiGroundColor').name('半球地面色').onChange(cb.onLightOrFogChange);
  lt.add(l, 'envIntensity', 0, 2.0, 0.05).name('環境光強度').onChange(cb.onLightOrFogChange);
  lt.add(l, 'exposure', 0.3, 2.0, 0.02).name('曝光').onChange(cb.onLightOrFogChange);
  lt.close();

  // ── 霧 ──
  const fg = gui.addFolder('霧');
  fg.add(tuning.fog, 'density', 0, 0.012, 0.0002).name('霧密度').onChange(cb.onLightOrFogChange);
  fg.addColor(tuning.fog, 'color').name('霧顏色').onChange(cb.onLightOrFogChange);
  fg.close();

  // ── Bloom 與後處理 ──
  const bl = gui.addFolder('Bloom 與後處理');
  bl.add(tuning.bloom, 'intensity', 0, 3, 0.05).name('Bloom 強度').onChange(cb.onBloomChange);
  bl.add(tuning.bloom, 'threshold', 0, 2, 0.02).name('Bloom 閾值').onChange(cb.onBloomChange);
  bl.add(tuning.bloom, 'radius', 0.1, 1.0, 0.02).name('Bloom 半徑').onChange(cb.onBloomChange);
  bl.add(tuning.post, 'sunGlowEnabled').name('太陽光暈／光束').onChange(cb.onPostChange);
  bl.add(tuning.post, 'sunGlowIntensity', 0, 1.2, 0.02).name('光暈強度').onChange(cb.onPostChange);
  bl.add(tuning.post, 'dofEnabled').name('遠景景深柔化').onChange(cb.onPostChange);
  bl.add(tuning.post, 'dofStrength', 0, 1.0, 0.02).name('景深強度').onChange(cb.onPostChange);
  bl.close();

  // ── 雲海 ──
  const cl = gui.addFolder('雲海');
  cl.addColor(tuning.clouds, 'colorHigh').name('雲頂暖色').onChange(cb.onCloudsChange);
  cl.addColor(tuning.clouds, 'colorLow').name('雲底暗色').onChange(cb.onCloudsChange);
  cl.add(tuning.clouds, 'opacity', 0, 1, 0.02).name('不透明度').onChange(cb.onCloudsChange);
  cl.add(tuning.clouds, 'speed', 0, 3, 0.05).name('飄移速度').onChange(cb.onCloudsChange);
  cl.add(tuning.clouds, 'height', -40, -2, 0.5).name('雲海高度').onChange(cb.onCloudsChange);
  cl.close();

  // ── 破壞系統 ──
  const ds = gui.addFolder('破壞系統');
  const d = tuning.destruction;
  const dsState = { dynamicBodies: 0, resetBuildings: cb.onResetBuildings };
  ds.add(d, 'maxDebris', 100, 1200, 20).name('碎片上限');
  ds.add(d, 'fadeDelay', 2, 16, 0.5).name('淡出時間 (s)');
  ds.add(d, 'explosionForce', 3, 16, 0.5).name('爆心初速 (m/s)');
  ds.add(d, 'supportCheck').name('支撐檢查');
  const bodyCtrl = ds.add(dsState, 'dynamicBodies').name('動態剛體數').disable();
  ds.add(dsState, 'resetBuildings').name('重置全部建築');

  // ── 技能與打擊感 ──
  const sk = gui.addFolder('技能與打擊感');
  const s = tuning.skills;
  const skActions = { burst10: cb.onSkillBurstTest };
  sk.add(s, 'slowMoEnabled').name('大型命中慢動作');
  sk.add(s, 'aimAssistEnabled').name('瞄準輔助');
  sk.add(s, 'aimAssistAngleDeg', 0, 30, 1).name('輔助錐角 (°)');
  sk.add(s, 'hitstopSec', 0, 0.12, 0.005).name('出招停頓 (s)');
  sk.add(s, 'bloomFlashPeak', 0, 2.0, 0.05).name('強光閃 Bloom');
  sk.add(s, 'fireRange', 12, 40, 1).name('火龍捲距離 (m)');
  sk.add(s, 'fireDuration', 1.2, 4.0, 0.1).name('火龍捲時長 (s)');
  sk.add(s, 'iceRange', 10, 32, 1).name('冰刺距離 (m)');
  sk.add(s, 'iceCount', 6, 20, 1).name('冰柱數量');
  sk.add(s, 'lightningCooldown', 2, 12, 0.5).name('雷龍冷卻 (s)');
  sk.add(s, 'windCooldown', 1.5, 10, 0.5).name('風刃冷卻 (s)');
  sk.add(s, 'earthCooldown', 3, 15, 0.5).name('隕石冷卻 (s)');
  sk.add(skActions, 'burst10').name('連放 10 招壓測');
  sk.close();

  // ── 過肩鏡頭偏移 ──
  const cam = gui.addFolder('鏡頭');
  cam.add(tuning.camera, 'shoulderOffset', -1.5, 1.8, 0.05).name('肩部右偏 (m)').onChange(cb.onCameraChange);
  cam.add(tuning.camera, 'pivotHeight', 0.8, 2.5, 0.05).name('樞軸高度 (m)').onChange(cb.onCameraChange);
  cam.add(tuning.camera, 'distance', 2.5, 10.0, 0.1).name('跟隨距離 (m)').onChange(cb.onCameraChange);
  cam.close();

  // ── 對手 AI 難度參數 ──
  const ai = gui.addFolder('對手 AI');
  const a = tuning.ai;
  const reactCtrl = ai.add(a, 'reactionTime', 0.08, 0.9, 0.02).name('反應時間 (s)');
  const dodgeCtrl = ai.add(a, 'dodgeChance', 0, 1, 0.05).name('閃避機率');
  const castCtrl = ai.add(a, 'castFrequency', 0.4, 2.0, 0.05).name('施法頻率');
  ai.add(a, 'difficulty', { 簡單: 'easy', 中等: 'medium', 困難: 'hard' })
    .name('難度預設')
    .onChange((val: AiDifficulty) => {
      Object.assign(a, AI_PRESETS[val]);
      reactCtrl.updateDisplay();
      dodgeCtrl.updateDisplay();
      castCtrl.updateDisplay();
    });
  ai.close();

  return {
    setDynamicBodyCount: (n: number) => {
      if (dsState.dynamicBodies !== n) {
        dsState.dynamicBodies = n;
        bodyCtrl.updateDisplay();
      }
    },
  };
}
