// 1番が決まったときの音（Web Audio）。AudioContext はモジュールで1つだけ持つ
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

export function playBuzz() {
  if (!audioReady()) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'square';
  osc.frequency.setValueAtTime(988, t);
  osc.frequency.setValueAtTime(1319, t + 0.09);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
  gain.gain.setValueAtTime(0.18, t + 0.3);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.42);
}
