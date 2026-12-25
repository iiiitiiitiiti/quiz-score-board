import { isActive, outByWrong, FINISH_WON } from './helpers.js';

// stage は越えた段階の数。今の段階は stage + 1 で、それを越えるには ○ が stage + 1 個要る
// 今の段階の ○ は score で持つ
export default {
  id: 'zaa',
  name: 'ザー',
  description: '1段目は○1つ、2段目は○2つ…で次の段階へ進みます。誰かが段階を越えると、ほかの人の今の段階の○は0に戻ります。最後の段階を越えたら勝ち抜けです。',
  labels: { correct: '○', wrong: '✕' },
  params: [
    { key: 'stages', label: '段階の数', default: 3, min: 1 },
    { key: 'maxWrong', label: '失格の誤答数（0なら無し）', default: 3, min: 0 },
  ],
  answer(players, playerId, result, params, ctx) {
    return this.answerAll(players, { [playerId]: result }, params, ctx);
  },
  // marks は { [id]: 'correct' | 'wrong' }。○の組・✕の組をそれぞれ1回と数える
  answerAll(players, marks, params) {
    const clears = (p) => marks[p.id] === 'correct' && p.score + 1 >= p.stage + 1;
    const anyClear = players.some(clears);
    const next = players.map((p) => {
      const mark = marks[p.id];
      if (mark === 'correct') {
        if (!clears(p)) return { ...p, score: p.score + 1, correct: p.correct + 1 };
        const stage = p.stage + 1;
        return { ...p, score: 0, stage, correct: p.correct + 1, finish: stage >= params.stages ? FINISH_WON : p.finish };
      }
      const q = mark === 'wrong' ? { ...p, wrong: p.wrong + 1 } : p;
      return anyClear && isActive(p) ? { ...q, score: 0 } : q;
    });
    return outByWrong(next, params.maxWrong);
  },
  compare(a, b) {
    return b.stage - a.stage || b.score - a.score || a.wrong - b.wrong;
  },
  view(p, params) {
    const text = p.stage >= params.stages
      ? `${params.stages}段 クリア`
      : `${p.stage + 1}段目 ○${p.score}/${p.stage + 1}`;
    return { kind: 'text', value: text, summary: text };
  },
};
