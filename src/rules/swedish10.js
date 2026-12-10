import { updatePlayer, finishWhere, outByWrong, isActive, FINISH_WON } from './helpers.js';

// ✕を出したときに付く✕の数。○が0個なら1つ、1〜2個なら2つ、3〜5個なら3つ、6個以上なら4つ
export function swedishPenalty(correct) {
  if (correct <= 0) return 1;
  if (correct <= 2) return 2;
  if (correct <= 5) return 3;
  return 4;
}

// abc の 2R のルールの1つ。○を積むほど✕が重くなる
export default {
  id: 'swedish10',
  name: 'Swedish10',
  description: '○が10個そろったら勝ち抜け、✕が10個たまったら失格です。✕を出すと、そのときの○の数で付く✕の数が変わります（○0個なら1つ、1〜2個なら2つ、3〜5個なら3つ、6個以上なら4つ）。',
  labels: { correct: '○', wrong: '✕' },
  params: [
    { key: 'target', label: '勝ち抜けの○の数', default: 10, min: 1 },
    { key: 'maxWrong', label: '失格の✕の数', default: 10, min: 1 },
  ],
  answer(players, playerId, result, params) {
    if (result === 'correct') {
      const next = updatePlayer(players, playerId, (p) => ({ correct: p.correct + 1 }));
      return finishWhere(next, FINISH_WON, (p) => p.id === playerId && p.correct >= params.target);
    }
    const next = updatePlayer(players, playerId, (p) => ({ wrong: p.wrong + swedishPenalty(p.correct) }));
    return outByWrong(next, params.maxWrong);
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
      wrongMax: params.maxWrong,
      // ○の数で人ごとに違うので、次に誤答したら付く✕の数をカードに出す。勝ち抜け・失格した人には出さない
      sub: isActive(p) ? `誤答で ✕+${swedishPenalty(p.correct)}` : null,
      summary: `○ ${p.correct}  ✕ ${p.wrong}`,
    };
  },
};
