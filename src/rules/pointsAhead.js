import { isActive, updatePlayer, outByWrong, FINISH_WON, FINISH_OUT } from './helpers.js';

// 勝ち負けの決まっていない人を点の順に並べ、隣どうしの点差が gap 以上の所に線を引く。
// 線より上の人数が残りの勝ち抜け枠以下ならその人たちが勝ち抜け、多ければ線より下の人が失格。
// 決まるたびに並べ直し、線が無くなるまで続ける。残りの人数が枠以下なら全員が勝ち抜け
export function settleLines(players, params) {
  let next = players;
  for (;;) {
    const won = next.filter((p) => p.finish === FINISH_WON).length;
    const slots = params.winners - won;
    const alive = next.filter(isActive).sort((a, b) => b.score - a.score);
    if (alive.length === 0) return next;
    if (slots <= 0) {
      const ids = new Set(alive.map((p) => p.id));
      return next.map((p) => (ids.has(p.id) ? { ...p, finish: FINISH_OUT } : p));
    }
    if (alive.length <= slots) {
      const ids = new Set(alive.map((p) => p.id));
      return next.map((p) => (ids.has(p.id) ? { ...p, finish: FINISH_WON } : p));
    }
    const line = alive.findIndex((p, i) => i < alive.length - 1 && p.score - alive[i + 1].score >= params.gap);
    if (line < 0) return next;
    const above = alive.slice(0, line + 1);
    const below = alive.slice(line + 1);
    const ids = new Set((above.length <= slots ? above : below).map((p) => p.id));
    const finish = above.length <= slots ? FINISH_WON : FINISH_OUT;
    next = next.map((p) => (ids.has(p.id) ? { ...p, finish } : p));
  }
}

// 勝抜杯の準決勝のルール
export default {
  id: '3points-ahead',
  name: '3 points ahead',
  description: '○で+1。点の順で隣の人と3点差がついたら、そこに線を引きます。線より上の人数が勝ち抜け枠以下ならその人たちが勝ち抜け、多ければ線より下の人が失格です。✕を出すと、ほかに残っている人数と同じ問題数だけ休みます（休み中の人も数えます）。✕5回で失格です。',
  labels: { correct: '○', wrong: '✕' },
  usesQuestions: true,
  params: [
    { key: 'winners', label: '勝ち抜ける人数', default: 3, min: 1 },
    { key: 'gap', label: '線を引く点差', default: 3, min: 1 },
    { key: 'maxWrong', label: '失格の✕の数（0なら無し）', default: 5, min: 0 },
  ],
  answer(players, playerId, result, params, { question }) {
    if (result === 'correct') {
      return settleLines(updatePlayer(players, playerId, (p) => ({ score: p.score + 1, correct: p.correct + 1 })), params);
    }
    const others = players.filter((p) => isActive(p) && p.id !== playerId).length;
    const next = updatePlayer(players, playerId, (p) => ({ wrong: p.wrong + 1, restUntil: question + others }));
    return settleLines(outByWrong(next, params.maxWrong), params);
  },
  compare(a, b) {
    return b.score - a.score || a.wrong - b.wrong;
  },
  view(p, params) {
    return {
      kind: 'number',
      value: p.score,
      sub: `✕ ${p.wrong}${params.maxWrong > 0 ? ` / ${params.maxWrong}` : ''}`,
      summary: `${p.score} 点  ✕ ${p.wrong}`,
    };
  },
};
