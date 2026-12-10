import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appReducer, canEditTeams, teamLimitError } from '../src/store/reducer.js';
import { initialState } from '../src/store/initialState.js';
import { loadState, saveState } from '../src/store/persistence.js';
import { teamResults } from '../src/rules/aql.js';
import { isOver, normalizeRule } from '../src/rules/index.js';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
beforeEach(() => store.clear());

const act = (s, type, payload = {}) => appReducer(s, { type, payload });
const slot = (s, name) => s.slots.find((x) => x.members[0] === name);
const team = (s, name) => s.teams.find((x) => x.name === name);

// setup({ A: 2, B: 1 }) で A1・A2・B1 の枠を作る
function setup(sizes, params = {}) {
  let s = act(initialState, 'rule/set', { id: 'aql', params });
  for (const [name, n] of Object.entries(sizes)) {
    s = act(s, 'team/add', { name });
    for (let i = 1; i <= n; i += 1) s = act(s, 'slot/add', { teamId: team(s, name).id, name: `${name}${i}` });
  }
  return s;
}

// 'A1:o A1:x -' のように順に押す（- はスルー）
function press(s, moves) {
  return moves.split(' ').reduce((st, m) => {
    if (m === '-') return act(st, 'answer/record', { playerId: null, result: 'through' });
    const [name, mark] = m.split(':');
    return act(st, 'answer/record', { playerId: slot(st, name).id, result: mark === 'o' ? 'correct' : 'wrong' });
  }, s);
}

const result = (s, name) =>
  teamResults(s.teams, s.slots, isOver(s.rule, s.questionNo)).get(team(s, name).id);

test('既定値は公式どおり', () => {
  assert.deepEqual(normalizeRule({ id: 'aql' }).params, { slots: 5, members: 2, target: 200, limit: 40 });
});

test('枠は1点から始まり、チームの得点は枠の掛け算', () => {
  const s = press(setup({ A: 2, B: 2 }), 'A1:o A1:o A2:o');
  assert.equal(result(s, 'A').score, 6);
  assert.equal(result(s, 'B').score, 1);
  assert.equal(s.questionNo, 3);
});

test('1回目の✕は1点に戻るだけ。2回目から解答権を失う', () => {
  let s = press(setup({ A: 2, B: 2 }), 'A1:o A1:o A1:x');
  assert.equal(slot(s, 'A1').score, 1);
  s = press(s, 'A1:o');
  assert.equal(slot(s, 'A1').score, 2);
  s = press(s, 'A1:x');
  assert.equal(slot(s, 'A1').score, 1);
  assert.equal(press(s, 'A1:o'), s);
  assert.equal(press(s, 'A1:x'), s);
});

test('相手の✕1回で、失った枠が全部✕1回の状態で復活する。味方の✕では復活しない', () => {
  let s = press(setup({ A: 3, B: 2 }), 'A1:x A1:x A2:x A2:x A3:x');
  assert.deepEqual([slot(s, 'A1').wrong, slot(s, 'A2').wrong], [2, 2]);
  s = press(s, 'B1:x');
  assert.deepEqual([slot(s, 'A1').wrong, slot(s, 'A2').wrong, slot(s, 'A3').wrong], [1, 1, 1]);
  s = press(s, 'A1:x');
  assert.equal(press(s, 'A1:o'), s);
});

test('勝利ポイントに達したチームが勝ち、○✕もスルーも止まる', () => {
  const s = press(setup({ A: 2, B: 2 }, { target: 6 }), 'A1:o A1:o A2:o');
  assert.equal(result(s, 'A').result, 'won');
  assert.equal(press(s, 'B1:o'), s);
  assert.equal(press(s, '-'), s);
});

test('全部の枠が解答権を失うと敗退し、残り1チームなら勝ち', () => {
  const s = press(setup({ A: 2, B: 2 }), 'A1:x A1:x A2:x A2:x');
  assert.equal(result(s, 'A').result, 'out');
  assert.equal(result(s, 'B').result, 'won');
});

test('3チームでは敗退したチームは復活せず、残りで続く', () => {
  let s = press(setup({ A: 1, B: 1, C: 1 }), 'A1:x A1:x');
  assert.equal(result(s, 'A').result, 'out');
  assert.equal(result(s, 'B').result, 'none');
  s = press(s, 'B1:x');
  assert.equal(slot(s, 'A1').wrong, 2);
  s = press(s, 'B1:x');
  assert.equal(result(s, 'C').result, 'won');
});

test('枠が1つも無い間はスルーを受け付けない', () => {
  const s = setup({ A: 0 });
  assert.equal(press(s, '-'), s);
  assert.equal(canEditTeams(s), true);
});

test('枠の無いチームは相手に数えない', () => {
  const s = press(setup({ A: 1, B: 0 }), 'A1:x A1:x');
  assert.equal(result(s, 'A').result, 'out');
  assert.equal(result(s, 'B').score, null);
  assert.equal(result(s, 'B').result, 'none');
});

test('上限に達したら得点の多いチームの勝ち、同点は引き分け', () => {
  let s = press(setup({ A: 1, B: 1, C: 0 }, { limit: 2 }), 'A1:o -');
  assert.equal(result(s, 'A').result, 'won');
  assert.equal(result(s, 'B').result, 'none');
  assert.equal(press(s, 'B1:o'), s);
  s = press(setup({ A: 1, B: 1 }, { limit: 2 }), 'A1:o B1:o');
  assert.deepEqual([result(s, 'A').result, result(s, 'B').result], ['draw', 'draw']);
});

test('復活・敗退・スルーを undo / redo で戻せる', () => {
  const s0 = setup({ A: 2, B: 2 });
  const s = press(s0, 'B1:x B1:x A1:o - A1:x A2:x A2:x A1:x');
  let u = s;
  for (let i = 0; i < 8; i += 1) u = act(u, 'history/undo');
  assert.deepEqual(u.slots, s0.slots);
  assert.equal(u.questionNo, 0);
  for (let i = 0; i < 8; i += 1) u = act(u, 'history/redo');
  assert.deepEqual(u.slots, s.slots);
  assert.equal(u.questionNo, s.questionNo);
});

test('チームと枠の増減は試合前だけ。人は試合中も変えられる', () => {
  const s = press(setup({ A: 2, B: 1 }), 'A1:o');
  assert.equal(canEditTeams(s), false);
  assert.equal(act(s, 'team/add', { name: 'C' }), s);
  assert.equal(act(s, 'team/remove', { id: team(s, 'A').id }), s);
  assert.equal(act(s, 'slot/add', { teamId: team(s, 'A').id, name: 'x' }), s);
  assert.equal(act(s, 'slot/remove', { id: slot(s, 'A1').id }), s);
  const m = act(s, 'member/add', { slotId: slot(s, 'A1').id, name: '二人目' });
  assert.deepEqual(slot(m, 'A1').members, ['A1', '二人目']);
  assert.equal(canEditTeams(act(s, 'scores/reset')), true);
});

test('枠と人数の上限、1人以上を守る', () => {
  let s = setup({ A: 3 }, { slots: 2, members: 2 });
  assert.equal(s.slots.length, 2);
  const id = slot(s, 'A1').id;
  s = act(s, 'member/add', { slotId: id, name: 'b' });
  s = act(s, 'member/add', { slotId: id, name: 'c' });
  assert.deepEqual(slot(s, 'A1').members, ['A1', 'b']);
  s = act(s, 'member/remove', { slotId: id, index: 1 });
  s = act(s, 'member/remove', { slotId: id, index: 0 });
  assert.deepEqual(slot(s, 'A1').members, ['A1']);
});

test('今のチームが収まらない上限には変えられない', () => {
  const s = setup({ A: 3 });
  const rule = normalizeRule({ id: 'aql', params: { slots: 2 } });
  assert.match(teamLimitError(rule, s.teams, s.slots), /枠が3つ/);
  assert.equal(act(s, 'rule/set', rule), s);
});

test('ほかのルールへ変えてもチームは残り、プレイヤーと混ざらない', () => {
  let s = press(setup({ A: 1, B: 1 }), 'A1:o');
  s = act(s, 'rule/set', { id: 'free-score' });
  s = act(s, 'player/add', { name: 'P' });
  s = act(s, 'answer/record', { playerId: s.players[0].id, result: 'correct' });
  assert.equal(s.players[0].score, 1);
  assert.equal(s.slots.length, 2);
  s = act(s, 'rule/set', { id: 'aql' });
  assert.deepEqual(s.slots.map((x) => x.score), [1, 1]);
});

test('保存して読み直してもチーム・枠・履歴が残る。壊れた枠は捨てる', () => {
  const s = press(setup({ A: 2, B: 1 }), 'A1:o B1:x');
  saveState({ ...s, slots: [...s.slots, { id: 'z', teamId: 'nai', members: ['x'] }] });
  const r = loadState();
  assert.deepEqual(r.slots, s.slots);
  assert.deepEqual(r.teams, s.teams);
  assert.deepEqual(act(act(r, 'history/undo'), 'history/undo').slots.map((x) => x.score), [1, 1, 1]);
});

test('AQL に切り替えたときチームが無ければ2つ用意する。あれば増やさない', () => {
  let s = appReducer(initialState, { type: 'rule/set', payload: { id: 'aql', params: {} } });
  assert.deepEqual(s.teams.map((t) => t.name), ['チームA', 'チームB']);
  s = appReducer(s, { type: 'rule/set', payload: { id: 'free-score', params: {} } });
  s = appReducer(s, { type: 'rule/set', payload: { id: 'aql', params: {} } });
  assert.equal(s.teams.length, 2);
});

test('AQL のままチームが無い保存を読むと2つ用意する。チームがあれば足さない', () => {
  const s = appReducer(initialState, { type: 'rule/set', payload: { id: 'aql', params: {} } });
  saveState({ ...s, teams: [] });
  const r = loadState();
  assert.deepEqual(r.teams.map((t) => t.name), ['チームA', 'チームB']);
  assert.equal(new Set(r.teams.map((t) => t.id)).size, 2);

  saveState({ ...s, teams: [s.teams[0]] });
  assert.equal(loadState().teams.length, 1);

  // チーム戦でないルールでは足さない
  saveState({ ...initialState, teams: [] });
  assert.equal(loadState().teams.length, 0);
});
