import { CAST_CLIP_SPECS } from '../AnimConfig';
import type { CastClipDefinition } from './CastClipBuilder';

/**
 * 普攻 3 段連招（0.8 秒內接續下一段；GA2 重做，frames 由 tools/cast_pose_gen.py 生成，手同法杖按「指向」計）：
 * - ① basic1：法杖拉到右肩後蓄勢 → 出手幀（t=0.24）由後向前劈到正前方，身向左轉發力；
 * - ② basic2：左掌收腰、身向左轉 → 出手幀（t=0.325）立掌直推正前，法杖向後拉開；
 * - ③ basic3：半轉身落半馬步、雙掌收右腰 → 出手幀（t=0.352）猛轉回正雙掌齊推。
 */
export const BASIC_CAST_DEFS: readonly CastClipDefinition[] = [
  {
    kind: 'basic1',
    fullName: CAST_CLIP_SPECS.basic1.clipName,
    upperName: CAST_CLIP_SPECS.basic1.upperClipName,
    duration: CAST_CLIP_SPECS.basic1.durationSec,
    frames: [
      // 起始垂手
      {
        t: 0.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
      // 蓄勢：法杖拉到右肩後高舉，身向右轉，左掌護胸
      {
        t: 0.12,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, -14, 0], spine: [0, -8, 0], chest: [-4, -10, 0], head: [0, 12, 0],
          'upperarml': [-10.6, -41.9, -27.1], 'lowerarml': [17.3, -18.3, 86.9], 'handl': [0, 0, 0],
          'upperarmr': [-1.3, -3.7, -38.0], 'lowerarmr': [1.7, 3.9, -48.0], 'handr': [-29.1, -27.8, 76.7],
          'upperlegl': [0.6, 0.1, 1.5], 'lowerlegl': [10.8, 0.7, -7.7], 'footl': [-32.6, 7.2, 7.7],
          'upperlegr': [0.1, -0.0, -0.7], 'lowerlegr': [11.7, 0.3, -3.5], 'footr': [-32.6, 8.1, 8.7],
        },
      },
      // 出手：法杖由後向前劈到正前方，右臂伸盡，身向左轉發力
      {
        t: 0.24,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [4, 10, 0], spine: [4, 8, 0], chest: [6, 8, 0], head: [0, -8, 0],
          'upperarml': [-3.7, -84.4, -4.1], 'lowerarml': [10.4, -20.9, 52.5], 'handl': [0, 0, 0],
          'upperarmr': [6.2, 53.2, -12.3], 'lowerarmr': [-0.4, 10.9, 4.6], 'handr': [-1.8, 18.5, 68.2],
          'upperlegl': [-3.9, 0.0, 0.8], 'lowerlegl': [11.9, -0.1, 1.9], 'footl': [-32.6, -5.9, -6.3],
          'upperlegr': [-3.5, -0.0, -1.4], 'lowerlegr': [11.2, -0.5, 6.1], 'footr': [-32.6, -5.1, -5.4],
        },
      },
      // 收勢：法杖斜指前下
      {
        t: 0.5,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [3, 6, 0], spine: [2, 4, 0], chest: [4, 4, 0], head: [0, -4, 0],
          'upperarml': [-19.8, -60.0, -33.7], 'lowerarml': [10.6, -47.2, 24.0], 'handl': [0, 0, 0],
          'upperarmr': [-2.1, 64.4, 3.3], 'lowerarmr': [-1.5, 9.0, 18.4], 'handr': [0.0, 22.3, 70.5],
          'upperlegl': [-2.8, 0.0, 1.0], 'lowerlegl': [12.0, -0.0, 0.3], 'footl': [-32.7, -3.7, -4.0],
          'upperlegr': [-2.6, -0.0, -1.3], 'lowerlegr': [11.6, -0.4, 4.6], 'footr': [-32.7, -2.9, -3.1],
        },
      },
      // 垂手（同待機銜接）
      {
        t: 1.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
    ],
  },
  {
    kind: 'basic2',
    fullName: CAST_CLIP_SPECS.basic2.clipName,
    upperName: CAST_CLIP_SPECS.basic2.upperClipName,
    duration: CAST_CLIP_SPECS.basic2.durationSec,
    frames: [
      // 起始垂手
      {
        t: 0.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
      // 蓄勢：左掌收到左腰、身向左轉，法杖拉後
      {
        t: 0.15,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 14, 0], spine: [0, 8, 0], chest: [-2, 10, 0], head: [0, -12, 0],
          'upperarml': [8.3, 18.2, -48.8], 'lowerarml': [-36.2, -65.1, -54.2], 'handl': [0, 0, 0],
          'upperarmr': [-4.6, 13.1, 38.3], 'lowerarmr': [-0.9, 49.8, 2.0], 'handr': [19.2, -1.4, -25.5],
          'upperlegl': [0.1, 0.0, 0.7], 'lowerlegl': [11.7, -0.3, 3.5], 'footl': [-32.6, -8.1, -8.7],
          'upperlegr': [0.6, -0.1, -1.5], 'lowerlegr': [10.8, -0.7, 7.7], 'footr': [-32.6, -7.2, -7.7],
        },
      },
      // 出手：立掌直推正前方，手臂伸盡，身向右轉發力，法杖向後拉開
      {
        t: 0.325,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [4, -10, 0], spine: [4, -6, 0], chest: [4, -8, 0], head: [0, 8, 0],
          'upperarml': [13.3, -64.9, 20.8], 'lowerarml': [-0.0, -1.4, -0.7], 'handl': [0, 0, 0],
          'upperarmr': [4.5, -21.1, 24.0], 'lowerarmr': [2.3, -8.6, 30.1], 'handr': [-22.0, -7.8, -59.0],
          'upperlegl': [-3.5, 0.0, 1.4], 'lowerlegl': [11.2, 0.5, -6.1], 'footl': [-32.6, 5.1, 5.4],
          'upperlegr': [-3.9, -0.0, -0.8], 'lowerlegr': [11.9, 0.1, -1.9], 'footr': [-32.6, 5.9, 6.3],
        },
      },
      // 收勢：掌停喺前
      {
        t: 0.6,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [2, -4, 0], spine: [2, -2, 0], chest: [2, -4, 0], head: [0, 4, 0],
          'upperarml': [5.3, -82.3, 6.0], 'lowerarml': [0.3, -2.5, 12.2], 'handl': [0, 0, 0],
          'upperarmr': [10.6, -26.9, 42.4], 'lowerarmr': [1.6, -7.3, 24.5], 'handr': [-23.0, -7.2, -71.6],
          'upperlegl': [-1.6, 0.0, 1.3], 'lowerlegl': [11.7, 0.3, -3.8], 'footl': [-32.7, 1.8, 1.9],
          'upperlegr': [-1.8, -0.0, -1.0], 'lowerlegr': [12.0, -0.0, 0.5], 'footr': [-32.7, 2.6, 2.8],
        },
      },
      // 垂手（同待機銜接）
      {
        t: 1.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
    ],
  },
  {
    kind: 'basic3',
    fullName: CAST_CLIP_SPECS.basic3.clipName,
    upperName: CAST_CLIP_SPECS.basic3.upperClipName,
    duration: CAST_CLIP_SPECS.basic3.durationSec,
    frames: [
      // 起始垂手
      {
        t: 0.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
      // 蓄勢：半轉身向右，雙掌收到右腰，落半馬步
      {
        t: 0.18,
        hipOffset: [0.0, -0.254, 0.0],
        bones: {
          hips: [2, -24, 0], spine: [2, -14, 0], chest: [0, -14, 0], head: [0, 20, 0],
          'upperarml': [-13.0, -45.1, -30.8], 'lowerarml': [18.6, -52.6, 36.6], 'handl': [0, 0, 0],
          'upperarmr': [-3.2, 7.6, 45.6], 'lowerarmr': [-25.2, 79.8, 30.0], 'handr': [65.7, 18.9, -9.6],
          'upperlegl': [-19.2, -5.9, 42.0], 'lowerlegl': [22.8, -1.2, -49.8], 'footl': [-11.1, -0.8, -0.9],
          'upperlegr': [-43.5, 5.5, -14.8], 'lowerlegr': [46.6, 3.5, 12.8], 'footr': [-8.8, 26.1, 27.2],
        },
      },
      // 出手：猛轉回正，雙掌齊推正前，法杖跟住指前
      {
        t: 0.352,
        hipOffset: [0.0, -0.253, 0.0],
        bones: {
          hips: [6, 6, 0], spine: [6, 4, 0], chest: [8, 4, 0], head: [0, -4, 0],
          'upperarml': [24.2, -87.9, 25.1], 'lowerarml': [-0.0, 1.0, 4.6], 'handl': [0, 0, 0],
          'upperarmr': [13.7, 62.0, -22.5], 'lowerarmr': [0.1, 1.6, -5.7], 'handr': [-1.7, 14.9, 59.8],
          'upperlegl': [-40.3, -10.4, 30.3], 'lowerlegl': [40.2, -6.4, -31.4], 'footl': [-10.3, -16.2, -16.9],
          'upperlegr': [-33.7, 10.3, -36.9], 'lowerlegr': [33.7, 5.5, 40.6], 'footr': [-10.8, 9.8, 10.2],
        },
      },
      // 收勢：雙掌停前、慢慢起身
      {
        t: 0.6,
        hipOffset: [0.0, -0.154, 0.0],
        bones: {
          hips: [4, 2, 0], spine: [4, 2, 0], chest: [4, 2, 0], head: [0, 0, 0],
          'upperarml': [-5.3, -86.7, -5.6], 'lowerarml': [3.4, -11.5, 32.9], 'handl': [0, 0, 0],
          'upperarmr': [-4.5, 75.0, 5.8], 'lowerarmr': [2.2, 10.6, -23.4], 'handr': [1.9, 14.5, 48.8],
          'upperlegl': [-46.7, -4.2, 10.4], 'lowerlegl': [47.0, -2.5, -8.9], 'footl': [-7.6, -7.9, -8.2],
          'upperlegr': [33.2, -3.7, -11.2], 'lowerlegr': [-11.1, -1.0, 3.7], 'footr': [-32.3, 1.8, 1.9],
        },
      },
      // 垂手（同待機銜接）
      {
        t: 1.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
    ],
  },
];
