import { isActive, isResting, updatePlayer, outByWrong, FINISH_WON, FINISH_OUT } from './helpers.js';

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

// 次の1問で誰かが○を取ったら決まること。人ごとに { selfWin, otherWin, out } を返す
// selfWin: 自分の○で勝ち抜け／otherWin: ほかの人の○で勝ち抜け／out: 誰かの○で失格
// 答えられる人（勝ち負けが決まっていない・休み中でない・ロックしていない）の○を1人ずつ試す
export function nextCorrectFates(players, params, questionNo) {
  const fates = new Map(players.map((p) => [p.id, { selfWin: false, otherWin: false, out: false }]));
  const answerers = players.filter((p) => isActive(p) && !p.locked && (questionNo == null || !isResting(p, questionNo)));
  for (const a of answerers) {
    const after = settleLines(updatePlayer(players, a.id, (p) => ({ score: p.score + 1 })), params);
    for (const p of after) {
      const before = players.find((q) => q.id === p.id);
      if (!isActive(before) || p.finish === before.finish) continue;
      const f = fates.get(p.id);
      if (p.finish === FINISH_OUT) f.out = true;
      else if (p.id === a.id) f.selfWin = true;
      else f.otherWin = true;
    }
  }
  return fates;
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
  answer(players, playerId, result, params, ctx) {
    return this.answerAll(players, { [playerId]: result }, params, ctx);
  },
  // marks は { [id]: 'correct' | 'wrong' }。○の組・✕の組をそれぞれ1回と数える
  answerAll(players, marks, params, { question }) {
    const active = players.filter(isActive).length;
    const next = players.map((p) => {
      if (marks[p.id] === 'correct') return { ...p, score: p.score + 1, correct: p.correct + 1 };
      if (marks[p.id] === 'wrong') return { ...p, wrong: p.wrong + 1, restUntil: question + active - 1 };
      return p;
    });
    return settleLines(outByWrong(next, params.maxWrong), params);
  },
  compare(a, b) {
    return b.score - a.score || a.wrong - b.wrong;
  },
  view(p, params, players = [p], questionNo = null) {
    // 次の1問の○で勝ち抜け・失格が決まる人に札を付ける
    const badges = [];
    const fate = isActive(p) ? nextCorrectFates(players, params, questionNo).get(p.id) : null;
    if (fate?.selfWin) badges.push({ label: '○で勝ち抜け', tone: 'lamp' });
    else if (fate?.otherWin) badges.push({ label: '他の○で勝ち抜け', tone: 'lamp' });
    if (fate?.out) badges.push({ label: '失格の危機', tone: 'ng' });
    return {
      kind: 'number',
      value: p.score,
      sub: `✕ ${p.wrong}${params.maxWrong > 0 ? ` / ${params.maxWrong}` : ''}`,
      badges,
      summary: `${p.score} 点  ✕ ${p.wrong}`,
    };
  },
};
