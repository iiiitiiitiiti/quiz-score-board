// 早押しと正誤の音（Web Audio で合成する）。何をいつ鳴らすかは soundCue.js が決める。AudioContext はモジュールで1つだけ持つ
// ブラウザは操作のあとでないと音を出させないので、「スマホ早押し」や「音を有効にする」のクリックで起こす
let ctx = null;
const listeners = new Set();

function emit() {
  for (const fn of [...listeners]) fn();
}

export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      ctx.addEventListener?.('statechange', emit);
    }
    if (ctx.state === 'suspended') ctx.resume().then(emit, () => {});
  } catch {
    // 音が出せなくても早押しは使える
  }
  emit();
}

// running なら鳴らせる。それ以外は帯に「音を有効にする」を出す
export function audioReady() {
  return ctx?.state === 'running';
}

export function subscribeAudio(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// 鐘のように響かせる倍音 [基音の何倍か, 大きさ]
const BELL = [[1, 1], [2, 0.35], [3, 0.12], [4.2, 0.06]];
const BUZZER = [[1, 1], [1.06, 0.7]];

// 1つの音。hold まで同じ大きさで伸ばし、dur までに消える
function tone(out, t, { freq, dur, gain, hold = 0, type = 'sine', partials = BELL }) {
  for (const [ratio, level] of partials) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq * ratio;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * level, t + 0.004);
    if (hold) g.gain.setValueAtTime(gain * level, t + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}

// ボタンが押し込まれる「カチッ」。20ミリ秒の雑音をすぐ消す
function click(out, t) {
  const n = Math.floor(ctx.sampleRate * 0.02);
  const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 4;
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const g = ctx.createGain();
  src.buffer = buffer;
  filter.type = 'bandpass';
  filter.frequency.value = 2500;
  filter.Q.value = 0.8;
  g.gain.value = 0.5;
  src.connect(filter).connect(g).connect(out);
  src.start(t);
}

const SOUNDS = {
  // カチッ・ポーン（1番が決まった）
  buzz(t) {
    click(ctx.destination, t);
    tone(ctx.destination, t + 0.005, { freq: 1047, dur: 0.9, gain: 0.32 });
  },
  // ピンポンピンポン（○）
  correct(t) {
    for (const [at, freq, dur] of [[0, 1319, 0.3], [0.13, 1047, 0.3], [0.3, 1319, 0.3], [0.43, 1047, 0.8]]) {
      tone(ctx.destination, t + at, { freq, dur, gain: 0.28 });
    }
  },
  // ブッブー（✕）。高い成分を削って、耳に刺さらない音にする
  wrong(t) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1400;
    filter.connect(ctx.destination);
    for (const [at, dur] of [[0, 0.14], [0.19, 0.55]]) {
      tone(filter, t + at, { freq: 131, dur, hold: dur - 0.04, gain: 0.24, type: 'sawtooth', partials: BUZZER });
    }
  },
};

export function playSound(name) {
  if (audioReady()) SOUNDS[name]?.(ctx.currentTime);
}
