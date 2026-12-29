export type SeId =
  | 'click'
  | 'phase'
  | 'draw'
  | 'shuffle'
  | 'play'
  | 'stage'
  | 'set'
  | 'attack'
  | 'ko'
  | 'block'
  | 'colorCall'
  | 'spCall'
  | 'callMiss'
  | 'trigger'
  | 'effect'
  | 'buff'
  | 'debuff'
  | 'reveal'
  | 'turnStart'
  | 'turnEnemy'
  | 'victory'
  | 'defeat'
  | 'error';

interface MasterBus {
  dry: GainNode;
  wet: GainNode;
  noiseBuffer: AudioBuffer;
}

const busMap = new WeakMap<AudioContext, MasterBus>();

/**
 * 共通のノイズバッファ（2秒）を生成
 */
function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2.0);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

/**
 * プロシージャル・ステレオリバーブ用インパルス応答（短いルーム〜ホール感）
 */
function createReverbIR(ctx: AudioContext, duration = 0.85, decay = 3.2): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // 指数減衰 + 初期反射の軽いブースト
      const env = Math.pow(1 - t, decay) * (i < sampleRate * 0.02 ? 0.8 : 1.0);
      const white = Math.random() * 2 - 1;
      // 高域を少しずつ丸めるワンポールLPF
      lp = lp * 0.55 + white * 0.45;
      data[i] = lp * env * 0.65;
    }
  }
  return buffer;
}

/**
 * AudioContext ごとにコンプレッサー＆ステレオリバーブのマスターバスを構築
 */
function getMasterBus(ctx: AudioContext): MasterBus {
  let bus = busMap.get(ctx);
  if (bus) return bus;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-14, ctx.currentTime);
  compressor.knee.setValueAtTime(18, ctx.currentTime);
  compressor.ratio.setValueAtTime(4, ctx.currentTime);
  compressor.attack.setValueAtTime(0.003, ctx.currentTime);
  compressor.release.setValueAtTime(0.12, ctx.currentTime);
  compressor.connect(ctx.destination);

  const dry = ctx.createGain();
  dry.gain.setValueAtTime(1.0, ctx.currentTime);
  dry.connect(compressor);

  const convolver = ctx.createConvolver();
  convolver.buffer = createReverbIR(ctx, 0.85, 3.0);

  const wetFilter = ctx.createBiquadFilter();
  wetFilter.type = 'lowpass';
  wetFilter.frequency.setValueAtTime(5200, ctx.currentTime);

  const wet = ctx.createGain();
  wet.gain.setValueAtTime(0.42, ctx.currentTime);

  wet.connect(convolver);
  convolver.connect(wetFilter);
  wetFilter.connect(compressor);

  const noiseBuffer = createNoiseBuffer(ctx);
  bus = { dry, wet, noiseBuffer };
  busMap.set(ctx, bus);
  return bus;
}

function jitter(base: number, ratio = 0.03): number {
  return base * (1 + (Math.random() * 2 - 1) * ratio);
}

/**
 * 場面に応じたリッチなプロシージャルSEを再生する
 */
export function playProceduralSe(ctx: AudioContext, id: SeId, volume: number): void {
  const v = Math.max(0, Math.min(1, volume));
  if (v <= 0.001) return;

  const bus = getMasterBus(ctx);
  const now = ctx.currentTime + 0.005;

  // 出力先（dry + 任意のreverb send）を作るヘルパー
  const makeOut = (reverbSend = 0.25): GainNode => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(1, now);
    g.connect(bus.dry);
    if (reverbSend > 0.001) {
      const send = ctx.createGain();
      send.gain.setValueAtTime(reverbSend, now);
      g.connect(send);
      send.connect(bus.wet);
    }
    return g;
  };

  // フィルタ付きオシレーター
  const tone = (opts: {
    freqStart: number;
    freqEnd?: number;
    duration: number;
    type?: OscillatorType;
    delay?: number;
    attack?: number;
    gain?: number;
    detune?: number;
    filterType?: BiquadFilterType;
    filterFreqStart?: number;
    filterFreqEnd?: number;
    filterQ?: number;
    reverb?: number;
  }) => {
    const t0 = now + (opts.delay ?? 0);
    const dur = Math.max(0.015, opts.duration);
    const atk = Math.min(opts.attack ?? 0.006, dur * 0.45);
    const peak = Math.max(0.0002, v * (opts.gain ?? 0.35));

    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), t0);
    if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), t0 + dur);
    }
    if (opts.detune) {
      osc.detune.setValueAtTime(opts.detune, t0);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + atk);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const out = makeOut(opts.reverb ?? 0.2);

    if (opts.filterFreqStart !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = opts.filterType ?? 'lowpass';
      filter.frequency.setValueAtTime(opts.filterFreqStart, t0);
      if (opts.filterFreqEnd !== undefined && opts.filterFreqEnd !== opts.filterFreqStart) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(30, opts.filterFreqEnd),
          t0 + dur,
        );
      }
      if (opts.filterQ !== undefined) {
        filter.Q.setValueAtTime(opts.filterQ, t0);
      }
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(out);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  };

  // FMベル・金属・クリスタル音
  const fmTone = (opts: {
    carrier: number;
    modRatio: number;
    modIndex: number;
    duration: number;
    delay?: number;
    attack?: number;
    gain?: number;
    reverb?: number;
  }) => {
    const t0 = now + (opts.delay ?? 0);
    const dur = Math.max(0.02, opts.duration);
    const atk = Math.min(opts.attack ?? 0.004, dur * 0.4);
    const peak = Math.max(0.0002, v * (opts.gain ?? 0.3));

    const mod = ctx.createOscillator();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(opts.carrier * opts.modRatio, t0);

    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(opts.carrier * opts.modIndex, t0);
    modGain.gain.exponentialRampToValueAtTime(0.5, t0 + dur * 0.85);

    const car = ctx.createOscillator();
    car.type = 'sine';
    car.frequency.setValueAtTime(opts.carrier, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + atk);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    mod.connect(modGain);
    modGain.connect(car.frequency);
    car.connect(env);
    env.connect(makeOut(opts.reverb ?? 0.35));

    mod.start(t0);
    car.start(t0);
    mod.stop(t0 + dur + 0.03);
    car.stop(t0 + dur + 0.03);
  };

  // フィルタスウィープ付きノイズ（紙・風切り・打撃・スパークル）
  const noise = (opts: {
    duration: number;
    delay?: number;
    attack?: number;
    gain?: number;
    filterType?: BiquadFilterType;
    freqStart: number;
    freqEnd?: number;
    Q?: number;
    reverb?: number;
  }) => {
    const t0 = now + (opts.delay ?? 0);
    const dur = Math.max(0.01, opts.duration);
    const atk = Math.min(opts.attack ?? 0.005, dur * 0.45);
    const peak = Math.max(0.0002, v * (opts.gain ?? 0.3));

    const src = ctx.createBufferSource();
    src.buffer = bus.noiseBuffer;
    // ランダムなオフセットから再生して毎回微妙に質感を自然化
    const maxOffset = Math.max(0, bus.noiseBuffer.duration - dur - 0.05);
    const offset = Math.random() * maxOffset;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType ?? 'bandpass';
    filter.frequency.setValueAtTime(opts.freqStart, t0);
    if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.freqEnd), t0 + dur);
    }
    filter.Q.setValueAtTime(opts.Q ?? 1.2, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + atk);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(env);
    env.connect(makeOut(opts.reverb ?? 0.12));

    src.start(t0, offset, dur + 0.02);
  };

  // キラキラしたクリスタル和音（単音ベル）
  const crystal = (freq: number, delay: number, dur = 0.28, gain = 0.22, reverb = 0.5) => {
    tone({
      freqStart: freq,
      duration: dur,
      type: 'sine',
      delay,
      attack: 0.004,
      gain,
      reverb,
    });
    tone({
      freqStart: freq * 2,
      duration: dur * 0.65,
      type: 'triangle',
      delay,
      attack: 0.003,
      gain: gain * 0.38,
      reverb: reverb * 1.1,
    });
    tone({
      freqStart: freq * 3,
      duration: dur * 0.32,
      type: 'sine',
      delay: delay + 0.005,
      attack: 0.002,
      gain: gain * 0.16,
      reverb: reverb * 1.2,
    });
  };

  // 暖かいシンセブラス/パッド和音（2本デチューン + LPFエンベロープ）
  const warmChordNote = (
    freq: number,
    delay: number,
    dur: number,
    gain = 0.16,
    reverb = 0.45,
  ) => {
    for (const detune of [-7, 7]) {
      tone({
        freqStart: freq,
        duration: dur,
        type: 'sawtooth',
        delay,
        attack: 0.018,
        gain: gain * 0.5,
        detune,
        filterType: 'lowpass',
        filterFreqStart: freq * 5.5,
        filterFreqEnd: freq * 1.8,
        filterQ: 1.0,
        reverb,
      });
    }
  };

  switch (id) {
    // 1. UIタップ：モダンで心地よい木琴・ガラス系の短い「コツッ」
    case 'click': {
      const f = jitter(920, 0.04);
      tone({
        freqStart: f,
        freqEnd: f * 0.72,
        duration: 0.042,
        type: 'sine',
        attack: 0.002,
        gain: 0.24,
        reverb: 0.12,
      });
      noise({
        duration: 0.018,
        attack: 0.001,
        gain: 0.12,
        filterType: 'bandpass',
        freqStart: 3200,
        Q: 2.5,
        reverb: 0.05,
      });
      break;
    }

    // 2. フェイズ移行：軽快なスライド＋クリアなチャイム
    case 'phase': {
      noise({
        duration: 0.08,
        attack: 0.01,
        gain: 0.16,
        filterType: 'bandpass',
        freqStart: 1400,
        freqEnd: 4200,
        Q: 2.0,
        reverb: 0.2,
      });
      crystal(jitter(659.25, 0.015), 0.01, 0.16, 0.18, 0.35);
      crystal(jitter(987.77, 0.015), 0.055, 0.22, 0.2, 0.4);
      break;
    }

    // 3. カードドロー：山札からシュッと引くリアルな紙の擦れ音
    case 'draw': {
      // 紙が滑るメインの擦れ音（高域へスウィープして抜ける）
      noise({
        duration: 0.11,
        attack: 0.012,
        gain: 0.42,
        filterType: 'bandpass',
        freqStart: jitter(1800, 0.08),
        freqEnd: jitter(5400, 0.08),
        Q: 1.4,
        reverb: 0.1,
      });
      // 指先からカードが離れる「パッ」という軽いエッジ音
      noise({
        duration: 0.032,
        delay: 0.072,
        attack: 0.002,
        gain: 0.28,
        filterType: 'highpass',
        freqStart: 2800,
        Q: 0.9,
        reverb: 0.08,
      });
      // かすかなカードボディの反響
      tone({
        freqStart: jitter(340, 0.05),
        freqEnd: 520,
        duration: 0.065,
        type: 'triangle',
        delay: 0.02,
        attack: 0.008,
        gain: 0.09,
        reverb: 0.08,
      });
      break;
    }

    // 4. シャッフル・マリガン：パラパラッと複数枚切る連続フリック
    case 'shuffle': {
      const steps = 6;
      for (let i = 0; i < steps; i++) {
        const d = i * 0.036 + Math.random() * 0.008;
        noise({
          duration: 0.042,
          delay: d,
          attack: 0.003,
          gain: 0.28 - i * 0.02,
          filterType: 'bandpass',
          freqStart: jitter(2200 + i * 260, 0.1),
          freqEnd: jitter(4200, 0.1),
          Q: 1.8,
          reverb: 0.1,
        });
      }
      // 最後に束を揃える軽い「トン」
      tone({
        freqStart: 190,
        freqEnd: 95,
        duration: 0.06,
        type: 'sine',
        delay: steps * 0.036 + 0.02,
        attack: 0.003,
        gain: 0.22,
        reverb: 0.12,
      });
      break;
    }

    // 5. ライバー登場：テーブルに「パシッ！」と置く物理スナップ＋華やかな登場音
    case 'play': {
      // テーブル着地の低域ボディ
      tone({
        freqStart: jitter(210, 0.04),
        freqEnd: 72,
        duration: 0.085,
        type: 'sine',
        attack: 0.002,
        gain: 0.45,
        reverb: 0.14,
      });
      // カードを置く「パシッ」スナップノイズ
      noise({
        duration: 0.048,
        attack: 0.002,
        gain: 0.42,
        filterType: 'bandpass',
        freqStart: 1900,
        freqEnd: 900,
        Q: 1.1,
        reverb: 0.15,
      });
      // 登場の華やかさ（明るいメジャー5度シマー）
      crystal(523.25, 0.02, 0.2, 0.18, 0.35); // C5
      crystal(783.99, 0.055, 0.26, 0.22, 0.45); // G5
      break;
    }

    // 6. ステージ設置・イベント発動：空間が広がるようなスウィープ＋ベル和音
    case 'stage': {
      noise({
        duration: 0.24,
        attack: 0.04,
        gain: 0.22,
        filterType: 'bandpass',
        freqStart: 700,
        freqEnd: 4600,
        Q: 2.2,
        reverb: 0.45,
      });
      tone({
        freqStart: 261.63,
        duration: 0.36,
        type: 'triangle',
        delay: 0.02,
        attack: 0.02,
        gain: 0.22,
        reverb: 0.5,
      });
      crystal(523.25, 0.03, 0.3, 0.18, 0.55); // C5
      crystal(659.25, 0.08, 0.32, 0.19, 0.55); // E5
      crystal(987.77, 0.13, 0.38, 0.22, 0.65); // B5
      break;
    }

    // 7. セットエリアに裏向き配置：落ち着いた「スッ…トン」
    case 'set': {
      // スライド音
      noise({
        duration: 0.07,
        attack: 0.008,
        gain: 0.24,
        filterType: 'bandpass',
        freqStart: 2400,
        freqEnd: 1100,
        Q: 1.6,
        reverb: 0.1,
      });
      // 控えめな着地タップ
      tone({
        freqStart: 240,
        freqEnd: 115,
        duration: 0.075,
        type: 'triangle',
        delay: 0.045,
        attack: 0.003,
        gain: 0.3,
        reverb: 0.15,
      });
      // ミステリアスな裏向きニュアンス
      tone({
        freqStart: 440,
        freqEnd: 392,
        duration: 0.11,
        type: 'sine',
        delay: 0.05,
        attack: 0.005,
        gain: 0.12,
        reverb: 0.25,
      });
      break;
    }

    // 8. アタック宣言：鋭い風切り音＋重厚な打撃インパクト
    case 'attack': {
      // 斬撃・突進の風切りスウィープ（シュッ！）
      noise({
        duration: 0.09,
        attack: 0.008,
        gain: 0.38,
        filterType: 'bandpass',
        freqStart: 3800,
        freqEnd: 700,
        Q: 1.5,
        reverb: 0.18,
      });
      // 重低音パンチ（ドン！）
      tone({
        freqStart: 175,
        freqEnd: 42,
        duration: 0.16,
        delay: 0.035,
        type: 'sine',
        attack: 0.002,
        gain: 0.65,
        reverb: 0.2,
      });
      // 中域の噛みつき（バシッ！）
      tone({
        freqStart: 360,
        freqEnd: 95,
        duration: 0.11,
        delay: 0.035,
        type: 'sawtooth',
        attack: 0.002,
        gain: 0.28,
        filterType: 'lowpass',
        filterFreqStart: 2200,
        filterFreqEnd: 280,
        filterQ: 2.0,
        reverb: 0.22,
      });
      // インパクトのクラックノイズ
      noise({
        duration: 0.075,
        delay: 0.035,
        attack: 0.002,
        gain: 0.5,
        filterType: 'lowpass',
        freqStart: 2800,
        freqEnd: 450,
        Q: 0.8,
        reverb: 0.22,
      });
      break;
    }

    // 9. 撃破・破壊（KO）：重めのヒット＋クリスタルが砕け散るブレイク音
    case 'ko': {
      // ズドン！という深いサブベース
      tone({
        freqStart: 150,
        freqEnd: 34,
        duration: 0.26,
        type: 'sine',
        attack: 0.002,
        gain: 0.7,
        reverb: 0.32,
      });
      // 破壊の衝撃ノイズ
      noise({
        duration: 0.18,
        attack: 0.002,
        gain: 0.52,
        filterType: 'bandpass',
        freqStart: 1800,
        freqEnd: 320,
        Q: 0.9,
        reverb: 0.35,
      });
      // 砕け散るガラス・クリスタル片（非整数FMの連続粒）
      const shards = [1680, 2340, 1920, 2890, 3420];
      shards.forEach((f, idx) => {
        fmTone({
          carrier: jitter(f, 0.08),
          modRatio: 2.71,
          modIndex: 1.8,
          duration: 0.12 + idx * 0.025,
          delay: 0.025 + idx * 0.024,
          attack: 0.002,
          gain: 0.16 - idx * 0.015,
          reverb: 0.55,
        });
      });
      break;
    }

    // 10. ブロック・ガード・攻撃中止：エネルギーシールド/金属の「ガキィン！」
    case 'block': {
      // 硬質な金属インパクト（FM合成）
      fmTone({
        carrier: 740,
        modRatio: 2.41,
        modIndex: 2.6,
        duration: 0.22,
        attack: 0.002,
        gain: 0.34,
        reverb: 0.42,
      });
      fmTone({
        carrier: 1180,
        modRatio: 1.62,
        modIndex: 1.9,
        duration: 0.28,
        delay: 0.012,
        attack: 0.002,
        gain: 0.26,
        reverb: 0.5,
      });
      // シールドの低域受け止め
      tone({
        freqStart: 220,
        freqEnd: 110,
        duration: 0.09,
        type: 'triangle',
        attack: 0.002,
        gain: 0.36,
        reverb: 0.18,
      });
      // 弾く火花ノイズ
      noise({
        duration: 0.06,
        attack: 0.002,
        gain: 0.32,
        filterType: 'highpass',
        freqStart: 3200,
        reverb: 0.25,
      });
      break;
    }

    // 11. カラーコール成功：7色に輝くメジャー9thクリスタルアルペジオ＋スパークル！
    case 'colorCall': {
      // 虹色に駆け上がる音階 (C5 - E5 - G5 - B5 - D6 - G6)
      const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
      notes.forEach((f, i) => {
        crystal(f, i * 0.048, 0.34 + i * 0.04, 0.19 + i * 0.012, 0.62);
      });
      // 暖かいベースコードの支え
      warmChordNote(261.63, 0.02, 0.48, 0.14, 0.5);
      warmChordNote(392.0, 0.06, 0.48, 0.13, 0.5);
      // キラキラのスパークル高域ノイズ
      noise({
        duration: 0.28,
        delay: 0.12,
        attack: 0.04,
        gain: 0.14,
        filterType: 'bandpass',
        freqStart: 5000,
        freqEnd: 8500,
        Q: 2.5,
        reverb: 0.65,
      });
      break;
    }

    // 12. SPコール成功：さらに豪華なレインボー・チャイムシャワー！
    case 'spCall': {
      // 立ち上がりスウェル
      noise({
        duration: 0.16,
        attack: 0.06,
        gain: 0.2,
        filterType: 'bandpass',
        freqStart: 1200,
        freqEnd: 6500,
        Q: 2.0,
        reverb: 0.5,
      });
      // 華やかな上昇アルペジオ (D5 - F#5 - A5 - C#6 - E6 - A6 - D7)
      const notes = [587.33, 739.99, 880.0, 1108.73, 1318.51, 1760.0, 2349.32];
      notes.forEach((f, i) => {
        crystal(f, 0.03 + i * 0.042, 0.38 + i * 0.05, 0.2 + i * 0.01, 0.7);
      });
      // 厚みのある和音支え
      warmChordNote(293.66, 0.04, 0.6, 0.16, 0.55);
      warmChordNote(440.0, 0.08, 0.58, 0.15, 0.55);
      warmChordNote(587.33, 0.12, 0.55, 0.14, 0.55);
      break;
    }

    // 13. カラーコール失敗・中止：肩透かし感のある柔らかい下降トーン
    case 'callMiss': {
      // ふわっと抜ける風音
      noise({
        duration: 0.16,
        attack: 0.01,
        gain: 0.2,
        filterType: 'bandpass',
        freqStart: 1800,
        freqEnd: 550,
        Q: 1.5,
        reverb: 0.25,
      });
      // 下降2音（不快すぎない柔らかい「シュン…」）
      tone({
        freqStart: 440,
        freqEnd: 349.23,
        duration: 0.15,
        type: 'triangle',
        attack: 0.008,
        gain: 0.24,
        filterType: 'lowpass',
        filterFreqStart: 1600,
        filterFreqEnd: 700,
        reverb: 0.3,
      });
      tone({
        freqStart: 329.63,
        freqEnd: 246.94,
        duration: 0.22,
        delay: 0.1,
        type: 'sine',
        attack: 0.01,
        gain: 0.24,
        reverb: 0.35,
      });
      break;
    }

    // 14. トリガー発動：サプライズ感のある「ッピキーン！」フラッシュ音
    case 'trigger': {
      // 急上昇スウェル
      noise({
        duration: 0.1,
        attack: 0.05,
        gain: 0.26,
        filterType: 'bandpass',
        freqStart: 900,
        freqEnd: 6200,
        Q: 2.2,
        reverb: 0.35,
      });
      // 鋭いフラッシュベル（オクターブ＋5度）
      fmTone({
        carrier: 1046.5,
        modRatio: 2.0,
        modIndex: 2.2,
        duration: 0.35,
        delay: 0.05,
        attack: 0.003,
        gain: 0.3,
        reverb: 0.6,
      });
      crystal(1567.98, 0.06, 0.38, 0.24, 0.65); // G6
      crystal(2093.0, 0.09, 0.42, 0.22, 0.7); // C7
      // 衝撃のアクセント
      tone({
        freqStart: 220,
        freqEnd: 85,
        duration: 0.12,
        delay: 0.05,
        type: 'sine',
        attack: 0.002,
        gain: 0.36,
        reverb: 0.25,
      });
      break;
    }

    // 15. スキル・効果発動：クリアなエネルギー展開＋キラキラ倍音
    case 'effect': {
      noise({
        duration: 0.14,
        attack: 0.02,
        gain: 0.18,
        filterType: 'bandpass',
        freqStart: 1200,
        freqEnd: 4800,
        Q: 2.4,
        reverb: 0.4,
      });
      crystal(587.33, 0.0, 0.22, 0.2, 0.45); // D5
      crystal(880.0, 0.05, 0.26, 0.22, 0.5); // A5
      crystal(1174.66, 0.1, 0.32, 0.2, 0.55); // D6
      break;
    }

    // 16. バフ・パワーアップ・タテ戻し：力強く上昇するコード＋シャキーン
    case 'buff': {
      tone({
        freqStart: 329.63,
        freqEnd: 659.25,
        duration: 0.22,
        type: 'sawtooth',
        attack: 0.015,
        gain: 0.16,
        filterType: 'lowpass',
        filterFreqStart: 800,
        filterFreqEnd: 4200,
        filterQ: 2.2,
        reverb: 0.4,
      });
      crystal(523.25, 0.02, 0.2, 0.18, 0.45);
      crystal(659.25, 0.065, 0.22, 0.2, 0.5);
      crystal(1046.5, 0.11, 0.32, 0.24, 0.6);
      break;
    }

    // 17. デバフ・パワーダウン・凍結：冷たく沈み込む下降フィルタ
    case 'debuff': {
      tone({
        freqStart: 520,
        freqEnd: 175,
        duration: 0.28,
        type: 'sawtooth',
        attack: 0.01,
        gain: 0.2,
        filterType: 'lowpass',
        filterFreqStart: 2400,
        filterFreqEnd: 260,
        filterQ: 3.0,
        reverb: 0.4,
      });
      // 冷たい金属の余韻（凍結・拘束感）
      fmTone({
        carrier: 920,
        modRatio: 1.414,
        modIndex: 2.0,
        duration: 0.24,
        delay: 0.03,
        attack: 0.005,
        gain: 0.15,
        reverb: 0.5,
      });
      noise({
        duration: 0.18,
        attack: 0.01,
        gain: 0.18,
        filterType: 'highpass',
        freqStart: 3600,
        reverb: 0.4,
      });
      break;
    }

    // 18. カード公開・確認：ペラッとめくる紙音＋控えめなキラッ
    case 'reveal': {
      noise({
        duration: 0.075,
        attack: 0.008,
        gain: 0.28,
        filterType: 'bandpass',
        freqStart: 2000,
        freqEnd: 4800,
        Q: 1.5,
        reverb: 0.15,
      });
      crystal(880, 0.03, 0.22, 0.15, 0.45);
      crystal(1318.51, 0.075, 0.26, 0.16, 0.5);
      break;
    }

    // 19. 自分のターン開始：爽やかでキレのあるモダンTCG風ジングル
    case 'turnStart': {
      // 軽いスナップ
      noise({
        duration: 0.055,
        attack: 0.003,
        gain: 0.24,
        filterType: 'bandpass',
        freqStart: 2400,
        freqEnd: 4500,
        Q: 1.6,
        reverb: 0.2,
      });
      // 爽やかな上昇モチーフ (G4 -> C5 -> E5 + G5)
      crystal(392.0, 0.0, 0.18, 0.2, 0.4);
      crystal(523.25, 0.065, 0.22, 0.22, 0.45);
      crystal(659.25, 0.13, 0.34, 0.22, 0.55);
      crystal(783.99, 0.13, 0.36, 0.18, 0.55);
      warmChordNote(261.63, 0.12, 0.36, 0.13, 0.45);
      break;
    }

    // 20. 相手のターン開始：少し落ち着いたクールな2音ジングル
    case 'turnEnemy': {
      noise({
        duration: 0.05,
        attack: 0.004,
        gain: 0.16,
        filterType: 'bandpass',
        freqStart: 1600,
        freqEnd: 900,
        Q: 1.5,
        reverb: 0.2,
      });
      crystal(440.0, 0.0, 0.2, 0.17, 0.4);
      crystal(329.63, 0.08, 0.28, 0.18, 0.45);
      tone({
        freqStart: 220.0,
        duration: 0.3,
        delay: 0.08,
        type: 'triangle',
        attack: 0.015,
        gain: 0.15,
        reverb: 0.35,
      });
      break;
    }

    // 21. 勝利ファンファーレ：ブラス和音＋ティンパニ＋キラキラアルペジオ！
    case 'victory': {
      // ティンパニ風の低音ロール〜ヒット
      tone({
        freqStart: 130.81,
        freqEnd: 110,
        duration: 0.22,
        delay: 0.0,
        type: 'sine',
        attack: 0.005,
        gain: 0.42,
        reverb: 0.4,
      });
      tone({
        freqStart: 130.81,
        freqEnd: 65.41,
        duration: 0.55,
        delay: 0.34,
        type: 'sine',
        attack: 0.005,
        gain: 0.55,
        reverb: 0.55,
      });

      // ファンファーレ旋律（ブラス＋クリスタル重ね）: C5 - E5 - G5 - C6!
      const melody = [
        { f: 523.25, d: 0.0, dur: 0.18 },
        { f: 659.25, d: 0.11, dur: 0.18 },
        { f: 783.99, d: 0.22, dur: 0.18 },
        { f: 1046.5, d: 0.34, dur: 0.72 },
      ];
      for (const m of melody) {
        warmChordNote(m.f, m.d, m.dur, 0.2, 0.55);
        crystal(m.f, m.d, m.dur + 0.12, 0.22, 0.65);
      }
      // 最後のCメジャー9th和音で華やかに締める
      warmChordNote(523.25, 0.34, 0.72, 0.15, 0.6);
      warmChordNote(659.25, 0.34, 0.72, 0.15, 0.6);
      warmChordNote(783.99, 0.34, 0.72, 0.15, 0.6);
      crystal(1318.51, 0.42, 0.55, 0.18, 0.7);
      crystal(1567.98, 0.48, 0.6, 0.18, 0.75);
      break;
    }

    // 22. 敗北：深みのある柔らかいマイナーコードの余韻
    case 'defeat': {
      // 下降する切ないフレーズ (E4 -> D4 -> C4 -> A3)
      const notes = [
        { f: 329.63, d: 0.0, dur: 0.26 },
        { f: 293.66, d: 0.2, dur: 0.26 },
        { f: 261.63, d: 0.4, dur: 0.3 },
        { f: 220.0, d: 0.62, dur: 0.72 },
      ];
      for (const n of notes) {
        tone({
          freqStart: n.f,
          duration: n.dur,
          delay: n.d,
          type: 'triangle',
          attack: 0.02,
          gain: 0.24,
          filterType: 'lowpass',
          filterFreqStart: 1400,
          filterFreqEnd: 480,
          reverb: 0.55,
        });
      }
      // 最後に静かなAマイナー和音
      warmChordNote(110.0, 0.62, 0.8, 0.14, 0.6);
      warmChordNote(261.63, 0.62, 0.75, 0.11, 0.6);
      warmChordNote(329.63, 0.62, 0.75, 0.1, 0.6);
      break;
    }

    // 23. エラー・操作不可：耳障りでない落ち着いた2連低音ダッド
    case 'error': {
      for (let i = 0; i < 2; i++) {
        tone({
          freqStart: 210 - i * 35,
          freqEnd: 165 - i * 30,
          duration: 0.095,
          delay: i * 0.105,
          type: 'triangle',
          attack: 0.005,
          gain: 0.3,
          filterType: 'lowpass',
          filterFreqStart: 750,
          filterFreqEnd: 320,
          reverb: 0.15,
        });
      }
      break;
    }
  }
}
