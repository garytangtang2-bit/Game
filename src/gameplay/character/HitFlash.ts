import { Color, Mesh, MeshStandardMaterial, type Object3D } from 'three';

interface SavedEmissive {
  mat: MeshStandardMaterial;
  color: Color;
  intensity: number;
}

const WHITE = new Color('#ffffff');
const FROST = new Color('#62d4ff');
/** R6-2：無敵閃爍用嘅冷白色微光（唔再隱藏模型） */
const BLINK = new Color('#bfe6ff');

/**
 * 角色受擊閃白（0.1 秒）與凍結冰藍著色控制（零額外 draw call）。
 */
export class HitFlashController {
  private readonly entries: SavedEmissive[] = [];
  private flashTimer = 0;
  private slowTimer = 0;

  /** 掃描並快取角色所有 MeshStandardMaterial 原始自發光設定 */
  bind(root: Object3D): void {
    this.entries.length = 0;
    const seen = new Set<MeshStandardMaterial>();
    root.traverse((obj) => {
      if (!(obj instanceof Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!(m instanceof MeshStandardMaterial) || seen.has(m)) continue;
        seen.add(m);
        this.entries.push({
          mat: m,
          color: m.emissive.clone(),
          intensity: m.emissiveIntensity,
        });
      }
    });
  }

  /** 觸發受擊閃白（預設 0.1 秒） */
  triggerFlash(duration = 0.1): void {
    this.flashTimer = Math.max(this.flashTimer, duration);
    this.apply();
  }

  /** R6-2：無敵閃爍強度 0–1（0＝關）；模型保持可見，只係一格格冷白微光 */
  setBlink(level: number): void {
    this.blinkLevel = Math.max(0, Math.min(1, level));
  }
  private blinkLevel = 0;

  /** 設定冰凍減速剩餘秒數（閃白結束後顯示淡淡冰藍） */
  setSlowRemaining(sec: number): void {
    this.slowTimer = Math.max(0, sec);
  }

  update(dt: number): void {
    if (dt <= 0) return;
    if (this.flashTimer > 0) {
      this.flashTimer = Math.max(0, this.flashTimer - dt);
    }
    if (this.slowTimer > 0) {
      this.slowTimer = Math.max(0, this.slowTimer - dt);
    }
    this.apply();
  }

  reset(): void {
    this.flashTimer = 0;
    this.slowTimer = 0;
    this.blinkLevel = 0;
    this.apply();
  }

  private apply(): void {
    for (const e of this.entries) {
      if (this.flashTimer > 0) {
        e.mat.emissive.copy(WHITE);
        e.mat.emissiveIntensity = 1.65;
      } else if (this.blinkLevel > 0) {
        e.mat.emissive.copy(BLINK);
        e.mat.emissiveIntensity = 0.42 * this.blinkLevel;
      } else if (this.slowTimer > 0) {
        e.mat.emissive.copy(FROST);
        e.mat.emissiveIntensity = 0.55;
      } else {
        e.mat.emissive.copy(e.color);
        e.mat.emissiveIntensity = e.intensity;
      }
    }
  }
}
