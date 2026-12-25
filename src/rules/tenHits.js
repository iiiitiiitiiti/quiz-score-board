import { finishWhere, isActive, FINISH_WON } from './helpers.js';

// ほかの人が○を取るとその人の連答は0に戻る（✕やスルーでは戻らない）。
// 連答を持てるのは1人だけ。ただしボード解答で同時に○を取った人は、それぞれ連答が伸びる
export default {
  id: '10hits',
  name: '10hits Combo',
  description: '続けて○を取ると連答が伸び、連答2で+1・3で+2・4で+3点。連答5か10点で勝ち抜けです。✕で連答が0に戻り、1回目は1問・2回目は2問と休みが増えます。',
  labels: { correct: '○', wrong: '✕' },
  usesQuestions: true,
  params: [
    { key: 'target', label: '勝ち抜け点', default: 10, min: 1 },
    { key: 'winStreak', label: '勝ち抜けの連答数', default: 5, min: 2 },
  ],
  answer(players, playerId, result, params, ctx) {
    return this.answerAll(players, { [playerId]: result }, params, ctx);
  },
  // marks は { [id]: 'correct' | 'wrong' }。○の組・✕の組をそれぞれ1回と数える
  answerAll(players, marks, params, { question }) {
    const anyCorrect = players.some((p) => marks[p.id] === 'correct');
    const next = players.map((p) => {
      const mark = marks[p.id];
      if (mark === 'correct') {
        const streak = p.streak + 1;
        return { ...p, streak, score: p.score + streak - 1, correct: p.correct + 1 };
      }
      if (mark === 'wrong') {
        const wrong = p.wrong + 1;
        return { ...p, wrong, streak: 0, restUntil: question + wrong };
      }
      return anyCorrect && p.streak > 0 ? { ...p, streak: 0 } : p;
    });
    return finishWhere(
      next,
      FINISH_WON,
      (p) => marks[p.id] === 'correct' && (p.streak >= params.winStreak || p.score >= params.target)
    );
  },
  compare(a, b) {
    return b.score - a.score || b.streak - a.streak;
  },
  view(p) {
    // 休みは誤答のたびに1問ずつ増えて人ごとに違うので、次に誤答したら休む問題の数も出す
    const sub = isActive(p) ? `連答 ${p.streak}・誤答で${p.wrong + 1}休` : `連答 ${p.streak}`;
    return { kind: 'number', value: p.score, sub, summary: `${p.score} 点` };
  },
};
