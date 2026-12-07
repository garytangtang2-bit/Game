import { BoxGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, TorusGeometry } from 'three';

type AvatarMat = 'cloth' | 'wood' | 'lacquer' | 'skin' | 'tile' | 'steel';

/** 佔位角色自帶的簡單材質（正式角色於里程碑 2 換成完整 PBR 模型） */
function createAvatarMaterials(): Record<AvatarMat, MeshStandardMaterial> {
  const std = (color: number, roughness: number, metalness = 0): MeshStandardMaterial => new MeshStandardMaterial({ color, roughness, metalness });
  return {
    cloth: std(0xe9ece6, 0.85), // 白衣
    wood: std(0x3a2c24, 0.78), // 褲靴、劍柄
    lacquer: std(0x8e2a20, 0.55), // 朱紅腰封
    skin: std(0xf0d9c8, 0.6),
    tile: std(0x151313, 0.7), // 髮
    steel: std(0xc7ccd2, 0.28, 0.9),
  };
}

/**
 * 佔位角色（里程碑 1–2 之間使用，里程碑 2 換成正式模型）。
 * 比例按 1.68m 女性角色：白衣、朱紅腰封、背劍，方便判斷鏡頭距離與場景比例。
 * 外層 root 負責位置與朝向；內層 body 負責傾斜、跑步起伏等「手感」表現。
 */
export class PlaceholderAvatar {
  readonly root = new Group();
  readonly body = new Group();
  /** 模型本身以 +Z 為正面建立，轉 180° 使正面朝向遊戲約定的 -Z */
  private readonly model = new Group();

  constructor() {
    const mats = createAvatarMaterials();
    this.root.name = 'player';
    this.root.add(this.body);
    this.body.add(this.model);
    this.model.rotation.y = Math.PI;
    const add = (mesh: Mesh): Mesh => {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.model.add(mesh);
      return mesh;
    };
    // 下襬（開衩短袍）＋褲靴
    const robe = add(new Mesh(new ConeGeometry(0.34, 0.75, 10, 1, true), mats.cloth));
    robe.position.y = 0.72;
    const legs = add(new Mesh(new CapsuleGeometry(0.13, 0.5, 4, 8), mats.wood));
    legs.position.y = 0.42;
    legs.scale.set(1.5, 1, 1);
    const torso = add(new Mesh(new CapsuleGeometry(0.19, 0.42, 4, 10), mats.cloth));
    torso.position.y = 1.2;
    torso.scale.set(1.05, 1, 0.75);
    const sash = add(new Mesh(new TorusGeometry(0.19, 0.045, 6, 16), mats.lacquer));
    sash.position.y = 1.02;
    sash.rotation.x = Math.PI / 2;
    sash.scale.set(1.08, 0.8, 1);
    const head = add(new Mesh(new SphereGeometry(0.115, 16, 12), mats.skin));
    head.position.y = 1.56;
    head.scale.set(0.95, 1.1, 1);
    const hair = add(new Mesh(new SphereGeometry(0.125, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), mats.tile));
    hair.position.set(0, 1.585, -0.012);
    const bun = add(new Mesh(new SphereGeometry(0.06, 10, 8), mats.tile));
    bun.position.set(0, 1.71, -0.03);
    const longHair = add(new Mesh(new BoxGeometry(0.2, 0.62, 0.05), mats.tile));
    longHair.position.set(0, 1.25, -0.15);
    longHair.rotation.x = 0.12;
    // 背劍
    const blade = add(new Mesh(new BoxGeometry(0.035, 0.85, 0.012), mats.steel));
    blade.position.set(0.1, 1.15, -0.2);
    blade.rotation.z = 0.5;
    const hilt = add(new Mesh(new CylinderGeometry(0.018, 0.018, 0.2, 6), mats.wood));
    hilt.position.set(-0.14, 1.53, -0.2);
    hilt.rotation.z = 0.5;
    // 鼻尖方向標記：讓朝向一目了然
    const nose = add(new Mesh(new ConeGeometry(0.02, 0.05, 6), mats.skin));
    nose.position.set(0, 1.55, 0.11);
    nose.rotation.x = Math.PI / 2;
  }
}
