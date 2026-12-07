/**
 * 全域風場 uniform：所有隨風擺動的材質（柳條、旗幟）共用同一組物件，
 * 每幀只需更新一次 uTime，各材質的 shader 自動同步。
 */
export const windUniforms = {
  uTime: { value: 0 },
  uWindStrength: { value: 1 },
};
