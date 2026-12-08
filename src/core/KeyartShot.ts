import { Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { Game } from '../Game';

/**
 * 除錯截圖鏡頭預設（網址加上 ?shot=keyart，可搭配 ?debug&q=medium）：
 * 擺好主角（窄石板走道左下 1/3、施法姿勢＋紫電弧）、對手（右側冰刺＋法陣）、
 * 火龍捲、拱橋與夕陽遠景之固定對比鏡頭，每 2.8 秒循環重放特效方便隨時截圖。
 */
export function startKeyartShot(game: Game): void {
  const playerPos = new Vector3(-1.0, sampleIslandHeight(-1.0, 9.5) + 0.05, 9.5);
  const oppPos = new Vector3(4.2, sampleIslandHeight(4.2, -9.5), -9.5);
  const yawToOpp = Math.atan2(-(oppPos.x - playerPos.x), -(oppPos.z - playerPos.z));

  game.enterBench();
  game.hud.setVisible(true);
  game.player.controlsEnabled = false;
  game.opponent.aiEnabled = false;
  game.level.reset();
  game.skills.reset();

  game.player.teleport(playerPos, yawToOpp);
  game.opponent.reset(oppPos, playerPos);
  game.avatar.reset();
  game.avatar.setShowcaseArcs(1.5, 'Spellcast_Long');
  game.avatar.pulseHandGlow('left', 1.8);
  game.avatar.pulseHandGlow('right', 1.6);

  // 鎖定對標目標圖的過肩 3/4 側面構圖：高少少、略側偏、俯角 ~14.5°、FOV 62
  game.camera.shoulderOffset = 1.24;
  game.camera.pivotHeight = 1.66;
  game.camera.distance = 4.25;
  game.camera.reset(yawToOpp - 0.08, 0.25);

  const fireOnce = (): void => {
    game.skills.triggerKeyartShowcase(playerPos, oppPos);
    void game.opponent.cast('long');
  };
  fireOnce();

  let loopTimer = 0;
  game.frameHook = (dt: number) => {
    loopTimer += dt;
    game.avatar.pulseHandGlow('left', 1.5);
    game.avatar.pulseHandGlow('right', 1.3);
    if (loopTimer >= 2.8) {
      loopTimer = 0;
      fireOnce();
    }
  };
}
