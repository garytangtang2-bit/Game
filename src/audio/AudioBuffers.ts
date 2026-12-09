import type { NoiseKind, ShaperCurve } from './types';

/**
 * 開局（第一次撳「開始遊戲」解鎖音訊時）一次過預生成全部噪聲 buffer、殘響 impulse 同失真曲線，
 * 之後每次播放只係重用，絕不即場生成（避免 Boss 首次出招卡頓）。
 */
export class AudioBuffers {
  readonly noise: Readonly<Record<NoiseKind, AudioBuffer>>;
  /** 夕陽浮空島大空間殘響（立體聲 3.2 秒） */
  readonly reverbIR: AudioBuffer;
  readonly curves: Readonly<Record<ShaperCurve, Float32Array<ArrayBuffer>>>;

  constructor(ctx: AudioContext) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.0);
    this.noise = {
      white: makeNoise(ctx, len, 'white'),
      pink: makeNoise(ctx, len, 'pink'),
      brown: makeNoise(ctx, len, 'brown'),
      crackle: makeNoise(ctx, len, 'crackle'),
    };
    this.reverbIR = makeImpulse(ctx, 3.2, 2.6);
    this.curves = {
      soft: makeCurve(2.4),
      crunch: makeCurve(9.0),
    };
  }
}

/** 產生 2 秒單聲道噪聲：白噪、粉紅噪（Paul Kellet 濾波）、啡噪（積分）、噼啪聲（稀疏衝擊） */
function makeNoise(ctx: AudioContext, len: number, kind: NoiseKind): AudioBuffer {
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  let crackEnv = 0;
  let crackSign = 1;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'white') {
      d[i] = w * 0.9;
    } else if (kind === 'pink') {
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.12;
      b6 = w * 0.115926;
    } else if (kind === 'brown') {
      // 積分白噪＋輕微漏電，得到低頻轟鳴底噪
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    } else {
      // 噼啪：隨機稀疏觸發短衝擊（火焰爆裂／碎石／電火花共用），每個衝擊 1–4 ms 指數衰減
      if (Math.random() < 0.0016) {
        crackEnv = 0.35 + Math.random() * 0.65;
        crackSign = Math.random() < 0.5 ? -1 : 1;
      }
      d[i] = crackEnv * crackSign * (0.6 + 0.4 * w);
      crackEnv *= 0.988;
      if (Math.random() < 0.08) crackSign = -crackSign;
    }
  }
  // 頭尾 64 樣本交叉淡化，循環播放時唔會有接駁爆音
  const fade = 64;
  for (let i = 0; i < fade; i++) {
    const a = i / fade;
    d[i] = (d[i] ?? 0) * a + (d[len - fade + i] ?? 0) * (1 - a);
  }
  return buf;
}

/**
 * 程序化殘響 impulse：
 * - 頭 80 ms 稀疏早期反射（石建築牆面）；
 * - 後段指數衰減噪聲，越後越暗（一階低通係數隨時間收窄），模擬戶外空氣吸收高頻。
 */
function makeImpulse(ctx: AudioContext, seconds: number, decayPow: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const tNorm = i / len;
      const env = Math.pow(1 - tNorm, decayPow);
      const w = Math.random() * 2 - 1;
      // 時間越後低通越強（0.9 → 0.18）
      const k = 0.9 - 0.72 * tNorm;
      lp += (w - lp) * k;
      d[i] = lp * env * 0.55;
    }
    // 早期反射：12 個隨機延遲脈衝
    for (let r = 0; r < 12; r++) {
      const idx = Math.floor(sr * (0.008 + Math.random() * 0.075));
      if (idx < len) d[idx] = (d[idx] ?? 0) + (Math.random() < 0.5 ? -1 : 1) * (0.5 - r * 0.03);
    }
  }
  return buf;
}

/** tanh 軟削波曲線：drive 越大越接近硬失真 */
function makeCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const c = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * drive) / norm;
  }
  return c;
}
