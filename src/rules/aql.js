import { updatePlayer, isActive, FINISH_NONE, FINISH_WON, FINISH_OUT } from './helpers.js';

// チーム戦。ここでの players は「枠」の一覧で、枠は teamId と members（名前の配列）を持つ
// 枠の点は score（1点から）、誤答の回数は wrong。wrong が2以上の枠は解答権が無い
const LOCK_WRONG = 2;

function groupByTeam(slots) {
  const teams = new Map();
  for (const s of slots) {
    if (!teams.has(s.teamId)) teams.set(s.teamId, []);
    teams.get(s.teamId).push(s);
  }
  return teams;
}

export function isSlotLocked(slot) {
  return slot.wrong >= LOCK_WRONG;
}

function product(slots) {
  return slots.reduce((n, s) => n * s.score, 1);
}

function finishTeam(slots, teamId, finish) {
  return slots.map((s) => (s.teamId === teamId ? { ...s, finish } : s));
}

// チームごとの得点と勝敗。枠の無いチームは試合に数えないので null
// over は問題数の上限に達したか。達したら得点の多いチームの勝ち、同点は引き分け
export function teamResults(teams, slots, over) {
  const groups = groupByTeam(slots);
  const decided = slots.some((s) => s.finish === FINISH_WON);
  const results = new Map();
  for (const { id } of teams) {
    const own = groups.get(id);
    results.set(id, own ? { score: product(own), result: own[0].finish } : { score: null, result: FINISH_NONE });
  }
  if (!over || decided) return results;

  const rest = [...results.values()].filter((r) => r.score != null && r.result !== FINISH_OUT);
  if (rest.length < 2) return results;
  const best = Math.max(...rest.map((r) => r.score));
  const top = rest.filter((r) => r.score === best);
  for (const r of top) r.result = top.length > 1 ? 'draw' : FINISH_WON;
  return results;
}

export default {
  id: 'aql',
  name: 'AQL',
  description: 'チーム戦です。枠の点は1点から始まり、○で+1、✕で1点に戻ります。枠の点をすべて掛けた値がチームのポイントで、先に勝利ポイントに達したチームの勝ちです。2回目の✕からはその枠が答えられなくなり、ほかのチームの誰かが✕になると✕1回の状態で復活します。全部の枠が答えられなくなったチームは敗退です。問題数の上限に達したらポイントの多いチームの勝ちで、同点は引き分けです。',
  labels: { correct: '○', wrong: '✕' },
  usesQuestions: true,
  usesTeams: true,
  params: [
    { key: 'slots', label: '1チームの枠の上限', default: 5, min: 1 },
    { key: 'members', label: '1枠の人数の上限', default: 2, min: 1 },
    { key: 'target', label: '勝利ポイント', default: 200, min: 2 },
    { key: 'limit', label: '問題数の上限（0なら無し）', default: 40, min: 0 },
  ],
  initialPlayer() {
    return { score: 1 };
  },
  // 勝ったチームが決まったら試合は終わり
  isDecided(slots) {
    return slots.some((s) => s.finish === FINISH_WON);
  },
  answer(slots, slotId, result, params) {
    const me = slots.find((s) => s.id === slotId);
    if (isSlotLocked(me)) return null;

    if (result === 'correct') {
      const next = updatePlayer(slots, slotId, (s) => ({ score: s.score + 1, correct: s.correct + 1 }));
      const score = product(next.filter((s) => s.teamId === me.teamId));
      return score >= params.target ? finishTeam(next, me.teamId, FINISH_WON) : next;
    }

    const next = slots.map((s) => {
      if (s.id === slotId) return { ...s, score: 1, wrong: s.wrong + 1 };
      // 敗退したチームは復活しない
      return s.teamId !== me.teamId && isActive(s) && isSlotLocked(s) ? { ...s, wrong: 1 } : s;
    });
    if (!next.every((s) => s.teamId !== me.teamId || isSlotLocked(s))) return next;

    const out = finishTeam(next, me.teamId, FINISH_OUT);
    const groups = groupByTeam(out);
    const alive = [...groups.keys()].filter((id) => isActive(groups.get(id)[0]));
    return groups.size >= 2 && alive.length === 1 ? finishTeam(out, alive[0], FINISH_WON) : out;
  },
  compare(a, b) {
    return b.score - a.score || a.wrong - b.wrong;
  },
  view(s) {
    return { kind: 'number', value: s.score, summary: `${s.score} 点` };
  },
};
