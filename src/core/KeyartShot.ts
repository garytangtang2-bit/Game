import { Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { Game } from '../Game';

/**
 * 除錯截圖鏡頭預設（網址加上 ?shot=keyart，可搭配 ?debug&q=medium）：
 * 對標目標圖構圖：主角左下（紫電弧＋火龍捲＋雷龍盤旋於畫面中央）、對手右上（冰刺止於主角前 3–4 m 不擋鏡）。
 */
export function startKeyartShot(game: Game): void {
  const playerPos = new Vector3(-1.2, sampleIslandHeight(-1.2, 9.5) + 0.05, 9.5);
  const oppPos = new Vector3(8.4, sampleIslandHeight(8.4, -8.5), -8.5);
  const yawToOpp = Math.atan2(-(oppPos.x - playerPos.x), -(oppPos.z - playerPos.z));

  game.enterBench();
  game.hud.setVisible(true);
  game.player.controlsEnabled = false;
  game.opponent.aiEnabled = false;
  game.level.reset();
  game.skills.reset();

  game.player.teleport(playerPos, yawToOpp + 0.14);
  game.opponent.reset(oppPos, playerPos);
  game.avatar.reset();
  game.avatar.setShowcaseArcs(1.5, 'Spellcast_Long');
  game.avatar.pulseHandGlow('left', 1.85);
  game.avatar.pulseHandGlow('right', 1.65);

  // 鎖定對標目標圖的過肩構圖：主角左下、火龍捲與雷龍在中央、對手與冰刺在右上，俯角 ~13.2°
  game.camera.shoulderOffset = 1.24;
  game.camera.pivotHeight = 1.68;
  game.camera.distance = 4.35;
  game.camera.reset(-0.08, 0.23);

  const fireOnce = (): void => {
    game.skills.triggerKeyartShowcase(playerPos, oppPos, false);
    void game.opponent.cast('long');
  };
  fireOnce();

  let loopTimer = 0;
  let midDragonFired = false;
  game.frameHook = (dt: number) => {
    loopTimer += dt;
    game.avatar.pulseHandGlow('left', 1.55);
    game.avatar.pulseHandGlow('right', 1.35);
    // 週期中段補放一條雷龍，確保任意時刻截圖都能拍到紫白電龍在畫面中央盤旋俯衝
    if (!midDragonFired && loopTimer >= 1.35) {
      midDragonFired = true;
      game.skills.triggerKeyartShowcase(playerPos, oppPos, true);
    }
    if (loopTimer >= 2.8) {
      loopTimer = 0;
      midDragonFired = false;
      fireOnce();
    }
  };
}
