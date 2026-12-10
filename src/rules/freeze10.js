import { updatePlayer, finishWhere, isActive, FINISH_WON } from './helpers.js';

// abc の 2R のルールの1つ。○10個で勝ち抜け。✕はそのたびに休みが増え、失格は無い
export default {
  id: 'freeze10',
  name: 'Freeze10',
  description: '○が10個そろったら勝ち抜けです。✕を出すと、1回目は1問・2回目は2問と、それまでの✕の数だけ休みます。失格はありません。',
  labels: { correct: '○', wrong: '✕' },
  usesQuestions: true,
  params: [{ key: 'target', label: '勝ち抜けの○の数', default: 10, min: 1 }],
  answer(players, playerId, result, params, { question }) {
    if (result === 'correct') {
      const next = updatePlayer(players, playerId, (p) => ({ correct: p.correct + 1 }));
      return finishWhere(next, FINISH_WON, (p) => p.id === playerId && p.correct >= params.target);
    }
    return updatePlayer(players, playerId, (p) => ({ wrong: p.wrong + 1, restUntil: question + p.wrong + 1 }));
  },
  compare(a, b) {
    return b.correct - a.correct || a.wrong - b.wrong;
  },
  view(p, params) {
    return {
      kind: 'circle',
      correct: p.correct,
      wrong: p.wrong,
      correctMax: params.target,
      wrongMax: null,
      // ✕の数で人ごとに違うので、次に誤答したら休む問題の数をカードに出す。勝ち抜けた人には出さない
      sub: isActive(p) ? `誤答で ${p.wrong + 1}問休み` : null,
      summary: `○ ${p.correct}  ✕ ${p.wrong}`,
    };
  },
};
