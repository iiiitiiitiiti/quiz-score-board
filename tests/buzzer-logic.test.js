import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appReducer } from '../src/store/reducer.js';
import { rootReducer } from '../src/store/root.js';
import { initialState } from '../src/store/initialState.js';
import { initialBuzz, restoreBuzz, serializeBuzz, orderRows } from '../src/buzzer/logic.js';
import { canJudge, canPress } from '../src/buzzer/eligibility.js';
import { keyToBuzzAction } from '../src/buzzer/keys.js';
import { ordinal } from '../src/buzzer/actions.js';
import { RULES, applyAnswer, poolKey, getRule } from '../src/rules/index.js';

const setRule = (id, params = {}) => ({ type: 'rule/set', payload: { id, params } });
const add = (name) => ({ type: 'player/add', payload: { name } });
const runApp = (state, ...actions) => actions.reduce((s, a) => appReducer(s, a), state);

function start(ruleId = 'free-circle', names = ['A', 'B', 'C'], mode = 'endless') {
  const app = runApp(initialState, setRule(ruleId), ...names.map(add));
  return { app, buzz: initialBuzz({ boardBoot: 'boot', mode }) };
}
const id = (s, name) => s.app.players.find((p) => p.name === name).id;
const run = (s, ...actions) => actions.reduce((st, a) => rootReducer(st, a), s);
const press = (s, name, at) => rootReducer(s, { type: 'buzz/press', payload: { targetId: id(s, name), at } });
const judge = (s, name, result) => rootReducer(s, { type: 'answer/record', payload: { playerId: id(s, name), result } });
const names = (s) => s.buzz.order.map((o) => s.app.players.find((p) => p.id === o.targetId).name);
const current = (s) => s.app.players.find((p) => p.id === s.buzz.current)?.name ?? null;
const wrongOut = (s) => s.buzz.wrongOut.map((w) => s.app.players.find((p) => p.id === w.targetId).name);
const UNDO = { type: 'history/undo' };
const REDO = { type: 'history/redo' };

test('押した順に並び、1番が答える番になる。同じ人の2回目は無視する', () => {
  let s = start();
  s = press(s, 'B', 1000);
  s = press(s, 'A', 1123);
  s = press(s, 'B', 1200);
  assert.deepEqual(names(s), ['B', 'A']);
  assert.equal(current(s), 'B');
  assert.deepEqual(orderRows(s.buzz, s.app).map((r) => r.gapMs), [0, 123]);
});

test('○が受け付けられたら押した順を消し epoch を進める', () => {
  let s = start();
  s = press(s, 'A', 1);
  const epoch = s.buzz.epoch;
  s = judge(s, 'A', 'correct');
  assert.deepEqual(s.buzz.order, []);
  assert.equal(s.buzz.current, null);
  assert.equal(s.buzz.epoch, epoch + 1);
});

test('受け付けられなかった○では押した順を消さない', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = run(s, { type: 'player/toggleLock', payload: { id: id(s, 'B') } });
  const before = s.buzz;
  // ロックは reducer では見ないので、受け付けられないのは終わった問題などのとき。存在しない人で試す
  s = rootReducer(s, { type: 'answer/record', payload: { playerId: 'nobody', result: 'correct' } });
  assert.equal(s.buzz, before);
});

test('✕（次に押した人へ）: 誤答した人は外れ、次の人が答える番。その人はもう押せない', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = press(s, 'B', 2);
  s = judge(s, 'A', 'wrong');
  assert.deepEqual(names(s), ['B']);
  assert.equal(current(s), 'B');
  assert.deepEqual(wrongOut(s), ['A']);
  s = press(s, 'A', 3);
  assert.deepEqual(names(s), ['B']);
  assert.equal(s.buzz.baseAt, 1);
});

test('✕で誰も残らなければ待つ状態に戻り、ほかの人が押せる', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = judge(s, 'A', 'wrong');
  assert.equal(current(s), null);
  s = press(s, 'C', 5);
  assert.equal(current(s), 'C');
});

test('✕（1問1人まで）: 押した順を消し、誤答済みも残さない', () => {
  let s = start('free-circle', ['A', 'B'], 'single');
  s = press(s, 'A', 1);
  s = press(s, 'B', 2);
  s = judge(s, 'A', 'wrong');
  assert.deepEqual(s.buzz.order, []);
  assert.deepEqual(s.buzz.wrongOut, []);
});

test('○で問題が変わると誤答済みが消える', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = judge(s, 'A', 'wrong');
  s = press(s, 'B', 2);
  s = judge(s, 'B', 'correct');
  assert.deepEqual(s.buzz.wrongOut, []);
  assert.equal(canPress(s.app, s.buzz, id(s, 'A')), null);
});

test('リセットは押した順だけ消し、誤答済みは残す', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = judge(s, 'A', 'wrong');
  s = press(s, 'B', 2);
  s = run(s, { type: 'buzz/reset' });
  assert.deepEqual(s.buzz.order, []);
  assert.deepEqual(wrongOut(s), ['A']);
});

test('スルー（問題の数を使うルール）は answer/record で押した順と誤答済みを消す', () => {
  let s = start('m-rest');
  s = press(s, 'A', 1);
  s = judge(s, 'A', 'wrong');
  s = press(s, 'B', 2);
  s = run(s, { type: 'answer/record', payload: { playerId: null, result: 'through' } });
  assert.equal(s.app.questionNo, 1);
  assert.deepEqual(s.buzz.order, []);
  assert.deepEqual(s.buzz.wrongOut, []);
});

test('スルー（問題の数を使わないルール）は buzz/through で消す', () => {
  let s = start('free-circle');
  s = press(s, 'A', 1);
  s = judge(s, 'A', 'wrong');
  s = run(s, { type: 'buzz/through' });
  assert.deepEqual(s.buzz.wrongOut, []);
  assert.deepEqual(s.buzz.order, []);
});

test('換算は早押しを変えない', () => {
  let s = start('point-convert', ['A', 'B']);
  s = judge(s, 'A', 'correct');
  s = press(s, 'B', 1);
  const before = s.buzz;
  s = judge(s, 'A', 'convert');
  assert.notEqual(s.app, undefined);
  assert.deepEqual(s.buzz.order, before.order);
  assert.equal(s.buzz.current, before.current);
});

test('undo で誤った✕を戻すとその人はまた押せる。押した順は変わらない', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = press(s, 'B', 2);
  s = judge(s, 'A', 'wrong');
  s = run(s, UNDO);
  assert.deepEqual(s.buzz.wrongOut, []);
  assert.deepEqual(names(s), ['B']);
  assert.equal(canPress(s.app, s.buzz, id(s, 'A')), null);
  s = run(s, REDO);
  assert.deepEqual(wrongOut(s), ['A']);
});

test('同じ人に✕を2回付けて2回目だけ戻すと、1回目の誤答済みは残る', () => {
  let s = start();
  s = judge(s, 'A', 'wrong');
  s = judge(s, 'A', 'wrong');
  assert.equal(s.buzz.wrongOut.length, 2);
  s = run(s, UNDO);
  assert.deepEqual(wrongOut(s), ['A']);
  assert.equal(s.buzz.wrongOut[0].entryIndex, 0);
});

test('undo で問題番号が変わると誤答済みを空にする', () => {
  let s = start('m-rest');
  s = judge(s, 'A', 'correct');
  s = judge(s, 'B', 'wrong');
  assert.deepEqual(wrongOut(s), ['B']);
  s = run(s, UNDO, UNDO);
  assert.equal(s.app.questionNo, 0);
  assert.deepEqual(s.buzz.wrongOut, []);
});

test('プレイヤーを消すと押した順から外れ、答える番は次の人へ', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = press(s, 'B', 2);
  s = run(s, { type: 'player/remove', payload: { id: id(s, 'A') } });
  assert.deepEqual(names(s), ['B']);
  assert.equal(current(s), 'B');
});

test('答える番の人をロックすると次の人へ', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = press(s, 'B', 2);
  s = run(s, { type: 'player/toggleLock', payload: { id: id(s, 'A') } });
  assert.equal(current(s), 'B');
});

test('ルールの切り替え・スコアリセットは押した順と誤答済みを消す。断られた rule/set では何もしない', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = judge(s, 'B', 'wrong');
  const reset = run(s, { type: 'scores/reset' });
  assert.deepEqual(reset.buzz.order, []);
  assert.deepEqual(reset.buzz.wrongOut, []);

  // AQL で枠が上限を超える rule/set は reducer が断る
  let t = { app: runApp(initialState, setRule('aql', { slots: 2 }), { type: 'team/add', payload: { name: 'T' } }), buzz: initialBuzz() };
  const teamId = t.app.teams[0].id;
  t = run(t, { type: 'slot/add', payload: { teamId, name: 'x' } }, { type: 'slot/add', payload: { teamId, name: 'y' } });
  t = run(t, { type: 'buzz/press', payload: { targetId: t.app.slots[0].id, at: 1 } });
  const refused = run(t, setRule('aql', { slots: 1 }));
  assert.equal(refused, t);
});

test('テスト中の押しは順番に入らない。テストの切り替えで押した順を消す', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = run(s, { type: 'buzz/setTesting', payload: { testing: true } });
  assert.deepEqual(s.buzz.order, []);
  s = press(s, 'B', 2);
  assert.deepEqual(s.buzz.order, []);
});

test('誤答のあとの設定を変えても押した順はそのまま', () => {
  let s = start();
  s = press(s, 'A', 1);
  s = run(s, { type: 'buzz/setMode', payload: { mode: 'single' } });
  assert.equal(s.buzz.mode, 'single');
  assert.deepEqual(names(s), ['A']);
});

test('押せない人（休み・ロック・勝ち抜け）は順番に入らない', () => {
  let s = start();
  s = run(s, { type: 'player/toggleLock', payload: { id: id(s, 'A') } });
  s = press(s, 'A', 1);
  assert.deepEqual(s.buzz.order, []);
});

test('AQL: 解答権のない枠は押せず、個人戦では wrong が2以上でも押せる', () => {
  let s = start('free-circle', ['A']);
  s = judge(s, 'A', 'wrong');
  s = judge(s, 'A', 'wrong');
  assert.equal(canJudge(s.app, id(s, 'A')), null);

  let t = { app: runApp(initialState, setRule('aql'), { type: 'team/add', payload: { name: 'T' } }, { type: 'team/add', payload: { name: 'U' } }), buzz: initialBuzz() };
  t = run(t, { type: 'slot/add', payload: { teamId: t.app.teams[0].id, name: 'x' } }, { type: 'slot/add', payload: { teamId: t.app.teams[0].id, name: 'y' } }, { type: 'slot/add', payload: { teamId: t.app.teams[1].id, name: 'z' } });
  const x = t.app.slots[0].id;
  t = run(t, { type: 'answer/record', payload: { playerId: x, result: 'wrong' } }, { type: 'answer/record', payload: { playerId: x, result: 'wrong' } });
  assert.equal(canJudge(t.app, x), 'slotLocked');
});

test('再読み込み: 押した順と秒差の基準を戻し、問題番号が違えば誤答済みを捨てる', () => {
  let s = start();
  s = press(s, 'A', 1000);
  s = press(s, 'B', 1100);
  s = judge(s, 'A', 'wrong');
  const saved = JSON.parse(JSON.stringify(serializeBuzz(s.buzz)));
  let r = { app: s.app, buzz: restoreBuzz(saved, s.app, { boardBoot: 'new' }) };
  assert.deepEqual(names(r), ['B']);
  assert.deepEqual(wrongOut(r), ['A']);
  assert.equal(r.buzz.boardBoot, 'new');
  r = press(r, 'C', 1250);
  assert.deepEqual(orderRows(r.buzz, r.app).map((x) => x.gapMs), [100, 250]);

  const other = { ...s.app, questionNo: 3 };
  assert.deepEqual(restoreBuzz(saved, other).wrongOut, []);
  assert.deepEqual(restoreBuzz({ order: 'x' }, s.app).order, []);
});

test('キー: O/X/S/R を読み替え、押しっぱなし・修飾キー・入力欄・モーダルは無視', () => {
  const k = (code, extra = {}, ctx) => keyToBuzzAction({ code, target: { tagName: 'BODY' }, ...extra }, ctx);
  assert.equal(k('KeyO'), 'correct');
  assert.equal(k('KeyX'), 'wrong');
  assert.equal(k('KeyS'), 'through');
  assert.equal(k('KeyR'), 'reset');
  assert.equal(k('KeyA'), null);
  assert.equal(k('KeyO', { repeat: true }), null);
  assert.equal(k('KeyO', { ctrlKey: true }), null);
  assert.equal(k('KeyO', { metaKey: true }), null);
  assert.equal(k('KeyO', { target: { tagName: 'INPUT' } }), null);
  assert.equal(k('KeyO', { target: { tagName: 'DIV', isContentEditable: true } }), null);
  assert.equal(k('KeyO', {}, { modalOpen: true }), null);
});

// 性質テスト: 全ルールで、ある程度押し進めた状態を作って確かめる
function* states() {
  for (const rule of RULES) {
    let app;
    if (rule.usesTeams) {
      app = runApp(initialState, setRule(rule.id), { type: 'team/add', payload: { name: 'T' } }, { type: 'team/add', payload: { name: 'U' } });
      for (const [t, n] of [[0, 'a'], [0, 'b'], [1, 'c'], [1, 'd']]) {
        app = appReducer(app, { type: 'slot/add', payload: { teamId: app.teams[t].id, name: n } });
      }
    } else {
      app = runApp(initialState, setRule(rule.id), add('A'), add('B'), add('C'));
    }
    yield app;
    // 決まった並びで○✕を進める（乱数を使わず毎回同じにする）
    const results = ['correct', 'wrong', 'wrong', 'correct', 'wrong', 'correct', 'correct', 'wrong', 'wrong', 'wrong', 'correct', 'correct'];
    for (let i = 0; i < 40; i++) {
      const pool = app[poolKey(app.rule)];
      const target = pool[(i * 7) % pool.length];
      const next = appReducer(app, { type: 'answer/record', payload: { playerId: target.id, result: results[i % results.length] } });
      if (i % 5 === 4 && !rule.usesTeams) app = appReducer(next, { type: 'player/toggleLock', payload: { id: target.id } });
      else app = next;
      yield app;
    }
  }
}

test('性質: canJudge が null の人への○と✕は applyAnswer が受け付ける', () => {
  let checked = 0;
  for (const app of states()) {
    const pool = app[poolKey(app.rule)];
    for (const p of pool) {
      if (canJudge(app, p.id) != null) continue;
      for (const result of ['correct', 'wrong']) {
        assert.notEqual(applyAnswer(app.rule, pool, app.questionNo, p.id, result), null, `${app.rule.id} ${result}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 100);
});

test('性質: 以前のカードの無効化の条件と canJudge が一致する', async () => {
  const { isResting, isOver, isDecided, isActive, FINISH_WON, FINISH_OUT } = await import('../src/rules/index.js');
  const { isSlotLocked } = await import('../src/rules/aql.js');
  for (const app of states()) {
    const pool = app[poolKey(app.rule)];
    for (const p of pool) {
      let old;
      if (getRule(app.rule.id).usesTeams) {
        old = isOver(app.rule, app.questionNo) || isDecided(app.rule, pool) || isSlotLocked(p) || !isActive(p);
      } else {
        const finished = p.finish === FINISH_WON || p.finish === FINISH_OUT;
        old = (p.locked ?? false) || finished || isOver(app.rule, app.questionNo) || isResting(p, app.questionNo);
      }
      assert.equal(canJudge(app, p.id) != null, old, `${app.rule.id} ${p.id}`);
    }
  }
});

test('入れる前に付いた✕は、早押しを入れたときに消える', () => {
  let s = start();
  s = judge(s, 'A', 'wrong');
  assert.deepEqual(wrongOut(s), ['A']);
  s = run(s, { type: 'buzz/enable' });
  assert.deepEqual(s.buzz.wrongOut, []);
});

test('問題の数を使わないルールでも、○の redo で誤答済みが消える', () => {
  let s = start();
  s = judge(s, 'A', 'wrong');
  s = judge(s, 'B', 'correct');
  s = run(s, UNDO, UNDO, REDO, REDO);
  assert.deepEqual(s.buzz.wrongOut, []);
});

test('着順は 1st 2nd 3rd 4th … 11th 12th 13th 21st 22nd 111th と書く', () => {
  const cases = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', 10: '10th', 11: '11th', 12: '12th', 13: '13th', 21: '21st', 22: '22nd', 23: '23rd', 101: '101st', 111: '111th', 112: '112th' };
  for (const [n, want] of Object.entries(cases)) assert.equal(ordinal(Number(n)), want);
});
