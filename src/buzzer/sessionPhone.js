// 子機（スマホ）の接続管理（docs/design-buzzer.md「session」）
// つなぎ直しと、親機から届いた表示の受け取りを受け持つ。transport と時計は引数で受ける
import { msg, createJoiner, PEER_PREFIX, TARGET_OPS } from './protocol.js';
import { randomId } from './logic.js';

const PING_MS = 2000;
const NO_REPLY_MS = 5000; // 返事が無いと知らせる
const REBUILD_MS = 15000; // 返事が無いまま、またはつながらないままなら作り直す
const CALL_WAIT_MS = 8000; // ボードを呼んで、つながりも断られもしなければ、シグナリングが生きているかを確かめる
const PROBE_WAIT_MS = 4000; // 確かめても返事が無ければ作り直す（居ない相手の知らせは0.3秒ほどで来る）
const DIAL_GAP_MS = 4000; // 呼ぶ間隔の下限。断られてから2秒ほどのあいだに呼び直しても、返事が来ない
const AFTER_FRONT_MS = 10000; // 画面が前に戻ってからこの間に切れたら、シグナリングも切れているとみなす
const AFTER_ONLINE_MS = 10000; // 電波が戻った直後とみなす時間
const ACK_WAIT_MS = 1500;
const BACKOFF_MAX_MS = 10000;

export function createPhoneSession({
  createTransport, roomId, clientId, role = null, binding = null, clock, random = Math.random, onSave = () => {},
}) {
  const boardPeerId = PEER_PREFIX + roomId;
  const boot = randomId(12); // 起動ごとの乱数。seq と組で押しの重複を見分ける
  const listeners = new Set();
  const join = createJoiner();
  let transport = null;
  let connId = null;
  let attempt = 0;
  let seq = 0;
  let pending = null; // 返事を待っている押し・司会の操作
  let pendingAnswer = null; // 返事を待っている答え。押しと同時に送れるよう別に持つ
  let lastPongAt = 0;
  let dialedAt = -Infinity; // まだつながっていないボードを最後に呼んだ時刻
  let frontAt = -Infinity; // 画面が前に戻った時刻
  let onlineAt = -Infinity; // 端末の電波が戻った時刻
  let pingTimer = null;
  let rebuildTimer = null;
  let watchdog = null;
  let probe = null; // シグナリングが生きているかを確かめる呼び出し { id }
  let ackTimer = null;
  let answerTimer = null;
  let stopped = false;
  // 新しい接続の最初の表示は rev に関係なく受け取る（ボードが同じページで作り直すと rev が0から戻るため）
  let freshView = true;
  let freshWatch = true;
  let freshRemote = true;
  let staleHold = false; // stale の直後に届く remote 1件では、取り消しの知らせを消さない
  let started = false;

  let s = {
    link: 'connecting', // connecting / open / waiting（つなぎ直しを待っている） / stopped
    signaling: 'connecting', // connecting / open / disconnected
    noReply: false,
    retryAt: null,
    role,
    binding,
    roster: null,
    view: null,
    watch: null,
    remote: null, // 司会のリモコンの表示
    hostAsk: false, // 今の司会に交代を頼んで、許可を待っている
    rtt: null,
    notice: null, // 押しと司会の操作の知らせ: sent / stale / unconfirmed / replaced
    answerNotice: null, // 答えの知らせ: sent / stale / unconfirmed
    pressedAt: 0,
    stopReason: null, // full / byHost / otherTab / version
    error: null, // 名前を足せなかったなどの理由
  };

  function set(patch) {
    s = { ...s, ...patch };
    for (const fn of [...listeners]) fn();
  }

  function send(m) {
    if (transport && connId != null) transport.send(connId, m);
  }

  function clearTimers() {
    for (const id of [pingTimer, rebuildTimer, watchdog, ackTimer, answerTimer]) if (id != null) clock.clearTimeout(id);
    pingTimer = rebuildTimer = watchdog = ackTimer = answerTimer = null;
    if (probe?.id != null) transport?.close(probe.id);
    probe = null;
  }

  function teardown() {
    clearTimers();
    const t = transport;
    transport = null;
    connId = null;
    t?.destroy();
  }

  // Peer ごと作り直す。間隔は 1・2・4…最大10秒に、0〜1秒の揺らぎを足す
  // now は待たない。soon は揺らぎの分だけ待つ（会場の全員が同時に動く場面）
  function rebuild({ now = false, soon = false } = {}) {
    if (stopped) return;
    teardown();
    attempt++;
    const delay = now ? 0 : (soon ? 0 : Math.min(BACKOFF_MAX_MS, 1000 * 2 ** (attempt - 1))) + Math.floor(random() * 1000);
    set({ link: 'waiting', noReply: false, retryAt: clock.now() + delay });
    rebuildTimer = clock.setTimeout(build, delay);
  }

  // ボードだけが居なくなったとき。シグナリングにはつながっているので、同じ Peer のまま呼び直す
  // 作り直すとシグナリングへ毎回つなぎに行く。同じ会場の全員がそれを続けると、回線ごと1時間ほど断られる（docs/decisions/015）
  function redial() {
    if (stopped) return;
    if (!transport || s.signaling !== 'open') {
      rebuild();
      return;
    }
    // 裏に回っていたあいだにシグナリングも切れていて、まだ知らされていないことがある。待たずに1回だけ作り直す
    if (clock.now() - frontAt < AFTER_FRONT_MS) {
      frontAt = -Infinity;
      rebuild({ now: true });
      return;
    }
    clearTimers();
    const old = connId;
    connId = null;
    if (old != null) transport.close(old);
    attempt++;
    const wait = Math.max(Math.min(BACKOFF_MAX_MS, 1000 * 2 ** (attempt - 1)), dialedAt + DIAL_GAP_MS - clock.now());
    const delay = wait + Math.floor(random() * 1000);
    set({ link: 'waiting', noReply: false, retryAt: clock.now() + delay });
    rebuildTimer = clock.setTimeout(dial, delay);
  }

  // 次の番を待っている（最大10秒ほど）か、つなぎに行って失敗したまま見張りが切れるのを待っている（最大15秒）なら、今つなぎ直す
  // 今まさにつなぎに行っている途中なら、そのまま待つ
  function rebuildIfStalled(when) {
    if (s.link === 'waiting' || (s.link === 'connecting' && s.signaling === 'disconnected' && connId == null)) rebuild(when);
  }

  function call(t) {
    dialedAt = clock.now();
    connId = t.connect(boardPeerId);
    if (watchdog != null) clock.clearTimeout(watchdog);
    watchdog = clock.setTimeout(checkSignaling, CALL_WAIT_MS);
  }

  // ボードが居ないときも、返事はいつも来るとは限らない。ほかのスマホが断られた直後に呼ぶと、サーバーは何も返さない
  // 返事が無いだけで作り直すと、人数が多いほど作り直しが増える。誰も使っていない ID を呼び、返事があればそのまま呼び直す
  function checkSignaling() {
    watchdog = null;
    if (stopped || s.link === 'open') return;
    // ボードの応答は届いていて、道が開くのを待っている（遅い回線）。切らずに、呼んでから15秒まで待つ
    if (connId != null && transport.answered(connId)) {
      watchdog = clock.setTimeout(() => {
        watchdog = null;
        if (s.link !== 'open') rebuild();
      }, REBUILD_MS - CALL_WAIT_MS);
      return;
    }
    if (connId != null) transport.close(connId);
    connId = null;
    probe = { id: null };
    probe.id = transport.connect(`${boardPeerId}-${randomId(8)}`);
    watchdog = clock.setTimeout(() => {
      watchdog = null;
      rebuild();
    }, PROBE_WAIT_MS);
  }

  function dialSoon() {
    clearTimers();
    const delay = Math.floor(random() * 1000);
    set({ link: 'waiting', noReply: false, retryAt: clock.now() + delay });
    rebuildTimer = clock.setTimeout(dial, delay);
  }

  function dial() {
    rebuildTimer = null;
    if (stopped) return;
    // 待っているあいだにシグナリングが切れていたら、作り直す
    if (!transport || s.signaling !== 'open') {
      teardown();
      build();
      return;
    }
    set({ link: 'connecting', retryAt: null });
    call(transport);
  }

  function sendHello() {
    // 押すか観戦かを選ぶまでは名乗らない。司会の交代を頼んでいるときだけは頼みを送り直す
    if (!s.role) {
      if (s.hostAsk) send(msg('hello', { clientId, role: 'host', ask: true }));
      return;
    }
    send(msg('hello', { clientId, role: s.role, binding: s.role === 'player' ? s.binding : null }));
  }

  function ping() {
    if (pingTimer != null) clock.clearTimeout(pingTimer);
    pingTimer = null;
    if (stopped || connId == null) return;
    const since = clock.now() - lastPongAt;
    if (since > REBUILD_MS) {
      rebuild();
      return;
    }
    if ((since > NO_REPLY_MS) !== s.noReply) set({ noReply: since > NO_REPLY_MS });
    send(msg('ping', { sentAt: clock.now(), rtt: s.rtt }));
    pingTimer = clock.setTimeout(ping, PING_MS);
  }

  function onData(t, from, raw) {
    if (t !== transport || from !== connId) return;
    const m = join(raw);
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'roster':
        set({ roster: m });
        break;
      case 'view': {
        const old = s.view;
        if (!freshView && old && old.boardBoot === m.boardBoot && m.rev <= old.rev) return;
        freshView = false;
        const patch = { view: m };
        // ボードで人が消えた・別の子機に取られたら、選び直してもらう
        if ((m.status.kind === 'unbound' || m.status.kind === 'rebind') && s.binding) {
          patch.binding = null;
          onSave({ role: s.role, binding: null });
        }
        if (old && old.epoch !== m.epoch && s.notice === 'stale') patch.notice = null;
        // 間に合わなかった知らせは、次の問題になるか受け付けに戻るまで残す。接続テスト中は board が届かないので触らない
        if (s.answerNotice === 'stale' && m.board && old?.board && (old.board.no !== m.board.no || old.board.phase !== m.board.phase)) patch.answerNotice = null;
        const bound = m.me?.binding;
        if (bound && JSON.stringify(bound) !== JSON.stringify(s.binding)) {
          patch.binding = bound;
          onSave({ role: s.role, binding: bound });
        }
        set(patch);
        break;
      }
      case 'watch': {
        const old = s.watch;
        if (!freshWatch && old && old.boardBoot === m.boardBoot && m.rev <= old.rev) return;
        freshWatch = false;
        set({ watch: m });
        break;
      }
      case 'remote': {
        const old = s.remote;
        if (!freshRemote && old && old.boardBoot === m.boardBoot && m.rev <= old.rev) return;
        freshRemote = false;
        const patch = { remote: m };
        if (staleHold) staleHold = false;
        else if (old && s.notice === 'stale' && (old.epoch !== m.epoch || old.stamp !== m.stamp)) patch.notice = null;
        set(patch);
        break;
      }
      case 'ack':
        if (pending && pending.seq === m.seq && m.boot === boot) {
          pending = null;
          if (s.notice === 'unconfirmed' || s.notice === 'sent') set({ notice: null });
        } else if (pendingAnswer && pendingAnswer.seq === m.seq && m.boot === boot) {
          pendingAnswer = null;
          if (s.answerNotice === 'unconfirmed' || s.answerNotice === 'sent') set({ answerNotice: null });
        }
        break;
      case 'stale':
        if (m.boot === boot && pendingAnswer?.seq === m.seq) {
          pendingAnswer = null;
          set({ answerNotice: 'stale' });
          break;
        }
        if (m.boot === boot && pending?.seq === m.seq) pending = null;
        if (s.role === 'host') staleHold = true;
        set({ notice: 'stale' });
        break;
      case 'pong':
        lastPongAt = clock.now();
        set({ rtt: Math.max(0, Math.round(clock.now() - m.sentAt)), noReply: false });
        break;
      case 'replaced':
        onSave({ role: s.role, binding: null });
        set({ binding: null, notice: 'replaced', answerNotice: null });
        break;
      case 'hostGranted':
        // 交代を許可された（または司会がいなくなった）。司会のリモコンになる
        onSave({ role: 'host', binding: null });
        freshRemote = true;
        set({ role: 'host', binding: null, hostAsk: false, remote: null, error: null, notice: null });
        break;
      case 'hostMoved':
        // 司会をほかのスマホに渡した。観戦に移る
        onSave({ role: 'viewer', binding: null });
        pending = null;
        freshWatch = true;
        set({ role: 'viewer', remote: null, notice: null, error: 'hostMoved' });
        break;
      case 'kicked':
        stop(m.code === 'full' || m.code === 'otherTab' ? m.code : 'byHost');
        break;
      case 'error':
        if (m.code === 'version') stop('version');
        else if (m.code === 'hostTaken') {
          // ほかのスマホが司会をしている。役割を選び直してもらう
          onSave({ role: null, binding: null });
          set({ role: null, remote: null, hostAsk: false, error: m.code });
        } else if (m.code === 'hostDenied') set({ hostAsk: false, error: m.code });
        else set({ error: m.code });
        break;
      default:
        break;
    }
  }

  function build() {
    rebuildTimer = null;
    if (stopped) return;
    set({ link: 'connecting', signaling: 'connecting', retryAt: null });
    const t = createTransport({ id: null });
    transport = t;
    t.on('signaling', (st) => {
      if (t !== transport) return;
      set({ signaling: st === 'open' ? 'open' : st === 'disconnected' ? 'disconnected' : s.signaling });
      // Android は「電波が戻った」と知らせた直後、まだ通信できないことがある。そのあいだの失敗だけは見張りを待たずに試し直す
      // いつも試し直すと、サービスに断られている最中に回数が増える（docs/decisions/015）
      if (st === 'disconnected' && s.link === 'connecting' && connId == null && clock.now() - onlineAt < AFTER_ONLINE_MS) rebuild();
    });
    t.on('open', () => {
      if (t !== transport) return;
      set({ signaling: 'open' });
      // PeerJS はシグナリングのつなぎ直しでも open を出す。つながっている接続は捨てない
      // 呼び直しを待っているあいだは、その時刻まで待つ
      if (connId == null && rebuildTimer == null && !probe) call(t);
    });
    t.on('connection', (id) => {
      if (t !== transport || id !== connId) return;
      attempt = 0;
      dialedAt = -Infinity; // つながったので、次に切れたときは間隔の下限が要らない
      freshView = true;
      freshWatch = true;
      freshRemote = true;
      lastPongAt = clock.now();
      if (watchdog != null) clock.clearTimeout(watchdog);
      watchdog = null;
      set({ link: 'open', noReply: false });
      sendHello();
      // つなぎ直したあとも押しは送り直さない。最新の view を見て押し直してもらう
      pending = null;
      pendingAnswer = null;
      if (s.notice === 'sent' || s.notice === 'unconfirmed') set({ notice: null });
      if (s.answerNotice === 'sent' || s.answerNotice === 'unconfirmed') set({ answerNotice: null });
      ping();
    });
    t.on('data', (id, m) => onData(t, id, m));
    t.on('close', (id) => {
      if (t === transport && id === connId) redial();
    });
    t.on('connectError', () => {
      // 前の呼び出しの知らせが遅れて届いたものは捨てる
      if (t !== transport || rebuildTimer != null || s.link === 'open') return;
      if (probe && s.signaling === 'open') dialSoon();
      else redial();
    });
    // シグナリングにつながらないまま止まっていたら作り直す
    watchdog = clock.setTimeout(() => {
      watchdog = null;
      if (t === transport && s.link !== 'open') rebuild();
    }, REBUILD_MS);
  }

  // 押す。見ていた問題の印を付け、返事が無ければ「確かめられない」にする
  function press() {
    if (s.link !== 'open' || !s.view || s.role !== 'player') return false;
    seq++;
    pending = { seq };
    send(msg('press', { seq, boot, boardBoot: s.view.boardBoot, epoch: s.view.epoch }));
    set({ notice: 'sent', pressedAt: clock.now() });
    const mine = seq;
    if (ackTimer != null) clock.clearTimeout(ackTimer);
    ackTimer = clock.setTimeout(() => {
      ackTimer = null;
      if (pending?.seq === mine) set({ notice: 'unconfirmed' });
    }, ACK_WAIT_MS);
    return true;
  }

  // ボード解答の答えを送る。box は見ていた答えの置き場の番号
  function submitAnswer(text) {
    if (s.link !== 'open' || !s.view?.board || s.role !== 'player') return false;
    seq++;
    pendingAnswer = { seq };
    send(msg('answer', { seq, boot, boardBoot: s.view.boardBoot, box: s.view.board.no, text }));
    set({ answerNotice: 'sent' });
    const mine = seq;
    if (answerTimer != null) clock.clearTimeout(answerTimer);
    answerTimer = clock.setTimeout(() => {
      answerTimer = null;
      if (pendingAnswer?.seq === mine) set({ answerNotice: 'unconfirmed' });
    }, ACK_WAIT_MS);
    return true;
  }

  function stop(reason) {
    stopped = true;
    teardown();
    set({ link: 'stopped', stopReason: reason });
  }

  return {
    getState: () => s,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // 2回呼んでも1回しか始めない（StrictMode の effect の二重実行のため）
    start() {
      if (started) return;
      started = true;
      build();
    },
    // 押す。送れたら true
    press,
    // ボード解答の答えを送る。送れたら true
    submitAnswer,
    // 司会のリモコンの操作。見ていた画面の印を一緒に送り、親機で今の状態と違えば捨ててもらう
    // ○✕の target は省けば答える番の人。一覧から選んだ人に付けるときは渡す。換算は必ず一覧の人を渡す
    // confirmed は、届いている答えが消えることを確かめたとき
    command(op, targetId = null, { confirmed = false } = {}) {
      const r = s.remote;
      // 返事を待っているあいだは次を送らない（二度押しで2回目だけが取り消されるのを防ぐ）
      if (s.link !== 'open' || !r || s.role !== 'host' || pending) return false;
      seq++;
      pending = { seq };
      const seen = r.current?.targetId ?? null;
      const target = op === 'correct' || op === 'wrong' ? targetId ?? seen : TARGET_OPS.includes(op) ? targetId : null;
      send(msg('cmd', { op, seq, boot, boardBoot: r.boardBoot, epoch: r.epoch, stamp: r.stamp, seen, target, rev: r.board?.rev ?? null, ok: confirmed }));
      set({ notice: 'sent' });
      const mine = seq;
      if (ackTimer != null) clock.clearTimeout(ackTimer);
      ackTimer = clock.setTimeout(() => {
        ackTimer = null;
        if (pending?.seq === mine) {
          pending = null;
          set({ notice: 'unconfirmed' });
        }
      }, ACK_WAIT_MS);
      return true;
    },
    setRole(role) {
      onSave({ role, binding: role === 'player' ? s.binding : null });
      set({ role, hostAsk: false, error: null });
      sendHello();
    },
    // 今の司会に交代を頼む。許可されると hostGranted が届く
    askHost() {
      if (s.link !== 'open' || s.role) return false;
      set({ hostAsk: true, error: null });
      sendHello();
      return true;
    },
    // 司会が交代の頼みに答える
    answerAsk(askClientId, allow) {
      if (s.link !== 'open' || s.role !== 'host') return false;
      send(msg('handover', { clientId: askClientId, allow }));
      return true;
    },
    select(binding) {
      onSave({ role: s.role, binding });
      set({ binding, error: null, notice: null, answerNotice: null });
      send(msg('select', { binding }));
    },
    unselect() {
      onSave({ role: s.role, binding: null });
      set({ binding: null, error: null, notice: null, answerNotice: null });
      send(msg('select', { binding: null }));
    },
    addName(name, teamId = null) {
      set({ error: null });
      send(msg('addName', { name, teamId }));
    },
    // 画面が前に戻った。返事の時刻を今に置き直してすぐ確かめる。待っている最中なら今つなぎ直す
    foreground() {
      if (stopped) return;
      if (s.link === 'open') {
        frontAt = clock.now();
        lastPongAt = clock.now();
        if (pingTimer != null) clock.clearTimeout(pingTimer);
        ping();
      } else {
        rebuildIfStalled({ now: true });
      }
    },
    // 端末の電波が戻った。次の番を待たずにつなぎ直す
    // シグナリングの線が生きていれば何もしない。Wi-Fi が一瞬切れただけで、会場の全員が同時に作り直すのを防ぐ（docs/decisions/015）
    online() {
      // 短い切断では、まだ切れたと気づいていないうちに電波が戻る。すぐあとで切れて失敗したときのために、時刻は必ず覚える
      onlineAt = clock.now();
      if (stopped || s.link === 'open' || s.signaling === 'open') return;
      attempt = 0;
      rebuildIfStalled({ soon: true });
    },
    retry() {
      stopped = false;
      attempt = 0;
      set({ stopReason: null });
      rebuild({ now: true });
    },
    destroy() {
      stopped = true;
      teardown();
      listeners.clear();
    },
  };
}
