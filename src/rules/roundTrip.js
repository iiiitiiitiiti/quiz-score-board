import { isActive, FINISH_OUT, FINISH_WON } from './helpers.js';

// 前半か後半か。後半に入ったら全員の stage を 1 にする（問題の数や履歴とは別に、状態として残すため）
const inSecondHalf = (players) => players.some((p) => p.stage === 1);

// 勝抜杯の決勝のルール。前半は点を積み、誰かが目標点に届いたら後半で相手の点を削る
export default {
  id: 'round-trip',
  name: 'round trip quiz',
  description: '前半は○で自分が+1、✕でほかの人がそれぞれ+1。誰かが後半に入る点（はじめは13点）に届いたら、その点のまま後半に入ります。後半は○でほかの人がそれぞれ−1、✕で自分が−1。0点になった人は失格です。失格が1人出たあとの✕は点が動きません。最後に残った人の優勝です。',
  labels: { correct: '○', wrong: '✕' },
  params: [{ key: 'target', label: '後半に入る点', default: 13, min: 1 }],
  answer(players, playerId, result, params, ctx) {
    return this.answerAll(players, { [playerId]: result }, params, ctx);
  },
  // marks は { [id]: 'correct' | 'wrong' }。○の組・✕の組をそれぞれ1回と数える
  answerAll(players, marks, params) {
    const has = (mark) => players.some((p) => marks[p.id] === mark);
    let next;
    if (!inSecondHalf(players)) {
      const anyWrong = has('wrong');
      next = players.map((p) => {
        if (marks[p.id] === 'wrong') return { ...p, wrong: p.wrong + 1 };
        const own = marks[p.id] === 'correct' ? 1 : 0;
        const plus = own + (anyWrong && isActive(p) ? 1 : 0);
        return plus > 0 ? { ...p, score: p.score + plus, correct: p.correct + own } : p;
      });
      if (!next.some((p) => isActive(p) && p.score >= params.target)) return next;
      next = next.map((p) => ({ ...p, stage: 1 }));
    } else {
      const someoneOut = players.some((p) => p.finish === FINISH_OUT);
      const anyCorrect = has('correct');
      next = players.map((p) => {
        const mark = marks[p.id];
        if (mark === 'correct') return { ...p, correct: p.correct + 1 };
        const minus = (anyCorrect && isActive(p) ? 1 : 0) + (mark === 'wrong' && !someoneOut ? 1 : 0);
        return { ...p, score: Math.max(p.score - minus, 0), wrong: p.wrong + (mark === 'wrong' ? 1 : 0) };
      });
    }
    // 後半は0点で失格。2人以上いて残りが1人になったら、その人の優勝
    next = next.map((p) => (isActive(p) && p.score <= 0 ? { ...p, finish: FINISH_OUT } : p));
    const alive = next.filter(isActive);
    if (next.length >= 2 && alive.length === 1) {
      next = next.map((p) => (p.id === alive[0].id ? { ...p, finish: FINISH_WON } : p));
    }
    return next;
  },
  compare(a, b) {
    return b.score - a.score;
  },
  // 前半か後半かは全員同じなので、カードには書かず得点板の上に1回だけ出す
  boardNote(players, params) {
    return inSecondHalf(players) ? '後半' : `前半（${params.target}点で後半へ）`;
  },
  view(p) {
    return { kind: 'number', value: p.score, summary: `${p.score} 点` };
  },
};
