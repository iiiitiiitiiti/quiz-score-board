import { isActive, FINISH_OUT, FINISH_WON } from './helpers.js';

export default {
  id: 'survival',
  name: 'アタック風サバイバル',
  description: '○を取った人以外の全員が−1、✕は自分が−1。0点で失格し、最後の1人が勝ち抜けです。',
  labels: { correct: '○', wrong: '✕' },
  params: [{ key: 'life', label: '最初の持ち点', default: 20, min: 1 }],
  initialPlayer(params) {
    return { score: params.life };
  },
  answer(players, playerId, result, params, ctx) {
    return this.answerAll(players, { [playerId]: result }, params, ctx);
  },
  // marks は { [id]: 'correct' | 'wrong' }。○の組・✕の組をそれぞれ1回と数える
  answerAll(players, marks) {
    const anyCorrect = players.some((p) => marks[p.id] === 'correct');
    let next = players.map((p) => {
      const mark = marks[p.id];
      if (mark === 'correct') return { ...p, correct: p.correct + 1 };
      const minus = (anyCorrect && isActive(p) ? 1 : 0) + (mark === 'wrong' ? 1 : 0);
      if (minus === 0) return p;
      return { ...p, score: Math.max(p.score - minus, 0), wrong: p.wrong + (mark === 'wrong' ? 1 : 0) };
    });
    next = next.map((p) => (isActive(p) && p.score <= 0 ? { ...p, finish: FINISH_OUT } : p));
    // 2人以上いて残りが1人になったら、その人が勝ち抜け
    const alive = next.filter(isActive);
    if (next.length >= 2 && alive.length === 1) {
      next = next.map((p) => (p.id === alive[0].id ? { ...p, finish: FINISH_WON } : p));
    }
    return next;
  },
  compare(a, b) {
    return b.score - a.score;
  },
  view(p) {
    return { kind: 'number', value: p.score, summary: `残り ${p.score} 点` };
  },
};
