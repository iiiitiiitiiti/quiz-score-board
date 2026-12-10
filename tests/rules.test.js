import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAnswer,
  boardNote,
  comparePlayers,
  defaultRule,
  initialPlayFields,
  normalizeRule,
  playerView,
  topZone,
} from '../src/rules/index.js';

function setup(id, names = ['A', 'B', 'C'], params = {}) {
  const rule = normalizeRule({ id, params });
  const players = names.map((name) => ({ id: name, name, locked: false, ...initialPlayFields(rule) }));
  return { rule, players, questionNo: 0 };
}

const MARKS = { o: 'correct', x: 'wrong', c: 'convert' };

// 押した順に適用する。'A:o' は○、'A:x' は✕、'A:c' は換算、'T' はスルー。受け付けられなかったら例外にする
function play(game, ...moves) {
  let { players, questionNo } = game;
  for (const move of moves) {
    const [id, mark] = move === 'T' ? [null, 't'] : move.split(':');
    const res = applyAnswer(game.rule, players, questionNo, id, mark === 't' ? 'through' : MARKS[mark]);
    if (!res) throw new Error(`rejected: ${move}`);
    ({ players, questionNo } = res);
  }
  return { ...game, players, questionNo };
}

const get = (game, id) => game.players.find((p) => p.id === id);

test('自由得点: +1 / −1 だけ。勝ち負けは決めない', () => {
  const g = play(setup('free-score'), 'A:o', 'A:o', 'A:x', 'B:x');
  assert.equal(get(g, 'A').score, 1);
  assert.equal(get(g, 'B').score, -1);
  assert.equal(get(g, 'A').correct, 0);
  assert.equal(get(g, 'A').finish, 'none');
});

test('○で問題の数が進み、✕では進まない', () => {
  const g = play(setup('free-circle'), 'A:o', 'B:x', 'C:o');
  assert.equal(g.questionNo, 2);
  assert.equal(get(g, 'A').correct, 1);
  assert.equal(get(g, 'B').wrong, 1);
});

test('+1/-1: 勝ち抜け点に達したら勝ち抜け。0なら無し', () => {
  const g = play(setup('plus-minus', ['A', 'B'], { correctPoints: 2, wrongPoints: 1, target: 4 }), 'A:o', 'A:x', 'A:o', 'A:o');
  assert.equal(get(g, 'A').score, 5);
  assert.equal(get(g, 'A').finish, 'won');
  assert.equal(get(g, 'A').finishOrder, 1);
  const none = play(setup('plus-minus', ['A'], { target: 0 }), ...Array(20).fill('A:o'));
  assert.equal(get(none, 'A').finish, 'none');
});

test('アップダウン: ✕で0点に戻り、2回目の✕で失格', () => {
  let g = play(setup('updown'), 'A:o', 'A:o', 'A:x');
  assert.equal(get(g, 'A').score, 0);
  assert.equal(get(g, 'A').finish, 'none');
  g = play(g, 'A:x');
  assert.equal(get(g, 'A').finish, 'out');
  assert.equal(applyAnswer(g.rule, g.players, g.questionNo, 'A', 'correct'), null);
  g = play(g, ...Array(7).fill('B:o'));
  assert.equal(get(g, 'B').finish, 'won');
});

test('m○n×: ○m個で勝ち抜け、✕n個で失格。勝ち抜け順を付ける', () => {
  let g = play(setup('m-n', ['A', 'B', 'C'], { m: 2, n: 2 }), 'A:o', 'B:o', 'B:o', 'A:o', 'C:x', 'C:x');
  assert.equal(get(g, 'B').finishOrder, 1);
  assert.equal(get(g, 'A').finishOrder, 2);
  assert.equal(get(g, 'C').finish, 'out');
  assert.equal(get(g, 'C').finishOrder, 1);
  const order = [...g.players].sort((a, b) => comparePlayers(g.rule, a, b)).map((p) => p.id);
  assert.deepEqual(order, ['B', 'A', 'C']);
});

test('10by10: 正解数×残り誤答数が目標以上で勝ち抜け、残り0で失格', () => {
  let g = play(setup('10by10', ['A', 'B'], { start: 3, target: 6 }), 'A:o', 'A:x', 'A:o');
  assert.equal(playerView(g.rule, get(g, 'A'), g.players).value, '2 × 2 = 4');
  g = play(g, 'A:o');
  assert.equal(get(g, 'A').finish, 'won');
  g = play(g, 'B:x', 'B:x', 'B:x');
  assert.equal(get(g, 'B').finish, 'out');
});

test('通過クイズ（一般形）: 3点で通過席、通過席で○なら勝ち抜け', () => {
  const g = play(setup('pass'), 'A:o', 'A:o', 'A:o', 'A:o');
  assert.equal(get(g, 'A').finish, 'won');
  assert.equal(get(g, 'A').score, 3);
});

test('通過クイズ（一般形）: 通過席以外の誰が○でも阻止。阻止した人も+1', () => {
  let g = play(setup('pass'), 'A:o', 'A:o', 'A:o');
  // 通過席の人は札ではなく上の段で見せる
  assert.deepEqual(playerView(g.rule, get(g, 'A'), g.players).badges.map((b) => b.label), []);
  assert.equal(topZone(g.rule).has(get(g, 'A')), true);
  assert.equal(topZone(g.rule).has(get(g, 'B')), false);
  assert.deepEqual(playerView(g.rule, get(g, 'B'), g.players).badges.map((b) => b.label), ['阻止権']);
  g = play(g, 'B:o');
  assert.equal(get(g, 'A').score, 0);
  assert.equal(get(g, 'B').score, 1);
});

test('通過クイズ（一般形）: 誤答は−1。通過席から一般席に戻る', () => {
  const g = play(setup('pass'), 'A:o', 'A:o', 'A:o', 'A:x', 'B:x');
  assert.equal(get(g, 'A').score, 2);
  assert.equal(get(g, 'B').score, -1);
  assert.equal(get(g, 'A').finish, 'none');
});

test('通過クイズ（マンオブ風）: 1点の人だけが阻止でき、そのまま通過席へ', () => {
  const manob = { up: 2, blocker: 'one-below', generalWrong: 'cross', passWrong: 'zero', maxWrong: 3 };
  let g = play(setup('pass', ['A', 'B', 'C'], manob), 'A:o', 'A:o', 'B:o');
  // C は0点なので阻止権なし
  assert.equal(playerView(g.rule, get(g, 'C'), g.players).badges.length, 0);
  g = play(g, 'C:o');
  assert.equal(get(g, 'A').score, 2);
  g = play(g, 'B:o');
  assert.equal(get(g, 'A').score, 0);
  assert.equal(get(g, 'B').score, 2);
  // 通過席の誤答は0点・✕に数えない。一般席の誤答は✕+1で点はそのまま
  g = play(g, 'B:x', 'C:x');
  assert.equal(get(g, 'B').score, 0);
  assert.equal(get(g, 'B').wrong, 0);
  assert.equal(get(g, 'C').score, 1);
  assert.equal(get(g, 'C').wrong, 1);
  g = play(g, 'C:x', 'C:x');
  assert.equal(get(g, 'C').finish, 'out');
});

test('通過席は常に1人まで', () => {
  const g = play(setup('pass'), 'A:o', 'A:o', 'B:o', 'B:o', 'A:o', 'B:o');
  const seated = g.players.filter((p) => p.finish === 'none' && p.score >= 3);
  assert.ok(seated.length <= 1);
});

test('アタック風サバイバル: 20点から始まり、○は他の全員−1・✕は自分−1', () => {
  let g = play(setup('survival'), 'A:o', 'B:x');
  assert.equal(get(g, 'A').score, 20);
  assert.equal(get(g, 'B').score, 18);
  assert.equal(get(g, 'C').score, 19);
});

test('アタック風サバイバル: 同時に0点になった人は同じ番号。残り1人で勝ち抜け', () => {
  let g = play(setup('survival', ['A', 'B', 'C'], { life: 1 }), 'A:o');
  assert.equal(get(g, 'B').finish, 'out');
  assert.equal(get(g, 'C').finish, 'out');
  assert.equal(get(g, 'B').finishOrder, 1);
  assert.equal(get(g, 'C').finishOrder, 1);
  assert.equal(get(g, 'A').finish, 'won');
});

test('勝ち抜けた人を削除しても、次の勝ち抜けの番号は重ならない', () => {
  let g = play(setup('m-n', ['A', 'B', 'C'], { m: 1, n: 3 }), 'A:o', 'B:o');
  g = { ...g, players: g.players.filter((p) => p.id !== 'A') };
  g = play(g, 'C:o');
  assert.equal(get(g, 'B').finishOrder, 2);
  assert.equal(get(g, 'C').finishOrder, 3);
});

test('同時に勝ち負けが決まった2人の次は3番', () => {
  // B・C が2点→1点、A の○で B・C が同時に0点、そのあと D が0点
  const g = play(setup('survival', ['A', 'B', 'C', 'D'], { life: 2 }), 'B:x', 'C:x', 'A:o', 'D:x');
  assert.deepEqual(['B', 'C', 'D'].map((id) => get(g, id).finishOrder), [1, 1, 3]);
  assert.equal(get(g, 'A').finish, 'won');
});

test('アタック風サバイバル: ロック中の人も減点される・勝ち負けの決まった人は減らない', () => {
  let g = setup('survival', ['A', 'B', 'C', 'D'], { life: 2 });
  g = { ...g, players: g.players.map((p) => (p.id === 'C' ? { ...p, locked: true } : p)) };
  g = play(g, 'A:x', 'A:x');
  assert.equal(get(g, 'A').finish, 'out');
  g = play(g, 'B:o');
  assert.equal(get(g, 'C').score, 1);
  assert.equal(get(g, 'A').score, 0);
  g = play(g, 'B:o');
  assert.equal(get(g, 'B').finish, 'won');
  const order = [...g.players].sort((a, b) => comparePlayers(g.rule, a, b)).map((p) => p.id);
  // 後に落ちた C・D が先、最初に落ちた A が最後
  assert.deepEqual(order, ['B', 'C', 'D', 'A']);
});

test('アタック風サバイバル: 1人だけなら自動で勝ち抜けにしない', () => {
  const g = play(setup('survival', ['A']), 'A:o');
  assert.equal(get(g, 'A').finish, 'none');
});

test('ザー: 段階を越えると他の人の今の段階の○が0に戻る', () => {
  let g = play(setup('zaa'), 'B:o', 'A:o');
  // B が1段目を越えた時点で A は0のまま。A も1段目を越える
  assert.equal(get(g, 'B').stage, 1);
  assert.equal(get(g, 'A').stage, 1);
  g = play(g, 'A:o');
  assert.equal(get(g, 'A').score, 1);
  assert.equal(playerView(g.rule, get(g, 'A'), g.players).value, '2段目 ○1/2');
  g = play(g, 'B:o', 'B:o');
  assert.equal(get(g, 'B').stage, 2);
  assert.equal(get(g, 'A').score, 0);
  assert.equal(get(g, 'A').stage, 1);
  g = play(g, 'B:o', 'B:o', 'B:o');
  assert.equal(get(g, 'B').finish, 'won');
});

test('ザー: 誤答数が上限で失格。誤答しても今の段階の○は消えない', () => {
  let g = play(setup('zaa'), 'A:o', 'A:o', 'A:x');
  assert.equal(get(g, 'A').score, 1);
  g = play(g, 'A:x', 'A:x');
  assert.equal(get(g, 'A').finish, 'out');
});

const rejected = (game, move) => {
  const [id, mark] = move === 'T' ? [null, 't'] : move.split(':');
  return applyAnswer(game.rule, game.players, game.questionNo, id, mark === 't' ? 'through' : MARKS[mark]) === null;
};

const badges = (game, id) => playerView(game.rule, get(game, id), game.players, game.questionNo).badges.map((b) => b.label);

test('スルーは問題の数を使うルールだけ。問題が1つ進み、点は変わらない', () => {
  const g = play(setup('m-rest'), 'T', 'T');
  assert.equal(g.questionNo, 2);
  assert.ok(g.players.every((p) => p.correct === 0 && p.wrong === 0));
  assert.ok(rejected(setup('m-n'), 'T'));
});

test('m○n休: ✕の問題とその後の n 問は休み。休みが明けたら答えられる', () => {
  // 第1問で A が✕ → 第1〜4問は答えられない
  let g = play(setup('m-rest', ['A', 'B'], { rest: 3 }), 'A:x');
  assert.equal(get(g, 'A').restUntil, 4);
  // 毎回同じ問題数の設定では全員同じなので、カードには書かない
  assert.equal(playerView(g.rule, get(g, 'A'), g.players).sub, null);
  assert.ok(rejected(g, 'A:o'));
  assert.deepEqual(badges(g, 'A'), ['休み あと3問']);
  g = play(g, 'B:o', 'T');
  assert.deepEqual(badges(g, 'A'), ['休み あと1問']);
  g = play(g, 'T');
  assert.deepEqual(badges(g, 'A'), ['休み この問題まで']);
  assert.ok(rejected(g, 'A:x'));
  g = play(g, 'T', 'A:o');
  assert.equal(get(g, 'A').correct, 1);
  assert.deepEqual(badges(g, 'A'), []);
});

test('m○n休: 休みを増やす設定では1回目1問・2回目2問。○m個で勝ち抜け、誤答の上限で失格', () => {
  let g = play(setup('m-rest', ['A', 'B'], { m: 2, restStyle: 'grow', maxWrong: 2 }), 'A:x');
  assert.equal(get(g, 'A').restUntil, 2);
  // 休みが増える設定では、次に誤答したら休む問題の数をカードに出す。次の誤答で失格になる人は「誤答で失格」
  assert.equal(playerView(g.rule, get(g, 'A'), g.players).sub, '誤答で失格');
  assert.equal(playerView(g.rule, get(g, 'B'), g.players).sub, '誤答で1休');
  g = play(g, 'T', 'T', 'A:x');
  assert.equal(get(g, 'A').restUntil, 5);
  assert.equal(get(g, 'A').finish, 'out');
  // 失格した人には休みの札を出さない
  assert.deepEqual(badges(g, 'A'), []);
  g = play(g, 'B:o', 'B:o');
  assert.equal(get(g, 'B').finish, 'won');
});

test('青天井: ○は今の問題番号の点。✕は引く（減点しない設定もできる）', () => {
  // 第1問 A○ +1 → 第2問 B✕ −2 → 第2問 A○ +2
  let g = play(setup('aotenjo', ['A', 'B']), 'A:o', 'B:x', 'A:o');
  assert.equal(get(g, 'A').score, 3);
  assert.equal(get(g, 'B').score, -2);
  g = play(setup('aotenjo', ['A', 'B'], { wrongMode: 'none' }), 'T', 'T', 'B:x');
  assert.equal(get(g, 'B').score, 0);
  assert.equal(get(g, 'B').wrong, 1);
  // ✕でも休まないので、同じ第3問に答えられる
  g = play(g, 'B:o');
  assert.equal(get(g, 'B').score, 3);
});

test('青天井: 勝ち抜け点で勝ち抜け。問題数の上限で全部止まる', () => {
  let g = play(setup('aotenjo', ['A', 'B'], { target: 3, limit: 3 }), 'A:o', 'A:o');
  assert.equal(get(g, 'A').finish, 'won');
  g = play(g, 'B:x', 'T');
  assert.equal(g.questionNo, 3);
  assert.ok(rejected(g, 'B:o'));
  assert.ok(rejected(g, 'B:x'));
  assert.ok(rejected(g, 'T'));
});

test('10hits: 連答2で+1・3で+2。ほかの人の○で連答が0に戻り、✕やスルーでは戻らない', () => {
  let g = play(setup('10hits', ['A', 'B']), 'A:o', 'A:o', 'A:o');
  assert.equal(get(g, 'A').streak, 3);
  assert.equal(get(g, 'A').score, 3);
  // 次に誤答したら休む問題の数も出す（誤答のたびに1問ずつ増える）
  assert.equal(playerView(g.rule, get(g, 'A'), g.players).sub, '連答 3・誤答で1休');
  g = play(g, 'B:x', 'T', 'A:o');
  assert.equal(playerView(g.rule, get(g, 'B'), g.players).sub, '連答 0・誤答で2休');
  assert.equal(get(g, 'A').streak, 4);
  assert.equal(get(g, 'A').score, 6);
  g = play(g, 'B:o');
  assert.equal(get(g, 'A').streak, 0);
  assert.equal(get(g, 'B').streak, 1);
});

test('10hits: ✕で連答0。休みは1回目1問・2回目2問。連答5で勝ち抜け', () => {
  let g = play(setup('10hits', ['A', 'B']), 'A:o', 'A:x');
  assert.equal(get(g, 'A').streak, 0);
  assert.equal(get(g, 'A').restUntil, 3);
  g = play(g, 'T', 'T', 'A:x');
  assert.equal(get(g, 'A').restUntil, 6);
  g = play(g, ...Array(5).fill('B:o'));
  assert.equal(get(g, 'B').streak, 5);
  assert.equal(get(g, 'B').finish, 'won');
});

test('10hits: 10点に達したら勝ち抜け', () => {
  const g = play(setup('10hits', ['A', 'B'], { winStreak: 9 }), ...Array(5).fill('A:o'));
  assert.equal(get(g, 'A').score, 10);
  assert.equal(get(g, 'A').finish, 'won');
});

test('ポイント換算: ○をためて換算すると2乗の点。換算では問題が進まない', () => {
  let g = play(setup('point-convert', ['A', 'B']), 'A:o', 'A:o', 'A:o');
  assert.equal(playerView(g.rule, get(g, 'A'), g.players).sub, '○3（換えると9点）');
  g = play(g, 'A:c');
  assert.equal(get(g, 'A').score, 9);
  assert.equal(get(g, 'A').stock, 0);
  assert.equal(g.questionNo, 3);
  // ためた○が0なら換算できない
  assert.ok(rejected(g, 'A:c'));
});

test('ポイント換算: ✕はためた○を0にする。無いときは休み', () => {
  let g = play(setup('point-convert', ['A', 'B']), 'A:o', 'A:x');
  assert.equal(get(g, 'A').stock, 0);
  assert.equal(get(g, 'A').restUntil, 0);
  g = play(g, 'A:x');
  assert.equal(get(g, 'A').restUntil, 5);
  assert.ok(rejected(g, 'A:o'));
});

test('ポイント換算: 休み中でも換算できる', () => {
  let g = play(setup('point-convert', ['A', 'B']), 'A:o', 'A:o');
  g = { ...g, players: g.players.map((p) => (p.id === 'A' ? { ...p, restUntil: g.questionNo + 2 } : p)) };
  assert.ok(rejected(g, 'A:o'));
  g = play(g, 'A:c');
  assert.equal(get(g, 'A').score, 4);
});

test('ポイント換算: 上限の問題数で終わり、換算もできない', () => {
  const g = play(setup('point-convert', ['A', 'B'], { limit: 2 }), 'A:o', 'A:o');
  assert.equal(g.questionNo, 2);
  assert.ok(rejected(g, 'A:c'));
  assert.equal(get(g, 'A').score, 0);
});

test('params はおかしな値を既定値で埋める', () => {
  assert.deepEqual(normalizeRule({ id: 'updown', params: { target: -3, maxWrong: 1.5 } }).params, { target: 7, maxWrong: 2 });
  assert.deepEqual(normalizeRule({ id: 'pass', params: { blocker: 'x' } }).params.blocker, 'all');
  assert.equal(normalizeRule({ id: 'unknown' }).id, 'free-score');
  assert.deepEqual(defaultRule(), { id: 'free-score', params: {} });
});

test('Freeze10: ✕のたびに休みが1問・2問と増え、失格は無い。○10個で勝ち抜け', () => {
  // ✕の問題とその後の n 問が休み（1問目の✕で2問目まで）
  let g = play(setup('freeze10'), 'A:x');
  assert.equal(get(g, 'A').restUntil, 2);
  g = play(g, 'B:o', 'B:o', 'A:x');
  assert.equal(get(g, 'A').restUntil, 3 + 2);
  g = play(g, 'B:o', 'B:o', 'B:o', 'A:x');
  assert.equal(get(g, 'A').finish, 'none');
  assert.equal(get(g, 'A').wrong, 3);
  const w = play(setup('freeze10', ['A']), ...Array(10).fill('A:o'));
  assert.equal(get(w, 'A').finish, 'won');
});

test('Freeze10: カードに、今誤答したら休む問題の数を出す。勝ち抜けた人には出さない', () => {
  const sub = (g, name) => playerView(g.rule, get(g, name), g.players).sub;
  let g = setup('freeze10');
  assert.equal(sub(g, 'A'), '誤答で1休');
  g = play(g, 'A:x');
  assert.equal(sub(g, 'A'), '誤答で2休');
  g = play(g, 'B:o', 'B:o', 'A:x');
  assert.equal(sub(g, 'A'), '誤答で3休');
  const w = play(setup('freeze10', ['A']), ...Array(10).fill('A:o'));
  assert.equal(sub(w, 'A'), null);
});

test('Swedish10: ✕の数は○の数で決まる（0→1・1〜2→2・3〜5→3・6〜→4）。10個で失格', () => {
  let g = play(setup('swedish10'), 'A:x');
  assert.equal(get(g, 'A').wrong, 1);
  g = play(g, 'A:o', 'A:x');
  assert.equal(get(g, 'A').wrong, 3);
  g = play(g, 'A:o', 'A:o', 'A:x');
  assert.equal(get(g, 'A').wrong, 6);
  g = play(g, 'A:o', 'A:o', 'A:o', 'A:x');
  assert.equal(get(g, 'A').wrong, 10);
  assert.equal(get(g, 'A').finish, 'out');
  const w = play(setup('swedish10', ['B']), ...Array(10).fill('B:o'));
  assert.equal(get(w, 'B').finish, 'won');
});

test('Swedish10: カードに、今誤答したら付く✕の数を出す。勝ち抜け・失格した人には出さない', () => {
  const sub = (g, name) => playerView(g.rule, get(g, name), g.players).sub;
  let g = setup('swedish10');
  assert.equal(sub(g, 'A'), '誤答で1✕');
  g = play(g, 'A:o');
  assert.equal(sub(g, 'A'), '誤答で2✕');
  g = play(g, 'A:o', 'A:o');
  assert.equal(sub(g, 'A'), '誤答で3✕');
  g = play(g, 'A:o', 'A:o', 'A:o');
  assert.equal(sub(g, 'A'), '誤答で4✕');
  const w = play(setup('swedish10', ['B']), ...Array(10).fill('B:o'));
  assert.equal(sub(w, 'B'), null);
});

test('3 points ahead: 3点差の線より上が枠以下なら勝ち抜け', () => {
  const g = play(setup('3points-ahead', ['A', 'B', 'C', 'D'], { winners: 3 }), 'A:o', 'A:o', 'A:o');
  assert.equal(get(g, 'A').finish, 'won');
  assert.equal(get(g, 'B').finish, 'none');
});

test('3 points ahead: 線より上が枠より多ければ、線より下が失格（4,4,4,3,3,3,0,0,0 の例）', () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
  let g = setup('3points-ahead', names, { winners: 3 });
  g = { ...g, players: g.players.map((p, i) => ({ ...p, score: [4, 4, 3, 3, 3, 3, 0, 0, 0][i] })) };
  g = play(g, 'C:o');
  assert.deepEqual(['G', 'H', 'I'].map((id) => get(g, id).finish), ['out', 'out', 'out']);
  assert.deepEqual(['A', 'B', 'C', 'D', 'E', 'F'].map((id) => get(g, id).finish), Array(6).fill('none'));
});

test('3 points ahead: 次の○で決まる人に札を付ける（自分の○で勝ち抜け・他の○で勝ち抜け・失格の危機）', () => {
  const labels = (g, name) => playerView(g.rule, get(g, name), g.players, g.questionNo).badges.map((b) => b.label);
  // A3 B2 C0 D0・枠2: B の○で A と B が勝ち抜け、枠が埋まって C と D は失格
  let g = play(setup('3points-ahead', ['A', 'B', 'C', 'D'], { winners: 2 }), 'A:o', 'B:o', 'A:o', 'B:o', 'A:o');
  assert.deepEqual(labels(g, 'A'), ['他の○で勝ち抜け']);
  assert.deepEqual(labels(g, 'B'), ['○で勝ち抜け']);
  assert.deepEqual(labels(g, 'C'), ['失格の危機']);
  // 休み中の人は次の問題に答えられないので、その人の○では決まらない
  g = play(g, 'B:x');
  assert.deepEqual(labels(g, 'A'), []);
  assert.deepEqual(labels(g, 'B'), ['休み あと3問']);
  // B3 A2 C0・枠1: A の○で A と B が並び、線より上が枠より多いので C が失格
  g = play(setup('3points-ahead', ['A', 'B', 'C'], { winners: 1 }), 'A:o', 'B:o', 'A:o', 'B:o', 'B:o');
  assert.deepEqual(labels(g, 'A'), []);
  assert.deepEqual(labels(g, 'B'), []);
  assert.deepEqual(labels(g, 'C'), ['失格の危機']);
});

test('3 points ahead: ✕はほかに残っている人数だけ休み、5回で失格。残りが枠以下なら全員勝ち抜け', () => {
  let g = play(setup('3points-ahead', ['A', 'B', 'C', 'D'], { winners: 3 }), 'A:x');
  assert.equal(get(g, 'A').restUntil, 1 + 3);
  g = { ...g, players: g.players.map((p) => (p.id === 'D' ? { ...p, wrong: 4 } : p)) };
  g = play(g, 'D:x');
  assert.equal(get(g, 'D').finish, 'out');
  assert.deepEqual(['A', 'B', 'C'].map((id) => get(g, id).finish), ['won', 'won', 'won']);
});

test('round trip: 前半は○で自分+1・✕でほかの人+1。13点で後半へ', () => {
  let g = play(setup('round-trip'), 'A:o', 'B:x');
  assert.deepEqual(['A', 'B', 'C'].map((id) => get(g, id).score), [2, 0, 1]);
  assert.equal(get(g, 'A').stage, 0);
  g = play(g, ...Array(11).fill('A:o'));
  assert.equal(get(g, 'A').score, 13);
  assert.deepEqual(g.players.map((p) => p.stage), [1, 1, 1]);
  assert.equal(boardNote(g.rule, g.players), '後半');
  assert.equal(playerView(g.rule, get(g, 'A'), g.players).sub, null);
});

test('全員同じ文はカードに書かない（+1/-1・サバイバル・round trip）。前半・後半は得点板の上に出す', () => {
  for (const id of ['plus-minus', 'survival', 'round-trip']) {
    const g = setup(id);
    assert.equal(playerView(g.rule, g.players[0], g.players).sub, null, id);
  }
  const g = setup('round-trip');
  assert.equal(boardNote(g.rule, g.players), '前半（13点で後半へ）');
  assert.equal(boardNote(setup('plus-minus').rule, []), null);
});

test('round trip: 後半は○でほかの人−1・✕で自分−1。0点で失格、失格が出たら✕は動かない。最後の1人が優勝', () => {
  let g = setup('round-trip', ['A', 'B', 'C']);
  g = { ...g, players: g.players.map((p) => ({ ...p, stage: 1, score: { A: 5, B: 1, C: 2 }[p.id] })) };
  g = play(g, 'A:x');
  assert.equal(get(g, 'A').score, 4);
  g = play(g, 'A:o');
  assert.equal(get(g, 'B').finish, 'out');
  assert.equal(get(g, 'C').score, 1);
  g = play(g, 'A:x');
  assert.equal(get(g, 'A').score, 4);
  g = play(g, 'A:o');
  assert.equal(get(g, 'C').finish, 'out');
  assert.equal(get(g, 'A').finish, 'won');
});
