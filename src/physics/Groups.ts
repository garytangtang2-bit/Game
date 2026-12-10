/**
 * Rapier 碰撞群組：高 16 位 = 所屬群組，低 16 位 = 會與哪些群組碰撞。
 */
export const Group = {
  ENV: 1 << 0, // 地面、山壁、不可破壞建築
  STRUCTURE: 1 << 1, // 可破壞建築部件
  PLAYER: 1 << 2,
  BOSS: 1 << 3,
  DEBRIS: 1 << 4,
  PROP: 1 << 5, // 可打碎場景道具（木箱、木桶、木欄、石燈籠）：擋人擋彈，唔擋鏡頭
} as const;

export const groups = (member: number, filter: number): number => ((member & 0xffff) << 16) | (filter & 0xffff);

const ALL = 0xffff;
export const CollisionGroups = {
  env: groups(Group.ENV, ALL),
  structure: groups(Group.STRUCTURE, ALL),
  player: groups(Group.PLAYER, Group.ENV | Group.STRUCTURE | Group.BOSS | Group.DEBRIS | Group.PROP),
  boss: groups(Group.BOSS, Group.ENV | Group.STRUCTURE | Group.PLAYER | Group.DEBRIS | Group.PROP),
  debris: groups(Group.DEBRIS, Group.ENV | Group.STRUCTURE | Group.DEBRIS | Group.BOSS | Group.PLAYER | Group.PROP),
  /** 場景道具：同主角、Boss、碎片碰撞；鏡頭查詢唔包（行過木箱鏡頭唔會彈） */
  prop: groups(Group.PROP, Group.PLAYER | Group.BOSS | Group.DEBRIS),
  /** 鏡頭碰撞查詢：只被環境與建築擋住，不被角色、Boss、碎片擋住 */
  cameraQuery: groups(0xffff, Group.ENV | Group.STRUCTURE),
  /** 準星與投射物射線查詢：地形、建築磚塊、敵人碰撞體（不含主角與碎片） */
  aimQuery: groups(0xffff, Group.ENV | Group.STRUCTURE | Group.BOSS | Group.PROP),
  /** 離地高度查詢：地形、靜止建築與動態碎磚 */
  groundQuery: groups(0xffff, Group.ENV | Group.STRUCTURE | Group.DEBRIS),
  /** 雙腳貼地與牆體穿透檢測：只計地形與建築（排除角色自身與細碎動態塊） */
  solidEnvQuery: groups(0xffff, Group.ENV | Group.STRUCTURE),
} as const;
