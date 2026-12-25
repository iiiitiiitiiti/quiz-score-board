// 親機（ボード）の接続管理（docs/design-buzzer.md「session」）
// transport と時計は引数で受ける。node の試験では偽物を渡す
import { getRule, poolKey, playerView, comparePlayers, questionLimit, isOver } from '../rules/index.js';
import { teamResults } from '../rules/aql.js';
import { canPress, canJudge, canConvert, reasonText, findTarget } from './eligibility.js';
import { orderRows, targetName, personState, lastAction, undoDropsAnswers, throughDropsAnswers } from './logic.js';
import { boardCounts, boardEntry, commitAction, hasAnswers, supportsBoard } from './boardAnswer.js';
import { throughAction, canThrough } from './actions.js';
import {
  msg, checkFromPhone, TARGET_OPS, cleanName, splitMessage, PEER_PREFIX, MAX_PLAYERS, MAX_VIEWERS, MAX_HOSTS,
} from './protocol.js';

export const realClock = {
  now: () => performance.timeOrigin + performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

const ALIVE_MS = 6000; // これだけ何も届かなければ「切れた」
const TICK_MS = 1000;
const ID_RETRY_MS = 3000; // 前の接続の ID がまだ使われているときの再試行の間隔
const ID_RETRY_LIMIT_MS = 90000;
const CLOSE_AFTER_MS = 400; // 断りの知らせが届くまで待ってから閉じる

function bindingKey(b) {
  if (!b) return null;
  return b.kind === 'player' ? `p:${b.playerId}` : `m:${b.slotId}:${b.name}`;
}

export function scoreText(app, target) {
  const pool = app[poolKey(app.rule)];
  const v = playerView(app.rule, target, pool, app.questionNo);
  return v.kind === 'circle' ? `○${v.correct} ✕${v.wrong}` : String(v.value);
}

export function createBoardSession({
  store, createTransport, roomId, clock = realClock, maxPlayers = MAX_PLAYERS, maxViewers = MAX_VIEWERS,
}) {
  const peerId = PEER_PREFIX + roomId;
  const conns = new Map(); // connId -> { clientId }
  const clients = new Map(); // clientId -> 子機の記録
  // 司会の交代を頼んでいるスマホ。connId -> { clientId, connId }。頼んだ順に並ぶ。まだ clients には入れない
  const asks = new Map();
  const listeners = new Set();
  let transport = null;
  let status = 'starting'; // starting / waitingId / idTaken / ready / signalingLost
  let stopped = false;
  let idRetryFrom = null;
  let retryTimer = null;
  let flushTimer = null;
  let tickTimer = null;
  let lastTick = clock.now();
  let rev = 0;
  let partId = 0;
  let lastEpochKey = null;
  // 履歴が動く（○✕・元に戻す・やり直し・リセット）たびに増やす。司会の操作の見張りに使う
  // historyIndex だけだと ✕→元に戻す→やり直し→元に戻す で同じ値に戻ってしまう
  let stamp = 0;
  let lastHistory = null;
  let lastHistoryIndex = null;
  let info = null;

  const state = () => store.getState();

  function emit() {
    info = null;
    for (const fn of [...listeners]) fn();
  }

  // ---- 送る ----
  function send(connId, m) {
    if (!transport || connId == null) return;
    for (const part of splitMessage(m, partId++)) transport.send(connId, part);
  }

  function closeLater(connId) {
    const t = transport;
    clock.setTimeout(() => t?.close(connId), CLOSE_AFTER_MS);
  }

  // ---- 人との結びつけ ----
  function resolveBinding(b) {
    if (!b) return null;
    const { app } = state();
    const usesTeams = getRule(app.rule.id).usesTeams;
    if (b.kind === 'player' && !usesTeams) return app.players.some((p) => p.id === b.playerId) ? b.playerId : null;
    if (b.kind === 'member' && usesTeams) {
      const slot = app.slots.find((s) => s.id === b.slotId);
      return slot?.members.includes(b.name) ? slot.id : null;
    }
    return null;
  }

  function holder(b, exceptClientId) {
    const key = bindingKey(b);
    for (const c of clients.values()) {
      if (c.clientId !== exceptClientId && bindingKey(c.binding) === key) return c;
    }
    return null;
  }

  function displayName(c) {
    if (c.role === 'viewer') return '観戦';
    if (c.role === 'host') return '司会';
    const targetId = resolveBinding(c.binding);
    if (!targetId) return '';
    if (c.binding.kind === 'member') {
      const { app } = state();
      const slot = app.slots.find((s) => s.id === targetId);
      const team = app.teams.find((t) => t.id === slot?.teamId);
      return `${c.binding.name}${team ? `（${team.name}）` : ''}`;
    }
    return findTarget(state().app, targetId)?.name ?? '';
  }

  // ---- 子機へ送る表示 ----
  function buildRoster() {
    const { app } = state();
    if (getRule(app.rule.id).usesTeams) {
      return msg('roster', {
        kind: 'teams',
        teams: app.teams.map((t) => {
          const slots = app.slots.filter((s) => s.teamId === t.id);
          return {
            id: t.id,
            name: t.name,
            members: slots.flatMap((s) => s.members.map((name) => ({ slotId: s.id, name }))),
            canAdd: slots.some((s) => s.members.length < app.rule.params.members),
          };
        }),
      });
    }
    return msg('roster', { kind: 'players', players: app.players.map((p) => ({ id: p.id, name: p.name })) });
  }

  function buildView(c) {
    const { app, buzz } = state();
    const base = { boardBoot: buzz.boardBoot, epoch: buzz.epoch, testing: buzz.testing };
    const targetId = resolveBinding(c.binding);
    if (!targetId) return msg('view', { ...base, me: null, status: { kind: c.binding ? 'rebind' : 'unbound' } });
    const target = findTarget(app, targetId);
    // binding も返す。「一覧に無い」から加わった子機は、ここで初めて自分の binding を知る
    // 点のほかに、ボードのカードと同じ札と1行（通過席・休み・誤答で3✕ など）も送る
    const me = { name: displayName(c), score: scoreText(app, target), binding: c.binding, ...personState(app, target) };
    if (buzz.testing) return msg('view', { ...base, me, status: { kind: 'test' } });
    const board = viewBoard(c, targetId);
    const row = orderRows(buzz, app).find((r) => r.targetId === targetId);
    if (row) return msg('view', { ...base, me, board, status: { kind: 'order', n: row.n, gapMs: row.gapMs, current: row.current } });
    const reason = canPress(app, buzz, targetId);
    if (reason) return msg('view', { ...base, me, board, status: { kind: 'blocked', reason: reasonText(reason, app, targetId) } });
    if (buzz.board.phase === 'shown') return msg('view', { ...base, me, board, status: { kind: 'blocked', reason: '採点中' } });
    return msg('view', { ...base, me, board, status: { kind: 'ready' } });
  }

  // 押す人のスマホに送るボード解答。早押しの状態（status）と並べて送り、スマホの側で画面を切り替える
  function viewBoard(c, targetId) {
    const { app, buzz } = state();
    if (!supportsBoard(app.rule)) return null;
    const { phase, sent, opened, mark } = boardEntry(app, buzz, targetId);
    const reason = canPress(app, buzz, targetId);
    // 開く前の中身を返すのは、それを送ったスマホにだけ（同じ名前を選んだ別のスマホには、送信済みとだけ伝える）
    const own = buzz.board.owners[targetId] === c.clientId;
    return {
      no: buzz.board.no,
      phase,
      reason: reason ? reasonText(reason, app, targetId) : null,
      sent,
      text: own || opened ? buzz.board.answers[targetId] ?? null : null,
      opened,
      mark,
      labels: getRule(app.rule.id).labels,
    };
  }

  function buildWatch() {
    const { app, buzz } = state();
    const def = getRule(app.rule.id);
    const pool = app[poolKey(app.rule)];
    let rows;
    if (def.usesTeams) {
      const results = teamResults(app.teams, app.slots, isOver(app.rule, app.questionNo));
      rows = app.teams.map((t) => ({
        name: t.name,
        score: String(results.get(t.id)?.score ?? '−'),
        slots: app.slots.filter((s) => s.teamId === t.id).map((s) => ({ name: s.members.join('・'), score: String(s.score) })),
      })).sort((a, b) => Number(b.score) - Number(a.score) || 0);
    } else {
      rows = [...pool].sort((a, b) => comparePlayers(app.rule, a, b)).map((p) => ({ name: p.name, score: scoreText(app, p) }));
    }
    const limit = questionLimit(app.rule);
    // 誰かが答えを送ったか、採点に入ったら出す。中身は開いた人の分だけ
    const board = supportsBoard(app.rule) && (hasAnswers(buzz.board) || buzz.board.phase === 'shown') ? {
      phase: buzz.board.phase,
      ...boardCounts(app, buzz),
      labels: def.labels,
      rows: app.players.map((p) => {
        const { sent, text, mark } = boardEntry(app, buzz, p.id);
        return { name: p.name, sent, text, mark };
      }),
    } : null;
    return msg('watch', {
      boardBoot: buzz.boardBoot,
      title: app.title,
      question: def.usesQuestions ? `第${app.questionNo + 1}問${limit > 0 ? ` / ${limit}問` : ''}` : '',
      teams: Boolean(def.usesTeams),
      rows,
      order: orderRows(buzz, app).map(({ n, name, gapMs, current }) => ({ n, name, gapMs, current })),
      testing: buzz.testing,
      board,
    });
  }

  // 司会のリモコンに送る表示。cmd の見張りに使う印（boardBoot・epoch・stamp・current）も載せる
  function buildRemote() {
    const { app, buzz } = state();
    const def = getRule(app.rule.id);
    const rows = orderRows(buzz, app);
    const current = rows.find((r) => r.current) ?? null;
    const q = app.currentIndex >= 0 ? app.questions[app.currentIndex] : null;
    const hasConvert = Boolean(def.convert);
    const hasBoard = supportsBoard(app.rule);
    const scoring = buzz.board.phase === 'shown';
    return msg('remote', {
      boardBoot: buzz.boardBoot,
      epoch: buzz.epoch,
      stamp,
      testing: buzz.testing,
      labels: { correct: def.labels.correct, wrong: def.labels.wrong },
      current: current ? { targetId: current.targetId, n: current.n, name: current.name } : null,
      canJudge: current != null && canJudge(app, current.targetId) == null,
      canThrough: canThrough(app) && !scoring,
      // ボード解答。使えないルールでは null
      board: hasBoard ? { phase: buzz.board.phase, rev: buzz.board.rev, ...boardCounts(app, buzz) } : null,
      canUndo: !scoring && app.historyIndex >= 0,
      // 届いている答えが消える操作は、リモコンでも確かめてから送る
      undoDrops: undoDropsAnswers(app, buzz),
      throughDrops: throughDropsAnswers(app, buzz),
      canRedo: !scoring && app.historyIndex < app.history.length - 1,
      // 元に戻せる直前の操作。押した○✕が誰に入ったかをリモコンで確かめられるようにする
      last: lastAction(app),
      // 換算のあるルール（ポイント換算）だけ、一覧に換算ボタンを出す
      hasConvert,
      order: rows.map(({ n, name, gapMs, current: cur }) => ({ n, name, gapMs, current: cur })),
      questionNo: def.usesQuestions ? app.questionNo + 1 : null,
      question: q ? { no: q.no, question: q.question, answer: q.answer, note: q.note } : null,
      // 交代を頼んでいるスマホ（いちばん先に頼んだ1台）と、頼んでいる台数
      ask: asks.size > 0 ? { id: asks.values().next().value.clientId, count: asks.size } : null,
      // 押していない人にも○✕を付けられるよう、ボードのカードと同じ並びで全員を送る
      people: (app[poolKey(app.rule)] ?? []).map((p) => ({
        id: p.id,
        name: targetName(app, p),
        score: scoreText(app, p),
        canJudge: canJudge(app, p.id) == null,
        // 司会にだけは、開く前の答えの中身も送る（誰を開くか選ぶため）
        board: hasBoard ? boardEntry(app, buzz, p.id, { peek: true }) : null,
        canConvert: hasConvert && canConvert(app, p.id) == null,
        // ボードのカードと同じ札と1行（通過席・休み・失格の危機 など）
        ...personState(app, p),
      })),
    });
  }

  function flushClient(c) {
    if (c.connId == null) return;
    if (c.role === 'host') {
      const r = buildRemote();
      const text = JSON.stringify(r);
      if (text !== c.lastView) {
        c.lastView = text;
        send(c.connId, { ...r, rev: ++rev });
      }
      return;
    }
    if (c.role === 'viewer') {
      const w = buildWatch();
      const text = JSON.stringify(w);
      if (text !== c.lastView) {
        c.lastView = text;
        send(c.connId, { ...w, rev: ++rev });
      }
      return;
    }
    if (!resolveBinding(c.binding)) {
      const r = buildRoster();
      const text = JSON.stringify(r);
      if (text !== c.lastRoster) {
        c.lastRoster = text;
        send(c.connId, r);
      }
    } else {
      c.lastRoster = null;
    }
    const v = buildView(c);
    const text = JSON.stringify(v);
    if (text !== c.lastView) {
      c.lastView = text;
      send(c.connId, { ...v, rev: ++rev });
    }
  }

  function flushAll() {
    if (flushTimer != null) {
      clock.clearTimeout(flushTimer);
      flushTimer = null;
    }
    for (const c of clients.values()) flushClient(c);
  }

  // 問題が切り替わったら（epoch が変わったら）すぐ、それ以外はまとめて送る
  function onStore() {
    if (stopped) return;
    const { app, buzz } = state();
    if (app.history !== lastHistory || app.historyIndex !== lastHistoryIndex) {
      lastHistory = app.history;
      lastHistoryIndex = app.historyIndex;
      stamp++;
    }
    const key = `${buzz.boardBoot}:${buzz.epoch}`;
    if (key !== lastEpochKey) {
      lastEpochKey = key;
      flushAll();
    } else if (flushTimer == null) {
      flushTimer = clock.setTimeout(() => {
        flushTimer = null;
        flushAll();
      }, 0);
    }
    emit();
  }

  // ---- 受け取る ----
  function flushHosts() {
    for (const c of clients.values()) if (c.role === 'host') flushClient(c);
  }

  function dropAsk(connId) {
    if (!asks.delete(connId)) return;
    flushHosts();
  }

  // 頼んでいたスマホに司会を渡す。つながっている前の司会は観戦に移し、切れた司会は外す
  function grant(entry) {
    asks.delete(entry.connId);
    const conn = conns.get(entry.connId);
    if (!conn) return false;
    for (const x of [...clients.values()]) {
      if (x.role !== 'host' || x.clientId === entry.clientId) continue;
      if (x.connId != null) {
        x.role = 'viewer';
        x.lastView = null;
        send(x.connId, msg('hostMoved'));
        flushClient(x);
      } else {
        clients.delete(x.clientId);
      }
    }
    send(entry.connId, msg('hostGranted'));
    register(entry.connId, conn, { clientId: entry.clientId, role: 'host', binding: null });
    return true;
  }

  // 司会がいなくなったら、頼んでいたスマホのうち先に頼んだ方へ渡す
  function promoteWaiting() {
    for (const entry of [...asks.values()]) {
      if (grant(entry)) return;
    }
  }

  // 司会の交代の頼みに答える
  function answerAsk(c, m) {
    const entry = [...asks.values()].find((a) => a.clientId === m.clientId);
    if (entry && m.allow) {
      grant(entry);
    } else if (entry) {
      asks.delete(entry.connId);
      send(entry.connId, msg('error', { code: 'hostDenied' }));
    }
    c.lastView = null;
    flushClient(c);
    emit();
  }

  function onHello(connId, conn, m) {
    // 名乗り直したら、前の頼みは取り下げたものとする
    if (asks.has(connId)) dropAsk(connId);
    if (m.role === 'host') {
      // 司会は1台だけ。つながっている司会がほかにいれば、頼む（ask）なら今の司会の許可を待ち、頼まないなら断る
      // 切れたままの司会は外して、新しく選んだ子機に替える
      for (const x of [...clients.values()]) {
        if (x.role !== 'host' || x.clientId === m.clientId) continue;
        if (x.connId != null) {
          if (m.ask) {
            for (const [id, a] of asks) if (a.clientId === m.clientId) asks.delete(id);
            asks.set(connId, { clientId: m.clientId, connId });
            flushHosts();
          } else {
            send(connId, msg('error', { code: 'hostTaken' }));
          }
          return;
        }
        clients.delete(x.clientId);
      }
      if (m.ask) send(connId, msg('hostGranted'));
    }
    register(connId, conn, m);
  }

  function register(connId, conn, m) {
    const now = clock.now();
    let c = clients.get(m.clientId);
    const limit = m.role === 'viewer' ? maxViewers : m.role === 'host' ? MAX_HOSTS : maxPlayers;
    const others = [...clients.values()].filter((x) => x.clientId !== m.clientId && x.role === m.role && x.connId != null).length;
    if ((!c || c.connId == null || c.role !== m.role) && others >= limit) {
      send(connId, msg('kicked', { code: 'full' }));
      closeLater(connId);
      return;
    }
    if (!c) {
      c = { clientId: m.clientId, role: m.role, connId: null, binding: null, lastSeen: now, alive: true, rtt: null, flashAt: 0, seen: new Map(), lastView: null, lastRoster: null };
      clients.set(m.clientId, c);
    }
    // 先に有効な接続を新しい方へ替えてから古い方を閉じる。古い close が新しい登録を消さないため
    const old = c.connId;
    c.connId = connId;
    c.role = m.role;
    c.lastSeen = now;
    c.alive = true;
    c.lastView = null;
    c.lastRoster = null;
    conn.clientId = m.clientId;
    if (old != null && old !== connId) {
      conns.delete(old);
      // 同じスマホで参加ページを2つ開いていると、つなぎ直すたびに互いを切り続ける。前のページには止まってもらう
      // 同じページのつなぎ直しでは、スマホは前の接続をもう見ていないので届かない
      send(old, msg('kicked', { code: 'otherTab' }));
      closeLater(old);
    }
    // つなぎ直しで前の人を出し直しても、もう別の子機が選んでいれば取り返さない
    c.binding = m.role === 'player' && m.binding && resolveBinding(m.binding) && !holder(m.binding, c.clientId) ? m.binding : null;
    flushClient(c);
    emit();
  }

  function select(c, binding) {
    if (binding == null) {
      c.binding = null;
      flushClient(c);
      emit();
      return;
    }
    if (!resolveBinding(binding)) {
      send(c.connId, msg('error', { code: 'unknownBinding' }));
      c.lastRoster = null;
      flushClient(c);
      return;
    }
    const prev = holder(binding, c.clientId);
    if (prev) {
      prev.binding = null;
      send(prev.connId, msg('replaced'));
      flushClient(prev);
    }
    c.binding = binding;
    flushClient(c);
    emit();
  }

  function addName(c, m) {
    const name = cleanName(m.name);
    if (!name) {
      send(c.connId, msg('error', { code: 'emptyName' }));
      return;
    }
    const { app } = state();
    if (!getRule(app.rule.id).usesTeams) {
      if (app.players.some((p) => p.name === name)) {
        send(c.connId, msg('error', { code: 'nameTaken' }));
        return;
      }
      store.dispatch({ type: 'player/add', payload: { name } });
      const p = state().app.players.find((x) => x.name === name);
      if (!p) {
        send(c.connId, msg('error', { code: 'addFailed' }));
        return;
      }
      select(c, { kind: 'player', playerId: p.id });
      return;
    }
    const team = app.teams.find((t) => t.id === m.teamId);
    if (!team) {
      send(c.connId, msg('error', { code: 'unknownTeam' }));
      return;
    }
    const own = app.slots.filter((s) => s.teamId === team.id);
    if (own.some((s) => s.members.includes(name))) {
      send(c.connId, msg('error', { code: 'nameTaken' }));
      return;
    }
    const slot = own.find((s) => s.members.length < app.rule.params.members);
    if (!slot) {
      send(c.connId, msg('error', { code: 'slotFull' }));
      return;
    }
    // member/add は満員でも state の参照が変わるので、名前が1つ増えたかで成否を見る
    store.dispatch({ type: 'member/add', payload: { slotId: slot.id, name } });
    const after = state().app.slots.find((s) => s.id === slot.id);
    if (!after || after.members.filter((n) => n === name).length !== 1) {
      send(c.connId, msg('error', { code: 'addFailed' }));
      return;
    }
    select(c, { kind: 'member', slotId: slot.id, name });
  }

  // 同じ送信の重複と、前の問題・前の段階で送られたもの（fresh が false）を捨てる。今受けてよければ true
  function accept(c, m, fresh) {
    const seen = c.seen.get(m.boot) ?? -1;
    if (m.seq <= seen) {
      send(c.connId, msg('ack', { seq: m.seq, boot: m.boot }));
      return false;
    }
    c.seen.set(m.boot, m.seq);
    if (c.seen.size > 8) c.seen.delete(c.seen.keys().next().value);

    if (m.boardBoot !== state().buzz.boardBoot || !fresh) {
      send(c.connId, msg('stale', { seq: m.seq, boot: m.boot }));
      c.lastView = null;
      flushClient(c);
      return false;
    }
    send(c.connId, msg('ack', { seq: m.seq, boot: m.boot }));
    return true;
  }

  // ボード解答の答え。書き直しは後から届いた方で置き換える
  function answer(c, m) {
    // epoch は押した順のリセットでも進むので見ない。問題が替わったか、もう開き始めたかだけを見る
    const { board } = state().buzz;
    if (!accept(c, m, m.box === board.no && board.phase === 'open')) return;
    const targetId = resolveBinding(c.binding);
    if (targetId) store.dispatch({ type: 'buzz/boardAnswer', payload: { targetId, text: m.text, clientId: c.clientId } });
    // 受け付けなかったときも今の状態を返す
    c.lastView = null;
    flushClient(c);
  }

  function press(c, m, at) {
    // 送信待ちに詰まって遅れて届いた押しが、次の問題の1番にならないように捨てる
    if (!accept(c, m, m.epoch === state().buzz.epoch)) return;
    if (state().buzz.testing) {
      c.flashAt = at;
      emit();
      return;
    }
    const targetId = resolveBinding(c.binding);
    if (!targetId) {
      flushClient(c);
      return;
    }
    store.dispatch({ type: 'buzz/press', payload: { targetId, at } });
    // 押せなかったときも今の状態を返す
    flushClient(c);
  }

  // 司会のリモコンの操作。見ていた画面と今の状態が違えば捨てる（二度押しや遅れて届いた操作が次の人・次の問題に効かないように）
  function command(c, m) {
    const seen = c.seen.get(m.boot) ?? -1;
    if (m.seq <= seen) {
      send(c.connId, msg('ack', { seq: m.seq, boot: m.boot }));
      return;
    }
    c.seen.set(m.boot, m.seq);
    if (c.seen.size > 8) c.seen.delete(c.seen.keys().next().value);

    const { app, buzz } = state();
    // ○✕と換算は、付ける人（target）が要る
    const judging = TARGET_OPS.includes(m.op);
    // 見ていた答える番もどの操作でも見る（誰も押していない画面のスルーが、届く直前の押しを消さないように）
    const same = m.boardBoot === buzz.boardBoot && m.epoch === buzz.epoch && m.stamp === stamp
      && (m.seen ?? null) === (buzz.current ?? null) && (!judging || m.target != null)
      // 確定だけは、見ていた印が今と同じときに限る（ボードとリモコンの両方で印を付けたとき）
      && (m.op !== 'boardCommit' || m.rev === buzz.board.rev)
      // 押す直前に届いた答えが確かめないまま消えないように、消えるときは司会が確かめたものだけ受ける
      && (m.op !== 'undo' || m.ok || !undoDropsAnswers(app, buzz))
      && (m.op !== 'through' || m.ok || !throughDropsAnswers(app, buzz));
    if (!same) {
      send(c.connId, msg('stale', { seq: m.seq, boot: m.boot }));
      c.lastView = null;
      flushClient(c);
      return;
    }
    send(c.connId, msg('ack', { seq: m.seq, boot: m.boot }));
    if (m.op.startsWith('board')) {
      boardCommand(m);
    } else if (m.op === 'convert') {
      if (canConvert(app, m.target) == null) store.dispatch({ type: 'answer/record', payload: { playerId: m.target, result: 'convert' } });
    } else if (judging) {
      if (canJudge(app, m.target) == null) store.dispatch({ type: 'answer/record', payload: { playerId: m.target, result: m.op } });
    } else if (m.op === 'through') {
      if (canThrough(app)) store.dispatch(throughAction(app));
    } else if (m.op === 'reset') {
      store.dispatch({ type: 'buzz/reset' });
    } else if (m.op === 'undo') {
      if (app.historyIndex >= 0) store.dispatch({ type: 'history/undo' });
    } else if (m.op === 'redo') {
      if (app.historyIndex < app.history.length - 1) store.dispatch({ type: 'history/redo' });
    }
    // 何も変わらなかったときも今の状態を返す
    c.lastView = null;
    flushClient(c);
  }

  function boardCommand(m) {
    const { app, buzz } = state();
    const mark = (value) => store.dispatch({ type: 'buzz/boardMark', payload: { targetId: m.target, mark: value } });
    switch (m.op) {
      case 'boardOpen': store.dispatch({ type: 'buzz/boardOpen', payload: { targetId: m.target } }); break;
      case 'boardOpenAll': store.dispatch({ type: 'buzz/boardOpenAll' }); break;
      case 'boardReopen': store.dispatch({ type: 'buzz/boardReopen' }); break;
      case 'boardRestWrong': store.dispatch({ type: 'buzz/boardRestWrong' }); break;
      case 'boardCorrect': mark('correct'); break;
      case 'boardWrong': mark('wrong'); break;
      case 'boardClear': mark(null); break;
      case 'boardCommit': if (buzz.board.phase === 'shown') store.dispatch(commitAction(app, buzz)); break;
      default: break;
    }
  }

  function onData(t, connId, raw) {
    if (t !== transport || stopped) return;
    const at = clock.now(); // 順番と秒差に使う時刻はハンドラーの入口で取る
    const conn = conns.get(connId);
    if (!conn) return;
    const m = checkFromPhone(raw);
    if (m === 'version') {
      send(connId, msg('error', { code: 'version' }));
      return;
    }
    if (!m) return;
    if (m.t === 'hello') {
      onHello(connId, conn, m);
      return;
    }
    // 交代の許可を待っているスマホにも返事をする（返事が無いとつなぎ直してしまうため）
    if (m.t === 'ping' && asks.has(connId)) {
      send(connId, msg('pong', { sentAt: m.sentAt }));
      return;
    }
    const c = conn.clientId ? clients.get(conn.clientId) : null;
    // 今も有効な接続からのものだけを受ける
    if (!c || c.connId !== connId) return;
    c.lastSeen = at;
    const wasAlive = c.alive;
    c.alive = true;
    switch (m.t) {
      case 'select':
        if (c.role === 'player') select(c, m.binding);
        break;
      case 'addName':
        if (c.role === 'player') addName(c, m);
        break;
      case 'press':
        if (c.role === 'player') press(c, m, at);
        break;
      case 'answer':
        if (c.role === 'player') answer(c, m);
        break;
      case 'cmd':
        if (c.role === 'host') command(c, m);
        break;
      case 'handover':
        if (c.role === 'host') answerAsk(c, m);
        break;
      case 'ping': {
        send(connId, msg('pong', { sentAt: m.sentAt }));
        const rtt = m.rtt == null ? c.rtt : Math.round(m.rtt);
        if (rtt !== c.rtt || !wasAlive) {
          c.rtt = rtt;
          emit();
        }
        break;
      }
      default:
        break;
    }
  }

  function onClose(t, connId) {
    if (t !== transport) return;
    const conn = conns.get(connId);
    conns.delete(connId);
    dropAsk(connId);
    if (!conn?.clientId) return;
    const c = clients.get(conn.clientId);
    // 入れ替わったあとの古い接続の close では何もしない
    if (c && c.connId === connId) {
      c.connId = null;
      c.alive = false;
      if (c.role === 'host') promoteWaiting();
      emit();
    }
  }

  // ---- 生存確認 ----
  function tick() {
    tickTimer = null;
    if (stopped) return;
    const now = clock.now();
    // スリープや裏に回ってタイマーが大きく空いたら、全員を今届いたことにしてから判定する
    if (now - lastTick > TICK_MS * 3) {
      for (const c of clients.values()) c.lastSeen = now;
    }
    lastTick = now;
    let changed = false;
    for (const c of clients.values()) {
      const alive = c.connId != null && now - c.lastSeen <= ALIVE_MS;
      if (alive !== c.alive) {
        c.alive = alive;
        changed = true;
      }
    }
    if (changed) emit();
    tickTimer = clock.setTimeout(tick, TICK_MS);
  }

  // ---- transport ----
  function openTransport() {
    retryTimer = null;
    if (stopped) return;
    const t = createTransport({ id: peerId });
    transport = t;
    t.on('open', () => {
      if (t !== transport) return;
      status = 'ready';
      idRetryFrom = null;
      emit();
    });
    t.on('signaling', (s) => {
      if (t !== transport || stopped) return;
      if (s === 'open') {
        status = 'ready';
      } else if (s === 'unavailable-id') {
        const now = clock.now();
        idRetryFrom ??= now;
        t.destroy();
        if (now - idRetryFrom >= ID_RETRY_LIMIT_MS) {
          status = 'idTaken';
        } else {
          status = 'waitingId';
          retryTimer = clock.setTimeout(openTransport, ID_RETRY_MS);
        }
      } else if (s === 'disconnected') {
        // データ接続は残る。transport が間隔を空けてつなぎ直す
        status = 'signalingLost';
      }
      emit();
    });
    t.on('connection', (connId) => {
      if (t !== transport) return;
      conns.set(connId, { clientId: null });
    });
    t.on('data', (connId, m) => onData(t, connId, m));
    t.on('close', (connId) => onClose(t, connId));
  }

  function kick(clientId) {
    const c = clients.get(clientId);
    if (!c) return;
    if (c.connId != null) {
      send(c.connId, msg('kicked', { code: 'byHost' }));
      conns.delete(c.connId);
      closeLater(c.connId);
    }
    clients.delete(clientId);
    if (c.role === 'host') promoteWaiting();
    emit();
  }

  lastHistory = state().app.history;
  lastHistoryIndex = state().app.historyIndex;
  const unsubscribe = store.subscribe(onStore);
  lastEpochKey = `${state().buzz.boardBoot}:${state().buzz.epoch}`;
  openTransport();
  tickTimer = clock.setTimeout(tick, TICK_MS);

  return {
    peerId,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getInfo() {
      if (info) return info;
      const list = [...clients.values()].map((c) => ({
        clientId: c.clientId,
        role: c.role,
        name: displayName(c),
        connected: c.connId != null,
        alive: c.connId != null && c.alive,
        rtt: c.rtt,
        flashAt: c.flashAt,
      }));
      const ROLE_ORDER = { host: 0, player: 1, viewer: 2 };
      list.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
      info = { status, clients: list };
      return info;
    },
    kick,
    getStats(clientId) {
      const c = clients.get(clientId);
      return c?.connId != null && transport?.getStats ? transport.getStats(c.connId) : Promise.resolve(null);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      unsubscribe();
      for (const id of [retryTimer, flushTimer, tickTimer]) if (id != null) clock.clearTimeout(id);
      transport?.destroy();
      transport = null;
      listeners.clear();
    },
  };
}
