import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createNet } from './fakeNet.js';
import { createStore } from '../src/store/store.js';
import { rootReducer } from '../src/store/root.js';
import { appReducer } from '../src/store/reducer.js';
import { initialState } from '../src/store/initialState.js';
import { initialBuzz, lastAction, restoreBuzz, serializeBuzz } from '../src/buzzer/logic.js';
import { cleanAnswer, commitAction, canStartBoard } from '../src/buzzer/boardAnswer.js';
import { createBoardSession } from '../src/buzzer/sessionBoard.js';
import { createPhoneSession } from '../src/buzzer/sessionPhone.js';
import { RULES, applyAnswer, applyBoardAnswers, initialPlayFields, normalizeRule } from '../src/rules/index.js';

const run = (s, ...actions) => actions.reduce((st, a) => rootReducer(st, a), s);
function start(ruleId = 'free-circle', names = ['A', 'B', 'C'], params = {}) {
  let app = appReducer(initialState, { type: 'rule/set', payload: { id: ruleId, params } });
  for (const name of names) app = appReducer(app, { type: 'player/add', payload: { name } });
  return { app, buzz: initialBuzz({ boardBoot: 'boot' }) };
}
const id = (s, name) => s.app.players.find((p) => p.name === name).id;
const START = { type: 'buzz/boardStart' };
const CLOSE = { type: 'buzz/boardClose' };
const answer = (s, name, text) => run(s, { type: 'buzz/boardAnswer', payload: { targetId: id(s, name), text } });
const mark = (s, name, value) => run(s, { type: 'buzz/boardMark', payload: { targetId: id(s, name), mark: value } });
const commit = (s) => run(s, commitAction(s.app, s.buzz));
const get = (s, name) => s.app.players.find((p) => p.name === name);

// ── 1問分のまとめ方 ──

function game(ruleId, over = {}, params = {}, names = ['A', 'B', 'C', 'D']) {
  const rule = normalizeRule({ id: ruleId, params });
  return { rule, players: names.map((n) => ({ id: n, name: n, locked: false, ...initialPlayFields(rule), ...over[n] })) };
}
const board = (g, marks, q = 0) => {
  const res = applyBoardAnswers(g.rule, g.players, q, marks);
  return { ...res, of: (n) => res.players.find((p) => p.id === n) };
};

test('どの個人戦ルールでも、結果は並び順によらず、1人だけの採点は1回の○✕と同じ', () => {
  let seed = 7;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (const def of RULES.filter((r) => !r.usesTeams)) {
    for (let i = 0; i < 60; i++) {
      let { rule, players } = game(def.id);
      let q = 0;
      for (let k = 0; k < 25; k++) {
        const one = players[rand(players.length)].id;
        const result = rand(2) ? 'correct' : 'wrong';
        const single = applyAnswer(rule, players, q, one, result);
        const viaBoard = applyBoardAnswers(rule, players, q, { [one]: result });
        if (single) assert.deepEqual(viaBoard.players, single.players, def.id);
        const marks = Object.fromEntries(players.map((p) => [p.id, [null, 'correct', 'wrong'][rand(3)]]).filter(([, m]) => m));
        const res = applyBoardAnswers(rule, players, q, marks);
        if (!res) break;
        const rev = applyBoardAnswers(rule, [...players].reverse(), q, marks);
        assert.deepEqual([...rev.players].reverse(), res.players, def.id);
        assert.equal(res.questionNo, q + 1);
        players = res.players;
        q = res.questionNo;
      }
    }
  }
});

test('サバイバル: ○が何人いても、ほかの人が失うのは1点だけ', () => {
  const g = game('survival');
  const from = g.players[0].score;
  const r = board(g, { A: 'correct', B: 'correct', C: 'wrong' });
  assert.equal(r.of('A').score, from);
  assert.equal(r.of('B').score, from);
  assert.equal(r.of('C').score, from - 2);
  assert.equal(r.of('D').score, from - 1);
});

test('同時に決まった人は同じ順位になる', () => {
  const g = game('m-n');
  let players = g.players;
  let q = 0;
  for (let i = 0; i < 60 && !players.some((p) => p.finish); i++) ({ players, questionNo: q } = applyBoardAnswers(g.rule, players, q, { A: 'correct', B: 'correct' }));
  const [a, b] = players;
  assert.ok(a.finish);
  assert.equal(a.finish, b.finish);
  assert.equal(a.finishOrder, b.finishOrder);
});

test('チーム戦では使えない', () => {
  const s = start('aql', []);
  assert.equal(applyBoardAnswers(s.app.rule, s.app.slots, 0, {}), null);
  assert.equal(canStartBoard(s.app, s.buzz), false);
  assert.equal(run(s, START).buzz.board, null);
});

// ── 状態の遷移 ──

test('始める→送る→締め切る→印→確定で1問進み、元に戻すは1回で全員分が戻る', () => {
  let s = start();
  const before = s.app.players;
  s = run(s, START);
  s = answer(s, 'A', ' 東京 ');
  s = answer(s, 'A', '京都');
  s = answer(s, 'B', '大阪');
  assert.equal(s.buzz.board.answers[id(s, 'A')], '京都');
  assert.equal(mark(s, 'A', 'correct'), s, '締め切る前は印を付けられない');
  s = run(s, CLOSE);
  assert.equal(answer(s, 'C', '遅い').buzz, s.buzz, '締め切ったあとの答えは入らない');
  s = mark(s, 'A', 'correct');
  s = mark(s, 'B', 'correct');
  s = mark(s, 'B', 'wrong');
  s = mark(s, 'C', 'wrong');
  s = mark(s, 'C', null);
  s = commit(s);
  assert.equal(s.buzz.board, null);
  assert.equal(s.app.questionNo, 1);
  assert.equal(s.app.history.length, 1);
  assert.deepEqual(['A', 'B', 'C'].map((n) => [get(s, n).correct, get(s, n).wrong]), [[1, 0], [0, 1], [0, 0]]);
  assert.equal(lastAction(s.app).result, 'board');
  s = run(s, { type: 'history/undo' });
  assert.deepEqual(s.app.players, before);
  assert.equal(s.app.questionNo, 0);
  s = run(s, { type: 'buzz/boardCancel' }, { type: 'history/redo' });
  assert.equal(get(s, 'A').correct, 1);
});

test('早押しは受けず、ロックした人の印は点に入らない。いなくなった人の答えは消える', () => {
  let s = run(start(), START);
  assert.equal(run(s, { type: 'buzz/press', payload: { targetId: id(s, 'A'), at: 1 } }).buzz.order.length, 0);
  s = answer(s, 'A', 'x');
  s = answer(s, 'B', 'y');
  s = run(s, CLOSE);
  s = mark(s, 'A', 'correct');
  s = mark(s, 'B', 'correct');
  s = run(s, { type: 'player/toggleLock', payload: { id: id(s, 'A') } });
  assert.equal(get(s, 'A').locked, true);
  assert.equal(get(commit(s), 'A').correct, 0);
  assert.equal(get(commit(s), 'B').correct, 1);
  const b = id(s, 'B');
  s = run(s, { type: 'player/remove', payload: { id: b } });
  assert.equal(b in s.buzz.board.answers, false);
  assert.equal(b in s.buzz.board.marks, false);
});

test('ルール変更・リセット・全消去で終わり、読み込み直しでは残る', () => {
  const s = answer(run(start(), START), 'A', '東京');
  for (const a of [{ type: 'rule/set', payload: { id: 'survival', params: {} } }, { type: 'scores/reset' }, { type: 'app/clear' }]) {
    assert.equal(run(s, a).buzz.board, null, a.type);
  }
  const back = restoreBuzz(JSON.parse(JSON.stringify(serializeBuzz(s.buzz))), s.app, { boardBoot: 'boot2', mode: s.buzz.mode });
  assert.deepEqual(back.board, s.buzz.board);
});

test('答えは1行・40字までにそろえ、空白だけは受け付けない', () => {
  assert.equal(cleanAnswer('  あ\n い\t '), 'あ い');
  assert.equal([...cleanAnswer('😀'.repeat(60))].length, 40);
  assert.equal(cleanAnswer(' \n '), '');
  assert.equal(cleanAnswer(null), '');
});

// ── 通信 ──

function setup() {
  const clock = createClock();
  const net = createNet(clock);
  const store = createStore(rootReducer, start());
  createBoardSession({ store, createTransport: net.createTransport, roomId: 'room1', clock }).start?.();
  let n = 0;
  const phone = (role, name) => {
    const conns = [];
    const createTransport = (opts) => {
      const t = net.createTransport(opts);
      const connect = t.connect;
      t.connect = (p) => { const c = connect(p); conns.push(c); return c; };
      return t;
    };
    const p = createPhoneSession({ createTransport, roomId: 'room1', clientId: `c${++n}`, role, clock, random: () => 0, onSave: () => {} });
    p.conns = conns;
    p.start();
    clock.advance(50);
    if (name) p.select({ kind: 'player', playerId: id(store.getState(), name) });
    clock.advance(50);
    return p;
  };
  return { clock, net, store, phone, settle: () => clock.advance(50) };
}

test('司会のリモコンだけで始めて締め切り、採点して確定できる', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  const h = t.phone('host');
  const s = () => t.store.getState();
  h.command('boardStart');
  t.settle();
  assert.deepEqual(a.getState().view.status, { kind: 'write', sent: false, text: null });
  a.submitAnswer('東京');
  t.settle();
  assert.deepEqual(a.getState().view.status, { kind: 'write', sent: true, text: '東京' });
  assert.equal(a.getState().notice, null);
  assert.equal(h.getState().remote.board.sent, 1);
  h.command('undo');
  t.settle();
  assert.equal(s().buzz.board.phase, 'open');
  h.command('boardClose');
  t.settle();
  h.command('boardCorrect', id(s(), 'A'));
  t.settle();
  assert.equal(a.getState().view.status.mark, 'correct');
  h.command('boardCommit');
  t.settle();
  assert.equal(get(s(), 'A').correct, 1);
  assert.equal(a.getState().view.status.kind, 'ready');
  assert.equal(h.getState().remote.last.result, 'board');
});

test('締め切る前は、本人以外のどのスマホにも答えの中身が届かない', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  const others = [t.phone('player', 'B'), t.phone('viewer'), t.phone('host')];
  t.store.dispatch(START);
  t.settle();
  a.submitAnswer('ひみつ');
  t.settle();
  for (const p of others) assert.equal(JSON.stringify(p.getState()).includes('ひみつ'), false);
  t.store.dispatch(CLOSE);
  t.settle();
  assert.ok(JSON.stringify(others[1].getState()).includes('ひみつ'));
  assert.ok(JSON.stringify(others[2].getState()).includes('ひみつ'));
});

test('締め切ったあとに届いた答えは捨て、間に合わなかったことを知らせる', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  t.store.dispatch(START);
  t.settle();
  t.net.hold(a.conns.at(-1), 'ab');
  a.submitAnswer('遅い');
  t.store.dispatch(CLOSE);
  t.settle();
  t.net.release(a.conns.at(-1), 'ab');
  t.settle();
  assert.deepEqual(t.store.getState().buzz.board.answers, {});
  assert.equal(a.getState().notice, 'stale');
});

test('同じ名前を選んだ別のスマホには、送った答えの中身を返さない', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  t.store.dispatch(START);
  t.settle();
  a.submitAnswer('ひみつ');
  t.settle();
  const x = t.phone('player', 'A');
  assert.deepEqual(x.getState().view.status, { kind: 'write', sent: true, text: null });
});

test('ボードで印が変わったあと、古い印を見たままのリモコンの確定は通らない', () => {
  const t = setup();
  const h = t.phone('host');
  t.store.dispatch(START);
  t.store.dispatch(CLOSE);
  t.settle();
  t.net.hold(h.conns.at(-1), 'ab');
  h.command('boardCommit');
  t.store.dispatch({ type: 'buzz/boardRestWrong' });
  t.settle();
  t.net.release(h.conns.at(-1), 'ab');
  t.settle();
  assert.equal(t.store.getState().app.questionNo, 0);
  assert.equal(h.getState().notice, 'stale');
});

test('ボード解答のあいだは、どこから来ても○✕・スルー・元に戻すで答えが消えない', () => {
  let s = run(start(), { type: 'answer/record', payload: { playerId: null, result: 'through' } }, START);
  s = answer(s, 'A', '東京');
  for (const a of [
    { type: 'answer/record', payload: { playerId: id(s, 'B'), result: 'correct' } },
    { type: 'answer/record', payload: { playerId: null, result: 'through' } },
    { type: 'history/undo' }, { type: 'buzz/through' }, { type: 'buzz/reset' },
    { type: 'answer/board', payload: { marks: {} } },
  ]) assert.equal(run(s, a), s, a.type);
});

test('確定を元に戻すと、答えと印が残った採点の画面に戻る。締め切りも取り消せる', () => {
  let s = answer(run(start(), START), 'A', '東京');
  s = mark(run(s, CLOSE), 'A', 'correct');
  s = run(commit(s), { type: 'history/undo' });
  assert.equal(s.buzz.board.phase, 'shown');
  assert.equal(s.buzz.board.marks[id(s, 'A')], 'correct');
  s = commit(mark(s, 'A', 'wrong'));
  assert.deepEqual([get(s, 'A').correct, get(s, 'A').wrong], [0, 1]);
  assert.equal(s.app.history.length, 1);

  s = run(s, { type: 'history/undo' }, { type: 'buzz/boardReopen' });
  assert.equal(s.buzz.board.phase, 'open');
  assert.deepEqual(s.buzz.board.marks, {});
  assert.equal(s.buzz.board.answers[id(s, 'A')], '東京');
});

test('残りを全員✕は、印の無い答えられる人だけに付く。全員が同時に0点なら勝者なしで終わる', () => {
  let s = run(start('survival', ['A', 'B']), START, CLOSE);
  s = mark(s, 'A', 'correct');
  s = run(s, { type: 'buzz/boardRestWrong' });
  assert.deepEqual(s.buzz.board.marks, { [id(s, 'A')]: 'correct', [id(s, 'B')]: 'wrong' });
  const g = game('survival', { A: { score: 1 }, B: { score: 1 } }, {}, ['A', 'B']);
  const r = board(g, { A: 'wrong', B: 'wrong' });
  assert.equal(r.of('A').finish, r.of('B').finish);
  assert.equal(r.of('A').finishOrder, r.of('B').finishOrder);
});
