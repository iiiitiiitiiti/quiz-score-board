import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createNet } from './fakeNet.js';
import { createStore } from '../src/store/store.js';
import { rootReducer } from '../src/store/root.js';
import { appReducer } from '../src/store/reducer.js';
import { initialState } from '../src/store/initialState.js';
import { initialBuzz, lastAction, restoreBuzz, serializeBuzz, undoDropsAnswers, throughDropsAnswers } from '../src/buzzer/logic.js';
import { boardCounts, boardEntry, cleanAnswer, commitAction, supportsBoard } from '../src/buzzer/boardAnswer.js';
import { createBoardSession } from '../src/buzzer/sessionBoard.js';
import { createPhoneSession } from '../src/buzzer/sessionPhone.js';
import { soundCue } from '../src/buzzer/soundCue.js';
import { RULES, applyAnswer, applyBoardAnswers, initialPlayFields, normalizeRule } from '../src/rules/index.js';

const run = (s, ...actions) => actions.reduce((st, a) => rootReducer(st, a), s);
function start(ruleId = 'free-circle', names = ['A', 'B', 'C'], params = {}) {
  let app = appReducer(initialState, { type: 'rule/set', payload: { id: ruleId, params } });
  for (const name of names) app = appReducer(app, { type: 'player/add', payload: { name } });
  return { app, buzz: initialBuzz({ boardBoot: 'boot' }) };
}
const id = (s, name) => s.app.players.find((p) => p.name === name).id;
const UNDO = { type: 'history/undo' };
const REDO = { type: 'history/redo' };
const OPEN_ALL = { type: 'buzz/boardOpenAll' };
const REOPEN = { type: 'buzz/boardReopen' };
const open = (s, name) => run(s, { type: 'buzz/boardOpen', payload: { targetId: id(s, name) } });
const press = (s, name, at = 1) => run(s, { type: 'buzz/press', payload: { targetId: id(s, name), at } });
const judge = (s, name, result) => run(s, { type: 'answer/record', payload: { playerId: name && id(s, name), result } });
const texts = (s) => Object.values(s.buzz.board.answers);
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
  let s = start('aql', []);
  s = run(s, { type: 'slot/add', payload: { teamId: s.app.teams[0].id, name: 'A1' } });
  assert.equal(s.app.slots.length, 1);
  assert.equal(applyBoardAnswers(s.app.rule, s.app.slots, 0, {}), null);
  assert.equal(supportsBoard(s.app.rule), false);
  assert.equal(run(s, { type: 'buzz/boardAnswer', payload: { targetId: s.app.slots[0].id, text: 'x' } }).buzz, s.buzz);
  assert.equal(run(s, OPEN_ALL).buzz, s.buzz);
});

// ── 状態の遷移 ──

test('送る→開く→印→確定で1問進み、元に戻すは1回で全員分が戻る', () => {
  let s = start();
  const before = s.app.players;
  s = answer(s, 'A', ' 東京 ');
  s = answer(s, 'A', '京都');
  s = answer(s, 'B', '大阪');
  assert.equal(s.buzz.board.answers[id(s, 'A')], '京都');
  assert.equal(mark(s, 'A', 'correct'), s, '開く前は印を付けられない');
  s = run(s, OPEN_ALL);
  assert.equal(answer(s, 'C', '遅い').buzz, s.buzz, '開いたあとの答えは入らない');
  s = mark(s, 'A', 'correct');
  s = mark(s, 'B', 'correct');
  s = mark(s, 'B', 'wrong');
  s = mark(s, 'C', 'wrong');
  s = mark(s, 'C', null);
  const no = s.buzz.board.no;
  s = commit(s);
  assert.equal(s.buzz.board.phase, 'open');
  assert.deepEqual(texts(s), []);
  assert.ok(s.buzz.board.no > no);
  assert.equal(s.app.questionNo, 1);
  assert.equal(s.app.history.length, 1);
  assert.deepEqual(['A', 'B', 'C'].map((n) => [get(s, n).correct, get(s, n).wrong]), [[1, 0], [0, 1], [0, 0]]);
  assert.equal(lastAction(s.app).result, 'board');
  s = run(s, UNDO);
  assert.deepEqual(s.app.players, before);
  assert.equal(s.app.questionNo, 0);
  s = run(s, REOPEN, REDO);
  assert.equal(get(s, 'A').correct, 1);
});

test('1人だけ開くと全員締め切りになり、ほかの人の中身は出ない。開いていない人には印を付けられない', () => {
  let s = answer(answer(press(start(), 'C'), 'A', '東京'), 'B', '大阪');
  const { epoch } = s.buzz;
  s = open(s, 'A');
  assert.equal(s.buzz.epoch, epoch + 1);
  assert.equal(answer(s, 'B', '書き直し').buzz, s.buzz);
  assert.equal(press(s, 'B', 9), s);
  assert.equal(s.buzz.order.length, 1, '押した順は残る');
  assert.equal(boardEntry(s.app, s.buzz, id(s, 'A')).text, '東京');
  assert.equal(boardEntry(s.app, s.buzz, id(s, 'B')).text, null);
  assert.equal(boardEntry(s.app, s.buzz, id(s, 'B'), { peek: true }).text, '大阪');
  assert.equal(mark(s, 'B', 'correct'), s);
  assert.equal(mark(s, 'C', 'wrong').buzz.board.marks[id(s, 'C')], 'wrong', '答えを送っていない人には付けられる');
  s = open(s, 'B');
  assert.equal(s.buzz.epoch, epoch + 1, '2人目では進めない（司会の続けての操作が捨てられるため）');
  assert.equal(mark(s, 'B', 'correct').buzz.board.marks[id(s, 'B')], 'correct');
  assert.equal(open(start(), 'A').buzz.board.phase, 'open', '答えの無い人は開けない');
});

test('受け付け中も早押しと○✕はふだんどおり使え、押した順のリセットと次の人へ回る✕では答えが消えない', () => {
  let s = answer(start(), 'A', '東京');
  s = press(press(s, 'A', 1), 'B', 2);
  assert.equal(s.buzz.current, id(s, 'A'));
  const { no } = s.buzz.board;
  s = judge(s, 'A', 'wrong');
  assert.equal(s.buzz.current, id(s, 'B'));
  assert.deepEqual(texts(s), ['東京']);
  s = run(s, { type: 'buzz/reset' });
  assert.deepEqual(texts(s), ['東京']);
  assert.equal(s.buzz.board.no, no);
  // 誤答した人の答えは見せられるが、✕が二重に入らないよう印は付けられず、書き直しもできない
  assert.equal(answer(s, 'A', '京都').buzz, s.buzz);
  s = open(s, 'A');
  assert.equal(mark(s, 'A', 'wrong'), s);
  assert.equal(run(s, { type: 'buzz/boardRestWrong' }).buzz.board.marks[id(s, 'A')], undefined);
});

test('問題が終わると答えが片づき、その操作を元に戻すと答えも戻る。やり直しを挟んでも戻る', () => {
  for (const [name, result] of [['B', 'correct'], [null, 'through']]) {
    let s = answer(start('freeze10'), 'A', '東京');
    const { no } = s.buzz.board;
    s = judge(s, name, result);
    assert.deepEqual(texts(s), [], result);
    s = run(s, UNDO);
    assert.deepEqual(texts(s), ['東京'], result);
    assert.ok(s.buzz.board.no > no + 1, '番号は使い回さない');
    s = run(s, REDO);
    assert.deepEqual(texts(s), []);
    s = run(s, UNDO);
    assert.deepEqual(texts(s), ['東京']);
  }
});

test('1問1人まで: ✕で問題が終わる。続けて元に戻しても、別の問題の答えが前の問題に付かない', () => {
  let s = run(start(), { type: 'buzz/setMode', payload: { mode: 'single' } });
  s = judge(answer(s, 'A', '1問目'), 'B', 'wrong');
  assert.deepEqual(texts(s), []);
  s = judge(answer(s, 'A', '2問目'), 'B', 'wrong');
  s = answer(s, 'A', '3問目');
  assert.equal(undoDropsAnswers(s.app, s.buzz), true);
  s = run(s, UNDO);
  assert.deepEqual(texts(s), ['2問目']);
  s = run(s, UNDO);
  assert.deepEqual(texts(s), []);
});

test('答えが戻せない形で消える操作だけ、確かめる印が立つ', () => {
  let s = answer(judge(start(), 'B', 'wrong'), 'A', '東京');
  assert.equal(undoDropsAnswers(s.app, s.buzz), false, '次の人へ回る✕を元に戻しても答えは残る');
  assert.deepEqual(texts(run(s, UNDO)), ['東京']);
  assert.equal(throughDropsAnswers(s.app, s.buzz), !RULES.find((r) => r.id === 'free-circle').usesQuestions);
  s = answer(judge(start(), 'B', 'correct'), 'A', '東京');
  assert.equal(undoDropsAnswers(s.app, s.buzz), true);
  assert.equal(undoDropsAnswers(s.app, run(s, { type: 'buzz/through' }).buzz), false);
});

test('ロックした人の印は点に入らない。いなくなった人の答えは消える', () => {
  let s = run(answer(answer(start(), 'A', 'x'), 'B', 'y'), OPEN_ALL);
  s = mark(s, 'A', 'correct');
  s = mark(s, 'B', 'correct');
  s = run(s, { type: 'player/toggleLock', payload: { id: id(s, 'A') } });
  assert.equal(get(s, 'A').locked, true);
  assert.equal(get(commit(s), 'A').correct, 0);
  assert.equal(get(commit(s), 'B').correct, 1);
  const b = id(s, 'B');
  s = run(s, { type: 'player/remove', payload: { id: b } });
  for (const k of ['answers', 'opened', 'marks', 'owners']) assert.equal(b in s.buzz.board[k], false, k);
});

test('接続テスト中は答えを受けず、開けない', () => {
  const s = run(answer(start(), 'A', '東京'), { type: 'buzz/setTesting', payload: { testing: true } });
  assert.equal(answer(s, 'B', '大阪'), s);
  assert.equal(run(s, OPEN_ALL), s);
  assert.deepEqual(texts(run(s, { type: 'buzz/setTesting', payload: { testing: false } })), ['東京']);
});

test('ルール変更・リセット・全消去で空になり、読み込み直しでは残る', () => {
  const s = open(answer(start(), 'A', '東京'), 'A');
  for (const a of [{ type: 'rule/set', payload: { id: 'survival', params: {} } }, { type: 'scores/reset' }, { type: 'app/clear' }]) {
    const { board: b } = run(s, a).buzz;
    assert.deepEqual([b.phase, b.answers], ['open', {}], a.type);
    assert.ok(b.no > s.buzz.board.no);
  }
  const reload = (x, saved = serializeBuzz(x.buzz)) => ({ app: x.app, buzz: restoreBuzz(JSON.parse(JSON.stringify(saved)), x.app, { boardBoot: 'boot2', mode: x.buzz.mode }) });
  assert.deepEqual(reload(s).buzz.board, s.buzz.board);
  const done = reload(commit(mark(s, 'A', 'correct')));
  assert.equal(run(done, UNDO).buzz.board.marks[id(s, 'A')], 'correct');
  // 前の版で保存した形（board が null、opened と no が無い）でも壊れない
  assert.equal(reload(s, { ...serializeBuzz(s.buzz), board: null }).buzz.board.phase, 'open');
  const { phase, answers, marks, owners, rev } = s.buzz.board;
  assert.deepEqual(reload(s, { ...serializeBuzz(s.buzz), board: { phase, answers, marks, owners, rev } }).buzz.board.opened, {});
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

test('司会のリモコンだけで1人ずつ開き、採点して確定できる', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  const b = t.phone('player', 'B');
  const h = t.phone('host');
  const s = () => t.store.getState();
  const cmd = (...args) => { h.command(...args); t.settle(); };
  assert.equal(a.getState().view.status.kind, 'ready');
  assert.deepEqual([a.getState().view.board.phase, a.getState().view.board.sent], ['open', false]);
  a.submitAnswer('東京');
  b.submitAnswer('大阪');
  t.settle();
  assert.equal(a.getState().view.board.text, '東京');
  assert.equal(a.getState().answerNotice, null);
  assert.equal(h.getState().remote.board.sent, 2);
  assert.deepEqual(h.getState().remote.people.map((p) => p.board.text), ['東京', '大阪', null], '司会には開く前の中身も届く');
  cmd('boardOpen', id(s(), 'A'));
  assert.deepEqual(h.getState().remote.people.map((p) => p.board.opened), [true, false, false]);
  cmd('boardCorrect', id(s(), 'A'));
  assert.equal(a.getState().view.board.mark, 'correct');
  cmd('boardCorrect', id(s(), 'B'));
  assert.equal(b.getState().view.board.mark, null);
  cmd('undo');
  assert.equal(s().buzz.board.phase, 'shown');
  cmd('boardOpenAll');
  cmd('boardCommit');
  assert.equal(get(s(), 'A').correct, 1);
  assert.equal(a.getState().view.board.sent, false);
  assert.equal(a.getState().view.status.kind, 'ready');
  assert.equal(h.getState().remote.last.result, 'board');
});

test('開く前の答えの中身は、本人と司会のほかには届かない。1人開いても、ほかの人の分は届かない', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  const b = t.phone('player', 'B');
  const c = t.phone('player', 'C');
  const same = t.phone('player');
  const watch = t.phone('viewer');
  const has = (p, text) => JSON.stringify(p.getState()).includes(text);
  a.submitAnswer('ひみつ');
  b.submitAnswer('ないしょ');
  t.settle();
  for (const p of [b, c, same, watch]) assert.equal(has(p, 'ひみつ'), false);
  for (const p of [a, c, same, watch]) assert.equal(has(p, 'ないしょ'), false);
  assert.equal(watch.getState().watch.board.sent, 2);
  t.store.dispatch({ type: 'buzz/boardOpen', payload: { targetId: id(t.store.getState(), 'A') } });
  t.settle();
  assert.equal(has(watch, 'ひみつ'), true);
  for (const p of [a, c, same, watch]) assert.equal(has(p, 'ないしょ'), false);
});

test('書いている途中で押した順がリセットされても、答えは届く。押しと答えは同時に送れる', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  t.net.hold(a.conns.at(-1), 'ab');
  a.submitAnswer('東京');
  t.store.dispatch({ type: 'buzz/reset' });
  t.settle();
  a.press();
  t.net.release(a.conns.at(-1), 'ab');
  t.settle();
  assert.deepEqual(texts(t.store.getState()), ['東京']);
  assert.equal(t.store.getState().buzz.order.length, 1);
  assert.deepEqual([a.getState().notice, a.getState().answerNotice], [null, null]);
});

test('開いたあとや問題が替わったあとに届いた答えは捨て、本人に知らせる', () => {
  for (const act of [
    (t) => t.store.dispatch(OPEN_ALL),
    (t) => t.store.dispatch({ type: 'answer/record', payload: { playerId: id(t.store.getState(), 'B'), result: 'correct' } }),
  ]) {
    const t = setup();
    const a = t.phone('player', 'A');
    const b = t.phone('player', 'B');
    b.submitAnswer('先');
    t.settle();
    t.net.hold(a.conns.at(-1), 'ab');
    a.submitAnswer('遅い');
    act(t);
    t.settle();
    t.net.release(a.conns.at(-1), 'ab');
    t.settle();
    assert.equal(texts(t.store.getState()).includes('遅い'), false);
    assert.deepEqual([a.getState().notice, a.getState().answerNotice], [null, 'stale']);
  }
});

test('同じ名前を選んだ別のスマホには、送った答えの中身を返さない', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  a.submitAnswer('ひみつ');
  t.settle();
  const { sent, text } = t.phone('player', 'A').getState().view.board;
  assert.deepEqual([sent, text], [true, null]);
});

test('ボードで印が変わったあと、古い印を見たままのリモコンの確定は通らない', () => {
  const t = setup();
  const h = t.phone('host');
  t.store.dispatch({ type: 'buzz/boardAnswer', payload: { targetId: id(t.store.getState(), 'A'), text: '東京' } });
  t.store.dispatch(OPEN_ALL);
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

test('採点中は、どこから来ても○✕・スルー・元に戻すで答えが消えない。受け付け中の確定も通らない', () => {
  let s = answer(judge(start(), null, 'through'), 'A', '東京');
  assert.equal(run(s, { type: 'answer/board', payload: { marks: {} } }), s);
  s = open(s, 'A');
  for (const a of [
    { type: 'answer/record', payload: { playerId: id(s, 'B'), result: 'correct' } },
    { type: 'answer/record', payload: { playerId: null, result: 'through' } },
    UNDO, REDO, { type: 'buzz/through' }, { type: 'buzz/reset' },
    { type: 'buzz/setTesting', payload: { testing: true } },
  ]) assert.equal(run(s, a), s, a.type);
});

test('確定を元に戻すと、開いた答え・印・押した順が残った採点の画面に戻る。受け付けにも戻せる', () => {
  let s = press(answer(answer(start(), 'A', '東京'), 'B', '大阪'), 'C');
  s = mark(open(s, 'A'), 'A', 'correct');
  s = run(commit(s), UNDO);
  assert.equal(s.buzz.board.phase, 'shown');
  assert.deepEqual(s.buzz.board.opened, { [id(s, 'A')]: true });
  assert.equal(s.buzz.board.marks[id(s, 'A')], 'correct');
  assert.equal(s.buzz.current, id(s, 'C'));
  s = commit(mark(s, 'A', 'wrong'));
  assert.deepEqual([get(s, 'A').correct, get(s, 'A').wrong], [0, 1]);
  assert.equal(s.app.history.length, 1);

  s = run(s, UNDO, REOPEN);
  assert.equal(s.buzz.board.phase, 'open');
  assert.deepEqual([s.buzz.board.marks, s.buzz.board.opened], [{}, {}]);
  assert.equal(s.buzz.board.answers[id(s, 'A')], '東京');
  s = run(s, REDO);
  assert.deepEqual([s.buzz.order, texts(s)], [[], []], '確定のやり直しでは、前の問題の押した順も消える');
});

test('残りを全員✕は、印の無い答えられる人だけに付き、開いていない答えも開く。全員が同時に0点なら勝者なしで終わる', () => {
  let s = open(answer(answer(start('survival', ['A', 'B']), 'A', 'x'), 'B', 'y'), 'A');
  s = mark(s, 'A', 'correct');
  s = run(s, { type: 'buzz/boardRestWrong' });
  assert.deepEqual(s.buzz.board.marks, { [id(s, 'A')]: 'correct', [id(s, 'B')]: 'wrong' });
  assert.equal(s.buzz.board.opened[id(s, 'B')], true);
  const g = game('survival', { A: { score: 1 }, B: { score: 1 } }, {}, ['A', 'B']);
  const r = board(g, { A: 'wrong', B: 'wrong' });
  assert.equal(r.of('A').finish, r.of('B').finish);
  assert.equal(r.of('A').finishOrder, r.of('B').finishOrder);
});

test('でたらめに操作しても、番号は減らず、開く前の中身は表に出ず、採点中に答えが消えない', () => {
  let seed = 11;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const names = ['A', 'B', 'C', 'D'];
  let scored = 0;
  for (let g = 0; g < 60; g++) {
    let s = run(start(['free-circle', 'survival', 'm-n'][g % 3], names), { type: 'buzz/setMode', payload: { mode: g % 2 ? 'single' : 'endless' } });
    for (let i = 0; i < 150; i++) {
      const name = names[rand(4)];
      const act = [
        () => answer(s, name, `t${i}`), () => answer(s, name, `t${i}`), () => press(s, name, i), () => open(s, name),
        () => run(s, OPEN_ALL), () => run(s, REOPEN), () => mark(s, name, ['correct', 'wrong', null][rand(3)]), () => commit(s),
        () => judge(s, name, ['correct', 'wrong'][rand(2)]), () => judge(s, null, 'through'), () => run(s, UNDO), () => run(s, REDO),
        () => run(s, { type: 'buzz/reset' }), () => run(s, { type: 'player/toggleLock', payload: { id: id(s, name) } }),
      ][rand(14)];
      const prev = s;
      s = act();
      const [a, b] = [prev.buzz.board, s.buzz.board];
      assert.ok(b.no >= a.no);
      if (a.no === b.no) for (const k of Object.keys(a.answers)) assert.ok(k in b.answers);
      if (a.phase === 'shown' && b.no !== a.no) { scored++; assert.equal(s.app.historyIndex, prev.app.historyIndex + 1, '採点中に置き場が替わるのは確定のときだけ'); }
      assert.equal(s.buzz.questionNo, s.app.questionNo);
      assert.equal(b.phase === 'shown', Object.keys(b.opened).length > 0);
      for (const p of s.app.players) {
        const e = boardEntry(s.app, s.buzz, p.id);
        if (!b.opened[p.id]) assert.equal(e.text, null);
        if (b.marks[p.id]) assert.ok(b.opened[p.id] || b.answers[p.id] == null);
      }
      const n = boardCounts(s.app, s.buzz);
      assert.ok(n.left >= 0 && n.sent <= n.total && n.closed <= n.sent);
    }
  }
  assert.ok(scored > 50);
});

test('音: 1番・○・✕・採点の印で鳴り、元に戻す・やり直し・スルー・確定・印を外す・2番目の押しでは鳴らない', () => {
  let s = start();
  const cue = (...actions) => { const prev = s; s = run(s, ...actions); return soundCue(prev, s); };
  const P = (n, at) => ({ type: 'buzz/press', payload: { targetId: id(s, n), at } });
  const J = (n, result) => ({ type: 'answer/record', payload: { playerId: n && id(s, n), result } });
  const M = (n, value) => ({ type: 'buzz/boardMark', payload: { targetId: id(s, n), mark: value } });
  assert.equal(cue(P('A', 1)), 'buzz');
  assert.equal(cue(P('B', 2)), null);
  assert.equal(cue(J('A', 'wrong')), 'wrong');
  assert.equal(cue(J('B', 'correct')), 'correct');
  assert.equal(cue(UNDO), null);
  assert.equal(cue(REDO), null);
  assert.equal(cue(J(null, 'through')), null);
  cue(P('C', 3));
  s = answer(answer(s, 'A', 'x'), 'B', 'y');
  assert.equal(cue(OPEN_ALL), null);
  assert.equal(cue(M('A', 'correct')), 'correct');
  assert.equal(cue(M('A', 'wrong')), 'wrong');
  assert.equal(cue(M('A', null)), null);
  assert.equal(cue({ type: 'buzz/boardRestWrong' }), 'wrong');
  assert.equal(cue(commitAction(s.app, s.buzz)), null);
  assert.equal(cue(UNDO), null, '確定を元に戻すと印と押した順が戻るが、鳴らさない');
  assert.equal(cue(REOPEN), null);
});

// ── 繰り返しの試行で見つけた穴（2026-12-25） ──

test('早押しを切ったあとに確定を元に戻しても、採点中のまま固まらない', () => {
  let s = commit(mark(open(answer(start(), 'A', '東京'), 'A'), 'A', 'correct'));
  s = run(run(s, { type: 'buzz/disable' }), UNDO);
  assert.equal(s.buzz.board.phase, 'open');
  assert.deepEqual(texts(s), []);
  assert.equal(get(judge(s, 'A', 'correct'), 'A').correct, 1, '○✕を付けられる');
});

test('誤答のあとの設定を途中で変えても、✕を付けたときの設定で答えを片づける', () => {
  const mode = (m) => ({ type: 'buzz/setMode', payload: { mode: m } });
  // 次の人へ回る✕のあとに「1問1人まで」へ変えた: 同じ問題なので答えは残る
  let s = run(answer(judge(start(), 'B', 'wrong'), 'A', '東京'), mode('single'));
  assert.equal(undoDropsAnswers(s.app, s.buzz), false);
  assert.deepEqual(texts(run(s, UNDO)), ['東京']);
  // 「1問1人まで」の✕のあとに変えた: 前の問題へ戻るので、今の答えを片づけて前の答えを出し直す
  s = judge(answer(run(start(), mode('single')), 'A', '1問目'), 'B', 'wrong');
  s = run(answer(s, 'A', '2問目'), mode('endless'));
  const saved = JSON.parse(JSON.stringify(serializeBuzz(s.buzz)));
  for (const x of [s, { app: s.app, buzz: restoreBuzz(saved, s.app, { mode: 'endless' }) }]) {
    assert.equal(undoDropsAnswers(x.app, x.buzz), true);
    assert.deepEqual(texts(run(x, UNDO)), ['1問目']);
  }
});

test('司会が元に戻す・スルーを押す直前に答えが届いたら、確かめるまで消さない', () => {
  for (const op of ['undo', 'through']) {
    const t = setup();
    const a = t.phone('player', 'A');
    const h = t.phone('host');
    const s = () => t.store.getState();
    if (op === 'undo') t.store.dispatch({ type: 'answer/record', payload: { playerId: id(s(), 'B'), result: 'correct' } });
    t.settle();
    const drops = () => h.getState().remote[`${op}Drops`];
    assert.equal(drops(), false);
    a.submitAnswer('東京');
    h.command(op);
    t.settle();
    assert.deepEqual(texts(s()), ['東京'], op);
    assert.equal(h.getState().notice, 'stale');
    assert.equal(drops(), true);
    h.command(op, null, { confirmed: true });
    t.settle();
    assert.deepEqual(texts(s()), [], op);
  }
});

test('同じスマホで参加ページを2つ開くと、前のページは止まり、互いに切り合わない', () => {
  const t = setup();
  const a = t.phone('player', 'A');
  const same = createPhoneSession({ createTransport: t.net.createTransport, roomId: 'room1', clientId: 'c1', role: 'player', binding: { kind: 'player', playerId: id(t.store.getState(), 'A') }, clock: t.clock, random: () => 0, onSave: () => {} });
  let opened = 0;
  let link = null;
  same.subscribe(() => { const now = same.getState().link; if (now === 'open' && link !== 'open') opened++; link = now; });
  same.start();
  t.clock.advance(60000);
  assert.deepEqual([a.getState().link, a.getState().stopReason], ['stopped', 'otherTab']);
  assert.deepEqual([same.getState().link, opened], ['open', 1]);
  // 前のページで「もう一度つなぐ」を押すと入れ替わる
  a.retry();
  t.clock.advance(5000);
  assert.equal(a.getState().link, 'open');
  assert.equal(same.getState().stopReason, 'otherTab');
});
