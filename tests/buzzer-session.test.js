import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createNet } from './fakeNet.js';
import { createStore } from '../src/store/store.js';
import { rootReducer } from '../src/store/root.js';
import { appReducer } from '../src/store/reducer.js';
import { initialState } from '../src/store/initialState.js';
import { initialBuzz } from '../src/buzzer/logic.js';
import { createBoardSession } from '../src/buzzer/sessionBoard.js';
import { createPhoneSession } from '../src/buzzer/sessionPhone.js';
import { splitMessage, createJoiner, msg } from '../src/buzzer/protocol.js';

const ROOM = 'room1';

function setup({ ruleId = 'free-circle', names = ['A', 'B', 'C'], maxPlayers, maxViewers, buzz } = {}) {
  const clock = createClock();
  const net = createNet(clock);
  let app = appReducer(initialState, { type: 'rule/set', payload: { id: ruleId, params: {} } });
  for (const n of names) app = appReducer(app, { type: 'player/add', payload: { name: n } });
  const store = createStore(rootReducer, { app, buzz: buzz ?? initialBuzz({ boardBoot: 'boot1' }) });
  const board = createBoardSession({ store, createTransport: net.createTransport, roomId: ROOM, clock, maxPlayers, maxViewers });
  const phones = [];
  function phone({ clientId = `client${phones.length + 1}`, role = 'player', binding = null } = {}) {
    const conns = [];
    const createTransport = (opts) => {
      const t = net.createTransport(opts);
      const connect = t.connect;
      t.connect = (peerId) => {
        const id = connect(peerId);
        conns.push(id);
        return id;
      };
      return t;
    };
    const saved = [];
    const p = createPhoneSession({ createTransport, roomId: ROOM, clientId, role, binding, clock, random: () => 0, onSave: (v) => saved.push(v) });
    p.conns = conns;
    p.saved = saved;
    p.start();
    phones.push(p);
    return p;
  }
  const pid = (name) => store.getState().app.players.find((p) => p.name === name).id;
  const bind = (p, name) => p.select({ kind: 'player', playerId: pid(name) });
  const order = () => store.getState().buzz.order.map((o) => store.getState().app.players.find((p) => p.id === o.targetId).name);
  const host = (opts = {}) => phone({ role: 'host', ...opts });
  return { clock, net, store, board, phone, host, pid, bind, order, settle: (ms = 50) => clock.advance(ms) };
}

const lastConn = (p) => p.conns.at(-1);

test('press → 順番 → ○ → view が子機へ届く', () => {
  const t = setup();
  const a = t.phone();
  const b = t.phone();
  t.settle();
  assert.equal(a.getState().link, 'open');
  assert.equal(a.getState().roster.players.length, 3);
  t.bind(a, 'A');
  t.bind(b, 'B');
  t.settle();
  assert.equal(a.getState().view.status.kind, 'ready');
  assert.equal(a.getState().view.me.name, 'A');

  b.press();
  t.clock.advance(1);
  a.press();
  t.settle();
  assert.deepEqual(t.order(), ['B', 'A']);
  assert.equal(b.getState().view.status.n, 1);
  assert.equal(a.getState().view.status.n, 2);
  assert.ok(a.getState().view.status.gapMs >= 1);
  assert.equal(a.getState().notice, null);

  t.store.dispatch({ type: 'answer/record', payload: { playerId: t.pid('B'), result: 'correct' } });
  t.settle();
  assert.deepEqual(t.order(), []);
  assert.equal(b.getState().view.status.kind, 'ready');
  assert.equal(b.getState().view.me.score, '○1 ✕0');
});

test('送信待ちに詰まって問題が変わったあとに届いた押しは捨て、子機に押し直しを促す', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  t.net.hold(lastConn(a), 'ab');
  a.press();
  t.store.dispatch({ type: 'answer/record', payload: { playerId: t.pid('B'), result: 'correct' } });
  t.settle();
  t.net.release(lastConn(a), 'ab');
  t.settle();
  assert.deepEqual(t.order(), []);
  assert.equal(a.getState().notice, 'stale');
  assert.equal(a.getState().view.status.kind, 'ready');
});

test('同じ押しが2回届いても1件。ack が来なければ「確かめられません」', () => {
  const t = setup();
  const a = t.phone();
  const b = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.bind(b, 'B');
  t.settle();
  a.press();
  t.settle();
  t.net.duplicateLast(lastConn(a), 'ab');
  t.settle();
  assert.deepEqual(t.order(), ['A']);

  t.net.hold(lastConn(b), 'ab');
  b.press();
  t.clock.advance(1600);
  assert.equal(b.getState().notice, 'unconfirmed');
});

test('つなぎ直しの新旧が交差しても、古い close と古い押しは新しい接続を壊さない', () => {
  const t = setup();
  const a = t.phone({ clientId: 'same' });
  t.settle();
  t.bind(a, 'A');
  t.settle();
  const oldConn = lastConn(a);
  // 古い接続からの押しを止めておき、同じ clientId の別の子機（作り直した Peer）が入る
  t.net.hold(oldConn, 'ab');
  a.press();
  const a2 = t.phone({ clientId: 'same', binding: { kind: 'player', playerId: t.pid('A') } });
  t.settle();
  assert.equal(a2.getState().view.me.name, 'A');
  // 入れ替えで古い接続は閉じられ、遅れていた押しは届かない
  t.net.release(oldConn, 'ab');
  t.settle();
  assert.deepEqual(t.order(), []);
  const info = t.board.getInfo().clients;
  assert.equal(info.length, 1);
  assert.equal(info[0].connected, true);
  a.destroy();
  t.settle(100);
  assert.equal(t.board.getInfo().clients[0].connected, true);
  a2.press();
  t.settle();
  assert.deepEqual(t.order(), ['A']);
});

test('同じ人を2台目が選んだら、前の子機は未選択に戻る', () => {
  const t = setup();
  const a = t.phone();
  const b = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  t.bind(b, 'A');
  t.settle();
  assert.equal(a.getState().binding, null);
  assert.equal(a.getState().notice, 'replaced');
  assert.equal(a.getState().view.status.kind, 'unbound');
  assert.equal(b.getState().view.me.name, 'A');
});

test('つなぎ直しで出した前の人が別の子機のものなら取り返さない', () => {
  const t = setup();
  const b = t.phone();
  t.settle();
  t.bind(b, 'A');
  t.settle();
  const a = t.phone({ binding: { kind: 'player', playerId: t.pid('A') } });
  t.settle();
  assert.equal(a.getState().binding, null);
  assert.equal(b.getState().view.me.name, 'A');
});

test('定員を超えた子機は断る。満員でも同じ子機の入り直しは通す', () => {
  const t = setup({ maxPlayers: 2 });
  const a = t.phone({ clientId: 'a' });
  t.phone({ clientId: 'b' });
  t.settle();
  const c = t.phone({ clientId: 'c' });
  t.settle(1000);
  assert.equal(c.getState().link, 'stopped');
  assert.equal(c.getState().stopReason, 'full');
  const a2 = t.phone({ clientId: 'a' });
  t.settle();
  assert.equal(a2.getState().link, 'open');
  assert.equal(a2.getState().roster.players.length, 3);
  a.destroy();
});

test('一覧に無い名前を足す（個人戦）。同じ名前は断る', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  a.addName('  新人  ');
  t.settle();
  assert.equal(a.getState().view.me.name, '新人');
  assert.deepEqual(a.getState().binding, { kind: 'player', playerId: t.pid('新人') });
  assert.deepEqual(a.saved.at(-1).binding, { kind: 'player', playerId: t.pid('新人') });
  const b = t.phone();
  t.settle();
  b.addName('新人');
  t.settle();
  assert.equal(b.getState().error, 'nameTaken');
});

test('AQL: 空きのある枠に入る。空きが無ければ slotFull', () => {
  const t = setup({ ruleId: 'aql', names: [] });
  t.store.dispatch({ type: 'rule/set', payload: { id: 'aql', params: { members: 2 } } });
  t.store.dispatch({ type: 'team/add', payload: { name: 'T' } });
  const teamId = t.store.getState().app.teams.find((x) => x.name === 'T').id;
  t.store.dispatch({ type: 'slot/add', payload: { teamId, name: 'x' } });
  const a = t.phone();
  const b = t.phone();
  t.settle();
  assert.equal(a.getState().roster.kind, 'teams');
  a.addName('y', teamId);
  t.settle();
  assert.equal(a.getState().view.me.name, 'y（T）');
  assert.equal(a.getState().binding.name, 'y');
  assert.deepEqual(t.store.getState().app.slots[0].members, ['x', 'y']);
  b.addName('z', teamId);
  t.settle();
  assert.equal(b.getState().error, 'slotFull');
  a.press();
  t.settle();
  assert.equal(t.store.getState().buzz.order[0].targetId, t.store.getState().app.slots[0].id);
});

test('ボードで人を消したら、その子機は選び直し', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  t.store.dispatch({ type: 'player/remove', payload: { id: t.pid('A') } });
  t.settle();
  assert.equal(a.getState().binding, null);
  assert.equal(a.getState().roster.players.length, 2);
});

test('テスト中の押しは順番に入らず、一覧のその子機が光る', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.store.dispatch({ type: 'buzz/setTesting', payload: { testing: true } });
  t.settle();
  assert.equal(a.getState().view.status.kind, 'test');
  a.press();
  t.settle();
  assert.deepEqual(t.order(), []);
  assert.ok(t.board.getInfo().clients[0].flashAt > 0);
});

test('生存確認: 返事が無いと5秒で知らせ、15秒で作り直してつなぎ直す。ボードは6秒で切れた扱い', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  const first = lastConn(a);
  t.net.blackhole(first);
  t.clock.advance(6000);
  assert.equal(a.getState().noReply, true);
  t.clock.advance(1500);
  assert.equal(t.board.getInfo().clients[0].alive, false);
  t.clock.advance(9000);
  t.settle(3000);
  assert.equal(a.getState().link, 'open');
  assert.notEqual(lastConn(a), first);
  assert.equal(a.getState().view.me.name, 'A');
  assert.equal(t.board.getInfo().clients[0].alive, true);
});

test('ボードのスリープ復帰ではタイマーの空きを見て、一斉に切れた扱いにしない', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.clock.jump(30000);
  t.clock.advance(1000);
  assert.equal(t.board.getInfo().clients[0].alive, true);
  a.destroy();
});

test('つなぐ手続きのサービスが止まっても、つながっている子機は押し続けられる', () => {
  const t = setup();
  const a = t.phone();
  const b = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.bind(b, 'B');
  t.settle();
  t.net.setSignaling(false);
  a.press();
  b.press();
  t.settle();
  assert.deepEqual(t.order(), ['A', 'B']);
  const c = t.phone();
  t.settle(200);
  assert.notEqual(c.getState().link, 'open');
});

test('ボードを再読み込み: 子機は自動で戻り、前の起動の押しは捨てる', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  t.net.hold(lastConn(a), 'ab');
  a.press();
  // ボードを閉じて同じ部屋で開き直す（新しい boardBoot）
  t.board.stop();
  t.store.dispatch({ type: 'buzz/disable' });
  const store2 = createStore(rootReducer, { app: t.store.getState().app, buzz: initialBuzz({ boardBoot: 'boot2' }) });
  const board2 = createBoardSession({ store: store2, createTransport: t.net.createTransport, roomId: ROOM, clock: t.clock });
  t.clock.advance(5000);
  assert.equal(a.getState().link, 'open');
  assert.equal(a.getState().view.boardBoot, 'boot2');
  assert.equal(a.getState().view.me.name, 'A');
  assert.deepEqual(store2.getState().buzz.order, []);
  a.press();
  t.settle();
  assert.equal(store2.getState().buzz.order.length, 1);
  board2.stop();
});

test('前の起動の ID が残っていたら3秒おきに再試行する', () => {
  const t = setup();
  t.settle();
  const store2 = createStore(rootReducer, { app: t.store.getState().app, buzz: initialBuzz() });
  const board2 = createBoardSession({ store: store2, createTransport: t.net.createTransport, roomId: ROOM, clock: t.clock });
  t.settle();
  assert.equal(board2.getInfo().status, 'waitingId');
  t.board.stop();
  t.clock.advance(3100);
  assert.equal(board2.getInfo().status, 'ready');
  board2.stop();
});

test('見るだけの子機には点数と押した順が届く。名簿が大きくても分けて届く', () => {
  const many = Array.from({ length: 400 }, (_, i) => `参加者${'あ'.repeat(20)}${i}`);
  const t = setup({ names: many });
  const v = t.phone({ role: 'viewer' });
  const a = t.phone();
  t.settle();
  assert.equal(a.getState().roster.players.length, 400);
  assert.equal(v.getState().watch.rows.length, 400);
  a.select({ kind: 'player', playerId: t.pid(many[0]) });
  t.settle();
  a.press();
  t.settle();
  assert.equal(v.getState().watch.order[0].name, many[0]);
});

test('分割と組み立て', () => {
  const big = msg('roster', { kind: 'players', players: Array.from({ length: 1000 }, (_, i) => ({ id: `id${i}`, name: `なまえ😀${i}` })) });
  const parts = splitMessage(big, 7);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(new TextEncoder().encode(JSON.stringify(p)).length < 16300);
  const join = createJoiner();
  let out = null;
  for (const p of parts) out = join(JSON.parse(JSON.stringify(p))) ?? out;
  assert.deepEqual(out, big);
});

test('同じページで止めて入れ直しても、子機は新しい表示を受け取って押せる', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  // 何度か押して rev を進める
  for (let i = 0; i < 5; i++) {
    a.press();
    t.settle();
    t.store.dispatch({ type: 'answer/record', payload: { playerId: t.pid('A'), result: 'correct' } });
    t.settle();
  }
  t.board.stop();
  t.store.dispatch({ type: 'buzz/disable' });
  t.store.dispatch({ type: 'answer/record', payload: { playerId: t.pid('B'), result: 'correct' } });
  const board2 = createBoardSession({ store: t.store, createTransport: t.net.createTransport, roomId: ROOM, clock: t.clock });
  t.clock.advance(8000);
  assert.equal(a.getState().link, 'open');
  assert.equal(a.getState().view.epoch, t.store.getState().buzz.epoch);
  a.press();
  t.settle();
  assert.deepEqual(t.order(), ['A']);
  assert.notEqual(a.getState().notice, 'stale');
  board2.stop();
});

test('シグナリングがつなぎ直っても、子機はつながっている接続を捨てない', () => {
  const t = setup();
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  const before = a.conns.length;
  t.net.resignal();
  t.net.resignal();
  t.settle();
  assert.equal(a.conns.length, before);
  a.press();
  t.settle();
  assert.deepEqual(t.order(), ['A']);
  // ping が増えていない: 2秒で1回だけ届く
  const link = t.net.links.get(lastConn(a));
  const pings = () => link.sent.ab.filter((m) => m.t === 'ping').length;
  const n0 = pings();
  t.clock.advance(2000);
  assert.equal(pings() - n0, 1);
});

// ---- 司会のリモコン ----

test('司会は参加用の QR から選んで入り、答える番を見て○✕・スルー・リセット・元に戻すを送れる', () => {
  const t = setup();
  const a = t.phone();
  const b = t.phone();
  const h = t.host({ clientId: 'host1' });
  t.settle();
  t.bind(a, 'A');
  t.bind(b, 'B');
  t.settle();
  assert.equal(h.getState().link, 'open');
  assert.equal(h.getState().remote.current, null);
  assert.equal(t.board.getInfo().clients[0].role, 'host');
  assert.equal(t.board.getInfo().clients[0].name, '司会');

  a.press();
  t.clock.advance(1);
  b.press();
  t.settle();
  const r = h.getState().remote;
  assert.equal(r.current.name, 'A');
  assert.equal(r.canJudge, true);
  assert.deepEqual(r.order.map((o) => o.name), ['A', 'B']);

  h.command('wrong');
  t.settle();
  assert.equal(h.getState().remote.current.name, 'B');
  h.command('correct');
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'B').correct, 1);
  assert.deepEqual(t.order(), []);

  h.command('undo');
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'B').correct, 0);
  h.command('redo');
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'B').correct, 1);

  a.press();
  t.settle();
  h.command('reset');
  t.settle();
  assert.deepEqual(t.order(), []);
  assert.equal(h.getState().notice, null);
});

test('司会の○の二度押しは次の人に効かない（遅れて届いた操作は捨てて今の表示を返す）', () => {
  const t = setup();
  const a = t.phone();
  const h = t.host();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  a.press();
  t.settle();
  h.command('correct');
  h.command('correct'); // 表示が届く前にもう一度
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'A').correct, 1);
  // 次の問題でまた A が答える番になっても、古い画面からの○は効かない
  a.press();
  t.settle();
  assert.equal(h.getState().remote.current.name, 'A');
  t.net.hold(lastConn(h), 'ab');
  h.command('correct');
  t.store.dispatch({ type: 'answer/record', payload: { playerId: t.pid('A'), result: 'correct' } });
  a.press();
  t.settle();
  t.net.release(lastConn(h), 'ab');
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'A').correct, 2);
  assert.equal(h.getState().notice, 'stale');
});

test('誤答（次に押した人へ）のあと undo した直後の古い✕は効かない', () => {
  const t = setup();
  const a = t.phone();
  const h = t.host();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  a.press();
  t.settle();
  t.net.hold(lastConn(h), 'ab');
  h.command('wrong');
  // ボードで✕ → 元に戻す → A が押し直す（epoch は変わらない）
  t.store.dispatch({ type: 'answer/record', payload: { playerId: t.pid('A'), result: 'wrong' } });
  t.store.dispatch({ type: 'history/undo' });
  t.store.dispatch({ type: 'history/redo' });
  t.store.dispatch({ type: 'history/undo' });
  a.press();
  t.settle();
  t.net.release(lastConn(h), 'ab');
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'A').wrong, 0);
});

test('司会は押せず、名前の一覧も受け取らない。問題文は表示中のときだけ届く', () => {
  const t = setup();
  const h = t.host();
  t.settle();
  assert.equal(h.press(), false);
  assert.equal(h.getState().roster, null);
  assert.equal(h.getState().view, null);
  assert.equal(h.getState().remote.question, null);
  t.store.dispatch({ type: 'questions/import', payload: { questions: [{ no: '1', question: 'Q1', answer: 'A1', note: '' }] } });
  t.settle();
  const q = t.store.getState().app.currentIndex >= 0 ? 'Q1' : null;
  assert.equal(h.getState().remote.question?.question ?? null, q);
});

test('誰も押していない画面からのスルー・リセットは、届く直前の押しを消さない', () => {
  const t = setup({ ruleId: 'free-circle' });
  const a = t.phone();
  const h = t.host();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  const qBefore = t.store.getState().app.questionNo;
  t.net.hold(lastConn(h), 'ab');
  h.command('reset');
  a.press();
  t.settle();
  t.net.release(lastConn(h), 'ab');
  t.settle();
  assert.deepEqual(t.order(), ['A']);
  assert.equal(t.store.getState().app.questionNo, qBefore);
  assert.equal(h.getState().notice, 'stale');
});

test('司会の二度押しは返事を待つあいだ送らず、取り消しの知らせも出ない', () => {
  const t = setup({ buzz: { ...initialBuzz({ boardBoot: 'boot1' }), mode: 'endless' } });
  const a = t.phone();
  const b = t.phone();
  const h = t.host();
  t.settle();
  t.bind(a, 'A');
  t.bind(b, 'B');
  t.settle();
  a.press();
  t.clock.advance(1);
  b.press();
  t.settle();
  assert.equal(h.command('wrong'), true);
  assert.equal(h.command('wrong'), false);
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'A').wrong, 1);
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'B').wrong, 0);
  assert.equal(h.getState().notice, null);
  assert.equal(h.getState().remote.current.name, 'B');
});

test('司会は押していない人にも全員の一覧から○✕を付けられる', () => {
  const t = setup();
  const h = t.host();
  t.settle();
  const r = h.getState().remote;
  assert.deepEqual(r.people.map((p) => p.name), ['A', 'B', 'C']);
  assert.equal(r.people.every((p) => p.canJudge), true);
  h.command('correct', t.pid('B'));
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'B').correct, 1);
  assert.equal(h.getState().remote.people.find((p) => p.name === 'B').score, '○1 ✕0');
  // 答える番がいなくても、一覧を見ずに○だけを送ることはできない
  assert.equal(h.command('correct'), true);
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'B').correct, 1);
});

test('押す画面と司会のリモコンに、ボードのカードと同じ札と1行が届く', () => {
  const t = setup({ ruleId: 'pass' });
  const a = t.phone();
  const h = t.host();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  assert.deepEqual(a.getState().view.me.badges, []);
  for (let i = 0; i < 3; i++) h.command('correct', t.pid('A')) && t.settle();
  // A が通過席に上がると、ほかの人に阻止権の札が付く
  const people = h.getState().remote.people;
  assert.deepEqual(people.find((p) => p.name === 'B').badges.map((b) => b.label), ['阻止権']);
  // ボードでは上の段へ移す通過席の人は、スマホでは札で見せる
  assert.deepEqual(people.find((p) => p.name === 'A').badges.map((b) => b.label), ['通過席']);
  assert.deepEqual(a.getState().view.me.badges.map((b) => b.label), ['通過席']);
  // 通過席で○なら勝ち抜け。押す画面にも「1抜け」が届く
  h.command('correct', t.pid('A'));
  t.settle();
  assert.deepEqual(a.getState().view.me.badges.map((b) => b.label), ['1抜け']);
  assert.deepEqual(h.getState().remote.people.find((p) => p.name === 'A').badges.map((b) => b.label), ['1抜け']);
});

test('押す画面に、今誤答したら付く数（点の下の1行）が届く', () => {
  const t = setup({ ruleId: 'swedish10' });
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  assert.equal(a.getState().view.me.sub, '誤答で1✕');
  t.store.dispatch({ type: 'answer/record', payload: { playerId: t.pid('A'), result: 'correct' } });
  t.settle();
  assert.equal(a.getState().view.me.sub, '誤答で2✕');
});

test('司会のリモコンに、元に戻せる直前の操作が届く', () => {
  const t = setup({ ruleId: 'freeze10' });
  const h = t.host();
  t.settle();
  assert.equal(h.getState().remote.last, null);
  h.command('wrong', t.pid('B'));
  t.settle();
  assert.deepEqual(h.getState().remote.last, { result: 'wrong', name: 'B' });
  h.command('through');
  t.settle();
  assert.deepEqual(h.getState().remote.last, { result: 'through', name: '' });
  h.command('undo');
  t.settle();
  assert.deepEqual(h.getState().remote.last, { result: 'wrong', name: 'B' });
  h.command('undo');
  t.settle();
  assert.equal(h.getState().remote.last, null);
});

test('司会はポイント換算の換算もリモコンからできる。ためた○が無い人の換算は受け付けない', () => {
  const t = setup({ ruleId: 'point-convert' });
  const h = t.host();
  t.settle();
  assert.equal(h.getState().remote.hasConvert, true);
  assert.equal(h.getState().remote.people.every((p) => !p.canConvert), true);
  h.command('correct', t.pid('A'));
  t.settle();
  h.command('correct', t.pid('A'));
  t.settle();
  assert.equal(h.getState().remote.people.find((p) => p.name === 'A').canConvert, true);
  h.command('convert', t.pid('A'));
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'A').score, 4);
  assert.deepEqual(h.getState().remote.last, { result: 'convert', name: 'A' });
  // ためた○が無い人と、人を決めない換算は何も変えない
  h.command('convert', t.pid('B'));
  t.settle();
  h.command('convert');
  t.settle();
  assert.equal(t.store.getState().app.players.find((p) => p.name === 'B').score, 0);
  assert.equal(t.store.getState().app.history.length, 3);
  // 換算の無いルールでは出さない
  const u = setup();
  const h2 = u.host();
  u.settle();
  assert.equal(h2.getState().remote.hasConvert, false);
});

test('司会は1台だけ。つながっている司会がいれば2台目は役割を選び直す。切れた司会の席は空く', () => {
  const t = setup();
  const h1 = t.host({ clientId: 'host1' });
  t.settle();
  const h2 = t.host({ clientId: 'host2' });
  t.settle();
  assert.equal(h1.getState().remote != null, true);
  assert.equal(h2.getState().role, null);
  assert.equal(h2.getState().error, 'hostTaken');
  assert.equal(h2.getState().link, 'open');
  assert.deepEqual(h2.saved.at(-1), { role: null, binding: null });
  assert.equal(t.board.getInfo().clients.filter((c) => c.role === 'host').length, 1);
  // 観戦にはなれる
  h2.setRole('viewer');
  t.settle();
  assert.ok(h2.getState().watch);
  // 司会のスマホが切れたら、別のスマホが司会になれる
  h1.destroy();
  t.net.cut(lastConn(h1));
  t.settle(500);
  h2.setRole('host');
  t.settle();
  assert.equal(h2.getState().role, 'host');
  assert.ok(h2.getState().remote);
  assert.equal(t.board.getInfo().clients.filter((c) => c.role === 'host').length, 1);
});

test('観戦のスマホが司会を選んでも、司会がいれば選び直しになる。頼んで許可されれば司会になる', () => {
  const t = setup();
  const h1 = t.host({ clientId: 'host1' });
  const v = t.phone({ clientId: 'v1', role: 'viewer' });
  t.settle();
  assert.ok(v.getState().watch);
  // 観戦の画面の「司会にする」
  v.setRole('host');
  t.settle();
  assert.equal(v.getState().role, null);
  assert.equal(v.getState().error, 'hostTaken');
  assert.equal(v.getState().link, 'open');
  assert.deepEqual(t.board.getInfo().clients.filter((c) => c.role === 'host').map((c) => c.clientId), ['host1']);
  assert.equal(v.askHost(), true);
  t.settle();
  h1.answerAsk('v1', true);
  t.settle();
  assert.equal(v.getState().role, 'host');
  assert.ok(v.getState().remote);
  assert.deepEqual(t.board.getInfo().clients.filter((c) => c.role === 'host').map((c) => c.clientId), ['v1']);
  assert.equal(h1.getState().role, 'viewer');
});

test('司会の交代は今の司会に頼み、許可されたら移る。前の司会は観戦になる', () => {
  const t = setup();
  const h1 = t.host({ clientId: 'host1' });
  t.settle();
  const h2 = t.host({ clientId: 'host2' });
  t.settle();
  assert.equal(h2.getState().error, 'hostTaken');
  assert.equal(h2.askHost(), true);
  t.settle();
  assert.equal(h2.getState().hostAsk, true);
  assert.equal(h2.getState().role, null);
  assert.deepEqual(h1.getState().remote.ask, { id: 'host2', count: 1 });
  // 待っているあいだも返事が届くので、つなぎ直さない
  t.settle(20000);
  assert.equal(h2.conns.length, 1);
  assert.equal(h2.getState().hostAsk, true);
  // 許可すると司会が移る
  h1.answerAsk('host2', true);
  t.settle();
  assert.equal(h2.getState().role, 'host');
  assert.equal(h2.getState().hostAsk, false);
  assert.ok(h2.getState().remote);
  assert.deepEqual(h2.saved.at(-1), { role: 'host', binding: null });
  assert.equal(h1.getState().role, 'viewer');
  assert.equal(h1.getState().error, 'hostMoved');
  assert.ok(h1.getState().watch);
  const hosts = t.board.getInfo().clients.filter((c) => c.role === 'host');
  assert.deepEqual(hosts.map((c) => c.clientId), ['host2']);
  // 新しい司会のリモコンで操作できる
  assert.equal(h2.getState().remote.ask, null);
  assert.equal(h2.command('reset'), true);
});

test('司会の交代を断ると、頼んだスマホは役割を選び直せる。押す側を選べば頼みは消える', () => {
  const t = setup();
  const h1 = t.host({ clientId: 'host1' });
  t.settle();
  const h2 = t.host({ clientId: 'host2' });
  t.settle();
  h2.askHost();
  t.settle();
  h1.answerAsk('host2', false);
  t.settle();
  assert.equal(h2.getState().error, 'hostDenied');
  assert.equal(h2.getState().hostAsk, false);
  assert.equal(h1.getState().remote.ask, null);
  assert.equal(h1.getState().role, 'host');
  // もう一度頼んでから押す側に変えると、司会のリモコンから頼みが消える
  h2.askHost();
  t.settle();
  assert.ok(h1.getState().remote.ask);
  h2.setRole('player');
  t.settle();
  assert.equal(h1.getState().remote.ask, null);
  // 消えた頼みに許可しても何も起きない
  h1.answerAsk('host2', true);
  t.settle();
  assert.equal(h1.getState().role, 'host');
  assert.equal(h2.getState().role, 'player');
});

test('司会の交代を頼んでいるあいだに司会が切れたら、頼んだスマホが司会になる', () => {
  const t = setup();
  const h1 = t.host({ clientId: 'host1' });
  t.settle();
  const h2 = t.host({ clientId: 'host2' });
  t.settle();
  h2.askHost();
  t.settle();
  h1.destroy();
  t.net.cut(lastConn(h1));
  t.settle(500);
  assert.equal(h2.getState().role, 'host');
  assert.ok(h2.getState().remote);
  assert.deepEqual(t.board.getInfo().clients.filter((c) => c.role === 'host').map((c) => c.clientId), ['host2']);
});

// ---- 同じ会場の全員がシグナリングへつなぎに行き続けると、回線ごと断られる（docs/decisions/015） ----
function countDials(t) {
  const make = t.net.createTransport;
  const count = { n: 0, hook: null };
  t.net.createTransport = (opts) => {
    if (opts.id == null) count.n++;
    const tr = make(opts);
    return count.hook ? count.hook(tr) : tr;
  };
  return count;
}

test('ボードが10分居なくても、子機はシグナリングへつなぎ直さずに呼び続け、戻ればつながる', () => {
  const t = setup();
  const dials = countDials(t);
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  t.board.stop();
  t.clock.advance(600000);
  assert.notEqual(a.getState().link, 'open');
  assert.equal(dials.n, 1);
  const store2 = createStore(rootReducer, { app: t.store.getState().app, buzz: initialBuzz({ boardBoot: 'boot2' }) });
  const board2 = createBoardSession({ store: store2, createTransport: t.net.createTransport, roomId: ROOM, clock: t.clock });
  t.clock.advance(12000);
  assert.equal(a.getState().link, 'open');
  assert.equal(a.getState().view.me.name, 'A');
  assert.equal(dials.n, 1);
  board2.stop();
});

test('シグナリングも切れているときは Peer ごと作り直す', () => {
  const t = setup();
  const dials = countDials(t);
  const a = t.phone();
  t.settle();
  t.bind(a, 'A');
  t.settle();
  for (const ep of t.net.peers.values()) if (ep.id.startsWith('phone')) ep.emit('signaling', 'disconnected');
  t.net.cut(lastConn(a));
  t.clock.advance(3000);
  assert.equal(dials.n, 2);
  assert.equal(a.getState().link, 'open');
});

test('呼び直しにも確かめる呼び出しにも返事が無ければ、Peer ごと作り直す', () => {
  const t = setup();
  const dials = countDials(t);
  let silent = false;
  dials.hook = (tr) => {
    const connect = tr.connect;
    tr.connect = (id) => (silent ? 'silent' : connect(id));
    return tr;
  };
  const a = t.phone();
  t.settle();
  silent = true;
  t.net.cut(lastConn(a));
  t.clock.advance(2000);
  assert.equal(dials.n, 1);
  t.clock.advance(12000);
  silent = false;
  t.clock.advance(8000);
  assert.equal(dials.n, 2);
  assert.equal(a.getState().link, 'open');
});

test('画面が前に戻った直後に切れたら、待たずに Peer ごと1回だけ作り直す', () => {
  const t = setup();
  const dials = countDials(t);
  const a = t.phone();
  t.settle();
  a.foreground();
  t.clock.advance(1000);
  t.net.cut(lastConn(a));
  t.settle(200);
  assert.equal(dials.n, 2);
  assert.equal(a.getState().link, 'open');
  t.net.cut(lastConn(a));
  t.clock.advance(3000);
  assert.equal(dials.n, 2);
  assert.equal(a.getState().link, 'open');
});

test('つながっているあいだと、シグナリングの線が生きているあいだは、電波が戻っても作り直さない', () => {
  const t = setup();
  const dials = countDials(t);
  const a = t.phone();
  t.settle();
  a.online();
  t.settle();
  assert.equal(dials.n, 1);
  assert.equal(a.getState().link, 'open');
  // ボードが閉じていて、呼び直しを待っている
  t.board.stop();
  t.clock.advance(20000);
  for (let i = 0; i < 30; i++) {
    a.online();
    t.clock.advance(1000);
  }
  assert.equal(dials.n, 1);
});

test('切れたと気づく前に電波が戻っても、そのあとの失敗は見張りを待たずに試し直す', () => {
  const t = setup();
  const dials = countDials(t);
  let signaling = null;
  dials.hook = (tr) => {
    const on = tr.on;
    tr.on = (ev, fn) => {
      if (ev === 'signaling') signaling = fn;
      return on(ev, fn);
    };
    return tr;
  };
  const a = t.phone();
  t.settle();
  assert.equal(a.getState().link, 'open');
  t.net.setSignaling(false);
  signaling('disconnected');
  a.online();
  t.clock.advance(1000);
  t.net.cut(lastConn(a));
  t.clock.advance(1500); // 1秒後に作り直して失敗する
  assert.equal(dials.n, 2);
  t.net.setSignaling(true);
  t.clock.advance(3000);
  assert.equal(dials.n, 3);
  assert.equal(a.getState().link, 'open');
});

test('つながりかけでシグナリングだけ切れたときは、電波や画面が戻っても捨てずに待つ', () => {
  const t = setup();
  const dials = countDials(t);
  let ep = null;
  dials.hook = (tr) => {
    const on = tr.on;
    tr.on = (ev, fn) => {
      if (ev === 'signaling') ep = fn;
      return on(ev, fn);
    };
    return tr;
  };
  t.net.setOpenDelay(3000);
  t.settle();
  const a = t.phone();
  t.settle(1000);
  ep('disconnected');
  assert.equal(a.getState().link, 'connecting');
  a.online();
  a.foreground();
  t.clock.advance(3000);
  assert.equal(dials.n, 1);
  assert.equal(a.getState().link, 'open');
});

for (const wake of ['online', 'foreground']) {
  test(`つなぎに行って失敗したまま止まっているときも、${wake} で待たずに1回だけつなぎ直す`, () => {
    const t = setup();
    const dials = countDials(t);
    t.settle();
    t.net.setSignaling(false);
    const a = t.phone();
    t.settle(1000);
    assert.equal(a.getState().link, 'connecting');
    assert.equal(a.getState().signaling, 'disconnected');
    t.net.setSignaling(true);
    const before = dials.n;
    a[wake]();
    a[wake]();
    t.settle(200);
    assert.equal(dials.n, before + 1);
    assert.equal(a.getState().link, 'open');
  });
}

test('電波が戻った直後の失敗は、見張りを待たずに試し直す。10秒を過ぎたら増やさない', () => {
  const t = setup();
  const dials = countDials(t);
  t.settle();
  t.net.setSignaling(false);
  const a = t.phone();
  t.settle(1000);
  assert.equal(dials.n, 1);
  a.online();
  t.settle(500);
  assert.equal(dials.n, 2);
  t.net.setSignaling(true);
  t.clock.advance(3000);
  assert.equal(dials.n, 3);
  assert.equal(a.getState().link, 'open');

  // サービスが止まったままなら、増えるのは直後の数回だけ
  t.net.setSignaling(false);
  const b = t.phone();
  t.settle(1000);
  const before = dials.n;
  b.online();
  t.clock.advance(60000);
  assert.ok(dials.n - before <= 6, `${dials.n - before}回`);
});

test('居ないボードを呼ぶ間隔は4秒以上空ける（すぐ呼ぶと返事が来ず、作り直しになる）', () => {
  const t = setup();
  t.board.stop();
  const make = t.net.createTransport;
  const at = [];
  t.net.createTransport = (opts) => {
    const tr = make(opts);
    const connect = tr.connect;
    tr.connect = (id) => {
      at.push(t.clock.now());
      return connect(id);
    };
    return tr;
  };
  const dials = countDials(t);
  t.phone();
  t.clock.advance(60000);
  assert.equal(dials.n, 1);
  assert.ok(at.length > 5);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 4000);
});

test('15台がいっせいに呼んで返事が来ないスマホがあっても、作り直さずに呼び続ける', () => {
  const t = setup({ maxViewers: 15 });
  const dials = countDials(t);
  const all = Array.from({ length: 15 }, () => t.phone({ role: 'viewer' }));
  t.settle();
  t.board.stop();
  t.clock.advance(600000);
  assert.equal(dials.n, 15);
  const store2 = createStore(rootReducer, { app: t.store.getState().app, buzz: initialBuzz({ boardBoot: 'boot2' }) });
  const board2 = createBoardSession({ store: store2, createTransport: t.net.createTransport, roomId: ROOM, clock: t.clock, maxViewers: 15 });
  t.clock.advance(20000);
  assert.ok(all.every((p) => p.getState().link === 'open'));
  assert.equal(dials.n, 15);
  board2.stop();
});

test('ボードが居ないところへ初めて来た2台も、返事の有無によらず作り直さない', () => {
  const t = setup();
  t.board.stop();
  const dials = countDials(t);
  t.phone();
  t.phone();
  t.clock.advance(120000);
  assert.equal(dials.n, 2);
});

test('つながるまで12秒かかる遅い回線でも、途中で切らずに待つ', () => {
  const t = setup();
  t.net.setOpenDelay(12000);
  const dials = countDials(t);
  const a = t.phone();
  t.clock.advance(13000);
  assert.equal(a.getState().link, 'open');
  assert.equal(dials.n, 1);
});

test('応答は届いたのに15秒たっても道が開かなければ、Peer ごと作り直す', () => {
  const t = setup();
  t.net.setOpenDelay(3600000);
  const dials = countDials(t);
  const a = t.phone();
  t.clock.advance(14000);
  assert.equal(dials.n, 1);
  t.net.setOpenDelay(0);
  t.clock.advance(4000);
  assert.equal(dials.n, 2);
  assert.equal(a.getState().link, 'open');
});
