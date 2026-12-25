import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isValidRoomId, loadPhoneEntry, savePhoneEntry } from '../buzzer/storage.js';
import { createPhoneSession } from '../buzzer/sessionPhone.js';
import { formatGap, ordinal } from '../buzzer/actions.js';
import { NAME_MAX } from '../buzzer/protocol.js';
import { colorOf, loadButtonLook, saveButtonLook } from './buttonLook.js';
import ButtonSettings from './ButtonSettings.jsx';
import { AnswerForm, AnswerShown, PlayerTabs, WatchAnswers } from './BoardAnswer.jsx';
import { cleanAnswer } from '../buzzer/boardAnswer.js';

const clock = {
  now: () => performance.timeOrigin + performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

// session はモジュールで1つ（StrictMode で effect が2回走っても Peer を増やさない）
let phone = null;
let loadError = false;

function getPhone(roomId) {
  if (phone || loadError) return phone;
  const entry = loadPhoneEntry(roomId);
  phone = createPhoneSession({
    createTransport: (opts) => transportFactory(opts),
    roomId,
    clientId: entry.clientId,
    role: entry.role,
    binding: entry.binding,
    clock,
    onSave: (patch) => savePhoneEntry(roomId, patch),
  });
  return phone;
}

// PeerJS は使うときに読み込む。読めないときは再読み込みを促す
let transportFactory = null;
// 中継の入場券も先に取る。4秒で取れなければ直接つなぐ方式で始める
const ready = Promise.all([
  import('../buzzer/transportPeer.js'),
  import('../buzzer/ice.js').then((m) => m.loadRelay({ timeoutMs: 4000 })).catch(() => null),
]).then(
  ([m]) => {
    transportFactory = m.createPeerTransport;
  },
  () => {
    loadError = true;
  },
);

const ERROR_TEXT = {
  nameTaken: 'その名前はもういます。一覧から選んでください',
  slotFull: 'このチームには空きがありません。司会に枠を足してもらってください',
  unknownBinding: 'その名前は見つかりませんでした。選び直してください',
  unknownTeam: 'そのチームは見つかりませんでした',
  emptyName: '名前を入れてください',
  addFailed: '加われませんでした。司会に知らせてください',
};

const STOP_TEXT = {
  full: '満員です。押す人は15台、観戦の人は10台までです',
  byHost: 'ボードから外されました',
  otherTab: 'このスマホで参加ページをもう1つ開いています。使わない方を閉じてください',
  version: 'ページを再読み込みしてください',
};

function useWakeLock(active) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return undefined;
    let lock = null;
    let alive = true;
    const request = async () => {
      try {
        if (document.visibilityState === 'visible' && !lock) {
          lock = await navigator.wakeLock.request('screen');
          lock.addEventListener?.('release', () => { lock = null; });
          if (!alive) lock.release();
        }
      } catch {
        // 消灯を止められない端末でも押すことはできる
      }
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', request);
      lock?.release?.().catch(() => {});
    };
  }, [active]);
}

// 画面が前に戻ったら（visibilitychange と pageshow のどちらでも1回だけ）すぐ確かめる。電波が戻ったときも待たずにつなぎ直す
function useForeground(session) {
  useEffect(() => {
    if (!session) return undefined;
    let last = 0;
    const onBack = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - last < 1000) return;
      last = now;
      session.foreground();
    };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('pageshow', onBack);
    window.addEventListener('online', session.online);
    return () => {
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('pageshow', onBack);
      window.removeEventListener('online', session.online);
    };
  }, [session]);
}

function Screen({ children, className = '', ...rest }) {
  return <div className={`min-h-[100dvh] flex flex-col bg-stage text-ink select-none ${className}`} {...rest}>{children}</div>;
}

function Center({ title, children }) {
  return (
    <Screen>
      <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-xl font-bold">{title}</p>
        {children}
      </div>
    </Screen>
  );
}

const BIG_BUTTON = 'w-full py-4 rounded-2xl text-lg font-bold transition-transform active:scale-[0.98]';
// 文字だけの小さな操作。指で押せる高さ（44px 以上）を取る
const TEXT_LINK = 'px-3 py-3 rounded-lg text-sm text-ink-dim underline underline-offset-4 active:bg-panel-edge/60';
// 名前やチームを選ぶボタン
const PICK_BUTTON = 'w-full py-3 px-2 rounded-xl bg-panel border border-panel-edge transition-colors active:bg-lamp/15 active:border-lamp';

// ボードのカードと同じ札（通過席・休み・失格の危機 など）と、点の下の1行（誤答で3✕ など）
const CHIP_TONES = {
  lamp: 'bg-lamp/15 text-lamp border-lamp/40',
  ok: 'bg-ok/15 text-ok border-ok/40',
  ng: 'bg-ng/15 text-ng border-ng/40',
  dim: 'bg-panel-edge/60 text-ink-dim border-panel-edge',
};

function StateLine({ badges = [], sub = null, className = '' }) {
  if (badges.length === 0 && !sub) return null;
  return (
    <p className={`flex flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
      {badges.map((b) => (
        <span key={b.label} className={`px-2 py-1 rounded-full border text-xs font-bold leading-none whitespace-nowrap ${CHIP_TONES[b.tone] ?? CHIP_TONES.lamp}`}>{b.label}</span>
      ))}
      {sub && <span className="text-sm text-ink-dim tabular-nums">{sub}</span>}
    </p>
  );
}

function LinkBanner({ s }) {
  if (s.link === 'open') {
    return s.noReply ? <p className="px-4 py-2 bg-ng/15 text-ng text-sm font-bold text-center">ボードから返事がありません</p> : null;
  }
  const seconds = s.retryAt ? Math.max(0, Math.ceil((s.retryAt - clock.now()) / 1000)) : null;
  const why = s.signaling === 'disconnected'
    ? 'つなぐ手続きのサービスに届いていません。Wi-Fi とモバイル回線を切り替えて試してください'
    : s.link === 'waiting'
      ? `つなぎ直します${seconds != null ? `（${seconds}秒後）` : ''}`
      : 'つないでいます…';
  return (
    <div className="px-4 py-2 bg-ng/15 text-ng text-sm font-bold text-center">
      <p>つながっていません</p>
      <p className="text-xs font-semibold">{why}</p>
    </div>
  );
}

function RoleChooser({ session, s }) {
  return (
    <Center title="早押しに参加します">
      <div className="w-full max-w-sm flex flex-col gap-3">
        {(s.error === 'hostTaken' || s.error === 'hostDenied' || s.hostAsk) && (
          <div className="rounded-2xl bg-panel border border-panel-edge p-4 flex flex-col gap-3">
            <p className={`text-sm font-bold ${s.hostAsk ? 'text-ink-dim' : 'text-ng'}`}>
              {s.hostAsk ? '今の司会の許可を待っています…' : s.error === 'hostDenied' ? '司会の交代を断られました' : 'ほかのスマホが司会をしています'}
            </p>
            {!s.hostAsk && (
              <button type="button" onClick={() => session.askHost()} disabled={s.link !== 'open'} className="py-3 rounded-xl bg-lamp/15 text-lamp font-bold disabled:opacity-40">
                司会の交代を頼む
              </button>
            )}
          </div>
        )}
        <button type="button" onClick={() => session.setRole('player')} className={`${BIG_BUTTON} bg-lamp text-stage`}>
          押す
        </button>
        <button type="button" onClick={() => session.setRole('viewer')} className={`${BIG_BUTTON} bg-panel border border-panel-edge`}>
          観戦
        </button>
        {/* 司会がいると分かったあとは、上の「司会の交代を頼む」から頼む */}
        {!(s.error === 'hostTaken' || s.error === 'hostDenied' || s.hostAsk) && (
          <button type="button" onClick={() => session.setRole('host')} className="mt-2 py-3 rounded-xl text-base font-semibold text-ink-dim underline underline-offset-4 active:bg-panel-edge/60">
            司会（○✕を付けるリモコン）
          </button>
        )}
      </div>
    </Center>
  );
}

function AddNameForm({ onAdd }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full py-3 rounded-xl text-base font-semibold border border-dashed border-ink-dim/50 text-ink-dim">
        一覧に無い
      </button>
    );
  }
  const submit = () => {
    if (name.trim()) onAdd(name.trim());
  };
  return (
    <div className="flex gap-2">
      <input
        autoFocus
        value={name}
        maxLength={NAME_MAX}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit(); }}
        placeholder="自分の名前"
        aria-label="自分の名前"
        className="flex-1 min-w-0 px-3 py-3 rounded-xl border border-panel-edge bg-panel text-base select-text"
      />
      <button type="button" onClick={submit} className="px-4 rounded-xl bg-lamp text-stage font-bold">
        加わる
      </button>
    </div>
  );
}

function Join({ session, s }) {
  const [teamId, setTeamId] = useState(null);
  const roster = s.roster;
  const error = s.error ? ERROR_TEXT[s.error] ?? '' : '';
  let body;
  if (!roster) {
    body = <p className="text-ink-dim text-center">名前の一覧を受け取っています…</p>;
  } else if (roster.kind === 'players') {
    body = (
      <>
        <ul className="grid grid-cols-2 gap-2">
          {roster.players.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => session.select({ kind: 'player', playerId: p.id })} className={`${PICK_BUTTON} font-semibold break-words`}>
                {p.name}
              </button>
            </li>
          ))}
        </ul>
        <AddNameForm onAdd={(name) => session.addName(name)} />
      </>
    );
  } else {
    const team = roster.teams.find((t) => t.id === teamId);
    body = !team ? (
      roster.teams.length === 0 ? (
        <p className="text-ink-dim text-center">まだチームがありません。司会がボードで作るのを待ってください</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {roster.teams.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => setTeamId(t.id)} className={`${PICK_BUTTON} font-bold text-lg`}>
                {t.name}
              </button>
            </li>
          ))}
        </ul>
      )
    ) : (
      <>
        <button type="button" onClick={() => setTeamId(null)} className={`${TEXT_LINK} -ml-3 self-start`}>チームを選び直す</button>
        <p className="font-bold text-lg">{team.name}</p>
        <ul className="grid grid-cols-2 gap-2">
          {team.members.map((m) => (
            <li key={`${m.slotId}:${m.name}`}>
              <button type="button" onClick={() => session.select({ kind: 'member', slotId: m.slotId, name: m.name })} className={`${PICK_BUTTON} font-semibold break-words`}>
                {m.name}
              </button>
            </li>
          ))}
        </ul>
        {team.canAdd ? <AddNameForm onAdd={(name) => session.addName(name, team.id)} /> : <p className="text-sm text-ink-dim">このチームに空きはありません</p>}
      </>
    );
  }
  return (
    <Screen>
      <LinkBanner s={s} />
      <div className="flex-1 w-full max-w-md mx-auto flex flex-col gap-3 p-4">
        <p className="text-xl font-bold">自分の名前を選んでください</p>
        {s.notice === 'replaced' && <p className="text-sm font-bold text-ng">別のスマホが同じ名前を選びました。選び直してください</p>}
        {error && <p className="text-sm font-bold text-ng">{error}</p>}
        {body}
        <button type="button" onClick={() => session.setRole('viewer')} className={`${TEXT_LINK} mt-auto self-center`}>観戦にする</button>
      </div>
    </Screen>
  );
}

function statusOf(s) {
  const v = s.view;
  if (s.notice === 'stale') return { text: '問題が切り替わりました。もう一度押してください', tone: 'ng', canPress: true };
  if (s.notice === 'unconfirmed') return { text: '届いたか確かめられません', tone: 'ng', canPress: true };
  if (!v) return { text: '', tone: 'dim', canPress: false };
  const st = v.status;
  if (st.kind === 'test') return { text: 'テスト中（押すとボードの一覧で光ります）', tone: 'dim', canPress: true };
  // 着順はボタンの中に大きく出す
  if (st.kind === 'order') {
    return { text: '', tone: 'dim', canPress: false, first: st.n === 1, rank: ordinal(st.n), gap: st.n > 1 ? formatGap(st.gapMs) : null };
  }
  if (s.notice === 'sent') return { text: '押しました', tone: 'lamp', canPress: false };
  if (st.kind === 'blocked') return { text: st.reason, tone: 'dim', canPress: false };
  // 押せるときは文字を出さず、ボタンの色で知らせる
  if (st.kind === 'ready') return { text: '', tone: 'ink', canPress: true };
  return { text: '', tone: 'dim', canPress: false };
}

// これより短い間に続いた押しは、同時に触れた別の指とみなして送らない（ミリ秒）
const SAME_PRESS_MS = 80;

const TONE = { ng: 'text-ng', ok: 'text-ok', lamp: 'text-lamp', ink: 'text-ink', dim: 'text-ink-dim' };

// tabs は答えを書く画面への切り替え（出さないときは null）
function Buzzer({ session, s, tabs = null }) {
  const [flash, setFlash] = useState(false);
  const [held, setHeld] = useState(false);
  const [look, setLook] = useState(loadButtonLook);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 設定を開いているあいだボタンを置く空き（上の名前と文字の下端から、設定の上端まで）
  const [gap, setGap] = useState(null);
  const topRef = useRef(null);
  const sheetRef = useRef(null);
  const open = s.link === 'open';
  // つながっていないあいだは押しても届かないので、押せる表示にしない
  const status = open ? statusOf(s) : { text: 'つながるのを待っています', tone: 'dim', canPress: false };
  const pressable = open && status.canPress;

  // 名前の札の折り返し・つながりの帯・画面の回転で高さが変わっても追いかける
  useEffect(() => {
    if (!settingsOpen) return undefined;
    const measure = () => {
      const top = topRef.current?.getBoundingClientRect().bottom ?? 0;
      const sheet = sheetRef.current?.offsetHeight ?? 0;
      const room = Math.max(0, window.innerHeight - top - sheet);
      setGap((g) => (g && g.top === top && g.bottom === sheet && g.room === room ? g : { top, bottom: sheet, room }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (topRef.current) ro.observe(topRef.current);
    if (sheetRef.current) ro.observe(sheetRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (!flash) return undefined;
    const id = setTimeout(() => setFlash(false), 250);
    return () => clearTimeout(id);
  }, [flash]);

  // 2本の指がほぼ同時に触れたときに2回送らないよう、送った直後の押しは捨てる。
  // 接続テスト中は送ったあとも押せるままなので、画面の描き直しを待つだけでは防げない
  const lastSent = useRef(-Infinity);
  const press = () => {
    if (!pressable) return;
    if (performance.now() - lastSent.current < SAME_PRESS_MS) return;
    if (session.press()) {
      lastSent.current = performance.now();
      // iPhone は震えないので、画面の色でも知らせる
      navigator.vibrate?.(30);
      setFlash(true);
    }
  };

  const changeLook = (next) => {
    setLook(next);
    saveButtonLook(next);
  };

  // 押す入口は1つだけにする（ボタンと画面の両方で受けると、1回触れただけで2回送ってしまう）
  // 「画面のどこでも押せる」が入っていれば画面で、切れていればボタンで受ける
  // 2本目の指も受ける（スマホを持つ指が画面の端に触れていると、ボタンを押す指は2本目になる）
  const down = useRef(new Set());
  const onPressDown = (e) => {
    if (e.button !== 0) return;
    // 画面で受けるときも、ほかのボタンと設定の中を触ったときは押さない
    if (look.anywhere && e.target.closest('button:not(.buzz-button), a, [role="dialog"], [role="group"]')) return;
    e.preventDefault();
    // 1本目の指（ほかに触れている指が無い）なら、離したことを受け取りそこねた指の記録を消す。
    // 消し残すと、押し込まれた見た目のまま戻らなくなる
    if (e.isPrimary) down.current.clear();
    down.current.add(e.pointerId);
    setHeld(true);
    press();
  };
  // 指を1本離しても、ほかの指が残っていれば押した見た目のままにする
  const release = (e) => {
    down.current.delete(e.pointerId);
    setHeld(down.current.size > 0);
  };
  const screenHandlers = look.anywhere
    ? { onPointerDown: onPressDown, onPointerUp: release, onPointerCancel: release, className: 'touch-none overscroll-none' }
    : {};
  const buttonHandlers = look.anywhere
    ? {}
    : { onPointerDown: onPressDown, onPointerUp: release, onPointerCancel: release, onPointerLeave: release };

  const color = colorOf(look);
  const tone = flash ? 'tone-flash' : status.first ? 'tone-first' : status.rank ? 'tone-ranked' : pressable ? 'tone-ready' : 'tone-off';

  const me = s.view?.me;
  // 下の大きな文字（押せない理由）に入っている札は、重なるので出さない（「休み あと2問」・チーム戦の「勝ち」など）
  const chips = (me?.badges ?? []).filter((b) => !status.text.includes(b.label));
  return (
    <Screen {...screenHandlers}>
      <div ref={topRef}>
      <LinkBanner s={s} />
      <header className="flex items-start gap-3 px-4 pt-3">
        <div className="flex-1 min-w-0">
          <p className="text-lg font-bold truncate">{me?.name ?? ''}</p>
          <StateLine badges={chips} sub={me?.sub} className="mt-1" />
        </div>
        <p className="text-2xl font-black text-lamp tabular-nums">{me?.score ?? ''}</p>
      </header>
      {tabs}
      {/* スマホを横に持つと真ん中はボタンで埋まるので、文字はボタンの左の空きに出す（幅はボタンの半分 26vh を引いた残り） */}
      <p
        className={`px-4 pt-2 pb-3 text-center text-2xl font-black min-h-[3.5rem] [@media(max-height:480px)]:w-[calc(50vw-26vh)] [@media(max-height:480px)]:text-left [@media(max-height:480px)]:text-lg [@media(max-height:480px)]:leading-snug ${TONE[status.tone]}`}
        aria-live="assertive"
      >
        {status.text}
      </p>
      </div>
      <div className="flex-1" />
      {/* ボタンは画面の真ん中に置く（上の名前と下のリンクの高さの差で下にずれないように）。設定を開いているあいだは、設定の上の空きの真ん中に小さく置く */}
      <div
        className="fixed inset-x-0 top-0 px-4 flex items-center justify-center pointer-events-none"
        // 開いているあいだは上の名前と押せない理由の文字にも重ねない
        style={settingsOpen && gap ? { top: gap.top, bottom: gap.bottom } : { bottom: 0 }}
      >
        <button
          type="button"
          {...buttonHandlers}
          // キーボードで押したとき（detail が 0）だけ click で送る。触れたときは pointerdown で送っている
          onClick={(e) => { if (e.detail === 0) press(); }}
          onContextMenu={(e) => e.preventDefault()}
          aria-disabled={!pressable}
          aria-label={status.rank ? `押す（${status.rank}）` : '押す'}
          className={`buzz-button skin-${look.shape} pointer-events-auto relative aspect-square ${
            settingsOpen ? '' : 'w-[min(72vw,52vh)]'
          } touch-none select-none flex flex-col items-center justify-center font-black ${held && pressable ? 'is-held' : ''} ${tone}`}
          // 選んだ色は「押せる」ときの色だけを置き換える。1番の緑・2番目以降・押せないときの色は変えない
          style={{
            ...(tone === 'tone-ready' ? { '--face': color.face, '--rim': color.rim } : {}),
            // 空きに収まる大きさにする（縁や枠の分として 3rem ほど残す）
            ...(settingsOpen ? { width: `min(56vw, max(4rem, ${gap?.room ?? 0}px - 3rem))` } : {}),
          }}
        >
          {status.rank && <span className="text-[min(18vw,13vh)] leading-none tabular-nums">{status.rank}</span>}
          {status.gap && <span className="mt-2 text-[min(5vw,3.5vh)] font-bold tabular-nums opacity-80">{status.gap}</span>}
        </button>
      </div>
      <div className="relative flex items-center px-1 pb-1 text-sm text-ink-dim">
        <button type="button" onClick={() => session.unselect()} className={TEXT_LINK}>選び直す</button>
        <button type="button" onClick={() => setSettingsOpen(true)} className={TEXT_LINK}>ボタンの設定</button>
        {/* つながっていないあいだの数字は古いので出さない */}
        <span className="ml-auto px-3 tabular-nums">{open && s.rtt != null ? `電波の遅さ ${s.rtt}ms` : ''}</span>
      </div>
      {settingsOpen && (
        <ButtonSettings
          look={look}
          onChange={changeLook}
          onClose={() => setSettingsOpen(false)}
          sheetRef={sheetRef}
        />
      )}
    </Screen>
  );
}

// 答えを書く画面と、採点中の自分の答え
function BoardAnswer({ s, tabs, children }) {
  const { me } = s.view;
  return (
    <Screen>
      <LinkBanner s={s} />
      <header className="flex items-start gap-3 px-4 pt-3">
        <div className="flex-1 min-w-0">
          <p className="text-lg font-bold truncate">{me.name}</p>
          <StateLine badges={me.badges} sub={me.sub} className="mt-1" />
        </div>
        <p className="text-2xl font-black text-lamp tabular-nums">{me.score}</p>
      </header>
      {tabs}
      {children}
    </Screen>
  );
}

// 押す人の画面。早押しと答えを書く画面を切り替える。チーム戦と接続テスト中は board が届かないので早押しだけ
function Player({ session, s }) {
  const { board, status } = s.view;
  // 切り替えと書きかけは、問題（答えの置き場の番号）と組で覚える。問題が替わると早押しの画面と空の欄に戻る
  const [tab, setTab] = useState({ no: null, name: 'press' });
  const [draft, setDraft] = useState({ no: null, text: '' });
  if (!board) return <Buzzer session={session} s={s} />;

  const { no, text: sent, mark, reason } = board;
  const text = draft.no === no ? draft.text : sent ?? '';
  const typed = cleanAnswer(text);
  const unsent = typed !== '' && typed !== sent ? typed : null;

  // 採点中は自分の答えを出す。答えも書きかけも無い人のうち、押した人と答えられない人は早押しの画面のままにする
  if (board.phase === 'shown') {
    if (board.sent || mark || unsent || (reason == null && status.kind !== 'order')) {
      return <BoardAnswer s={s}><AnswerShown s={s} unsent={unsent} /></BoardAnswer>;
    }
    return <Buzzer session={session} s={s} />;
  }

  const name = tab.no === no ? tab.name : 'press';
  const tabs = <PlayerTabs tab={name} onChange={(next) => setTab({ no, name: next })} sent={board.sent} unsent={unsent != null} />;
  if (name === 'press') return <Buzzer session={session} s={s} tabs={tabs} />;
  return (
    <BoardAnswer s={s} tabs={tabs}>
      <AnswerForm session={session} s={s} draft={text} onDraft={(next) => setDraft({ no, text: next })} />
    </BoardAnswer>
  );
}

function Watch({ session, s }) {
  const w = s.watch;
  return (
    <Screen>
      <LinkBanner s={s} />
      <div className="flex-1 w-full max-w-md mx-auto flex flex-col gap-4 p-4">
        <header className="flex items-baseline gap-3">
          <p className="flex-1 min-w-0 text-lg font-bold truncate">{w?.title ?? ''}</p>
          {w?.question && <p className="text-lg font-black text-lamp">{w.question}</p>}
        </header>
        {s.error === 'hostMoved' && <p className="text-sm font-bold text-lamp">司会をほかのスマホに渡しました</p>}
        {w?.board && <WatchAnswers board={w.board} />}
        <section aria-label="押した順" className="rounded-2xl bg-panel border border-panel-edge p-3">
          {w?.testing ? (
            <p className="text-ink-dim font-bold">接続テスト中</p>
          ) : !w || w.order.length === 0 ? (
            <p className="text-ink-dim font-bold">まだ誰も押していません</p>
          ) : (
            <ol className="flex flex-col gap-1">
              {w.order.map((o) => (
                <li key={o.n} className={`flex items-baseline gap-2 ${o.current ? 'text-ok font-black text-xl' : 'text-ink'}`}>
                  <span className="w-10 text-sm tabular-nums">{ordinal(o.n)}</span>
                  <span className="flex-1 min-w-0 truncate">{o.name}</span>
                  {o.n > 1 && <span className="text-sm text-ink-dim tabular-nums">{formatGap(o.gapMs)}</span>}
                </li>
              ))}
            </ol>
          )}
        </section>
        <section aria-label="点数" className="flex flex-col gap-1.5">
          {(w?.rows ?? []).map((r, i) => (
            <div key={`${r.name}-${i}`} className="rounded-xl bg-panel border border-panel-edge px-3 py-2">
              <div className="flex items-baseline gap-2">
                <span className="w-6 text-sm text-ink-dim tabular-nums">{i + 1}</span>
                <span className="flex-1 min-w-0 font-semibold truncate">{r.name}</span>
                <span className="text-xl font-black text-lamp tabular-nums">{r.score}</span>
              </div>
              {r.slots && (
                <ul className="mt-1 pl-8 text-sm text-ink-dim">
                  {r.slots.map((sl, j) => (
                    <li key={j} className="flex justify-between gap-2"><span className="truncate">{sl.name}</span><span className="tabular-nums">{sl.score}</span></li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
        {/* 司会をやめたスマホが司会に戻れるよう、ここからも司会を選べる。司会がほかにいれば交代を頼む画面になる */}
        <div className="mt-auto flex flex-wrap justify-center gap-x-2">
          <button type="button" onClick={() => session.setRole('player')} className={TEXT_LINK}>押す側にする</button>
          <button type="button" onClick={() => session.setRole('host')} className={TEXT_LINK}>司会にする</button>
        </div>
      </div>
    </Screen>
  );
}

// 元に戻せる直前の操作を1行にする（例: 「あおい に ○」）
function lastText(last, labels) {
  if (!last) return '';
  if (last.result === 'through') return 'スルー';
  if (last.result === 'board') return 'ボード解答';
  if (last.result === 'convert') return last.name ? `${last.name} の換算` : '換算';
  const mark = last.result === 'correct' ? labels.correct : labels.wrong;
  return last.name ? `${last.name} に ${mark}` : mark;
}

const DROP_TEXT = {
  through: 'スルーしますか？ 届いている答えは消えて、元に戻せません。',
  undo: '前の問題に戻しますか？ 今の問題に届いている答えは消えます。',
};

const REMOTE_BUTTON = 'flex items-center justify-center gap-1.5 rounded-2xl font-bold transition-transform active:scale-95 disabled:opacity-40 disabled:active:scale-100';

// 司会のリモコン: 答える番の人を見て○✕・スルー・リセット・元に戻す。問題文と答えも見られる
function Remote({ session, s }) {
  const r = s.remote;
  // 返事を待っているあいだは押せない
  const open = s.link === 'open' && r != null && s.notice !== 'sent';
  const cmd = (op, targetId, options) => session.command(op, targetId, options);
  const others = r?.order.filter((o) => !o.current) ?? [];
  // 答える番の人の点と状態（通過席にいる・あと1つで失格 など）を、○✕を押す前に見られるようにする
  const cur = r?.current ? r.people.find((p) => p.id === r.current.targetId) ?? null : null;
  const last = r ? lastText(r.last, r.labels) : '';
  const board = r?.board ?? null;
  const shown = board?.phase === 'shown';
  const through = () => {
    if (!r.throughDrops) cmd('through');
    else if (window.confirm(DROP_TEXT.through)) cmd('through', null, { confirmed: true });
  };
  const undo = () => {
    if (!r.undoDrops) cmd('undo');
    else if (window.confirm(DROP_TEXT.undo)) cmd('undo', null, { confirmed: true });
  };
  // 採点中の○✕は印を付けるだけ。同じ印をもう一度押すと外れる
  const judge = (p, mark) => {
    if (!shown) cmd(mark, p.id);
    else if (p.board.mark === mark) cmd('boardClear', p.id);
    else cmd(mark === 'correct' ? 'boardCorrect' : 'boardWrong', p.id);
  };
  return (
    <Screen>
      <LinkBanner s={s} />
      <div className="flex-1 w-full max-w-md mx-auto flex flex-col gap-3 p-4">
        <header className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-full bg-lamp/15 text-lamp text-xs font-bold">司会</span>
          {r?.questionNo != null && <span className="text-lg font-black text-lamp">第{r.questionNo}問</span>}
          {r?.testing && <span className="ml-auto text-xs font-bold text-ink-dim">接続テスト中</span>}
        </header>

        {r?.ask && (
          <section aria-live="polite" className="rounded-2xl border-2 border-lamp bg-lamp/10 p-4 flex flex-col gap-3">
            <p className="font-bold">
              ほかのスマホが司会の交代を頼んでいます{r.ask.count > 1 ? `（ほかに${r.ask.count - 1}台）` : ''}
            </p>
            <p className="text-sm text-ink-dim">渡すと、このスマホは観戦に移ります。</p>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => session.answerAsk(r.ask.id, true)} disabled={s.link !== 'open'} className={`${REMOTE_BUTTON} h-12 bg-lamp text-stage`}>司会を渡す</button>
              <button type="button" onClick={() => session.answerAsk(r.ask.id, false)} disabled={s.link !== 'open'} className={`${REMOTE_BUTTON} h-12 bg-panel border border-panel-edge`}>断る</button>
            </div>
          </section>
        )}

        {shown ? (
          <section className="rounded-2xl border-2 border-lamp bg-lamp/10 p-4 flex flex-col gap-3">
            <p className="font-bold">ボード解答</p>
            <p aria-live="polite" className="text-lg tabular-nums">
              {`${r.labels.correct}：${board.correct}人・${r.labels.wrong}：${board.wrong}人${board.left > 0 ? `・印なし：${board.left}人` : ''}`}
            </p>
            <button type="button" onClick={() => cmd('boardCommit')} disabled={!open} className={`${REMOTE_BUTTON} h-16 bg-lamp text-stage text-xl`}>
              点数に入れて次へ
            </button>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => cmd('boardOpenAll')} disabled={!open || board.closed === 0} className={`${REMOTE_BUTTON} h-12 bg-panel border border-panel-edge text-base`}>残りの答えを開く</button>
              <button type="button" onClick={() => cmd('boardRestWrong')} disabled={!open || board.left === 0} className={`${REMOTE_BUTTON} h-12 bg-panel border border-panel-edge text-base`}>残りを全員 {r.labels.wrong}</button>
              <button type="button" onClick={() => cmd('boardReopen')} disabled={!open} className={`${REMOTE_BUTTON} col-span-2 h-12 bg-panel border border-panel-edge text-base`}>受け付けに戻す</button>
            </div>
          </section>
        ) : <>
        <section aria-live="polite" className={`rounded-2xl border-2 px-4 py-3 min-h-[5.5rem] flex items-center gap-3 ${r?.current ? 'border-ok bg-ok/10' : 'border-panel-edge bg-panel'}`}>
          {r?.current ? (
            <>
              <span className="px-2 py-1 rounded-lg bg-ok text-white text-xl font-black tabular-nums">{ordinal(r.current.n)}</span>
              <div className="flex-1 min-w-0">
                <p className="text-3xl font-black break-words">{r.current.name}</p>
                <StateLine badges={cur?.badges} sub={cur?.sub} className="mt-1" />
              </div>
              {cur && <span className="text-2xl font-black text-lamp tabular-nums whitespace-nowrap">{cur.score}</span>}
            </>
          ) : (
            <span className="text-lg font-bold text-ink-dim">{open ? 'まだ誰も押していません' : 'つながるのを待っています'}</span>
          )}
        </section>
        {others.length > 0 && (
          <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {others.map((o) => (
              <li key={o.n} className="tabular-nums"><span className="font-bold text-lamp">{ordinal(o.n)}</span> {o.name} <span className="text-ink-dim">{formatGap(o.gapMs)}</span></li>
            ))}
          </ol>
        )}

        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => cmd('correct')} disabled={!open || !r.canJudge} className={`${REMOTE_BUTTON} h-28 bg-ok text-white text-5xl`} aria-label={r ? `${r.labels.correct}を付ける` : '○を付ける'}>
            {r?.labels.correct ?? '○'}
          </button>
          <button type="button" onClick={() => cmd('wrong')} disabled={!open || !r.canJudge} className={`${REMOTE_BUTTON} h-28 bg-ng text-white text-5xl`} aria-label={r ? `${r.labels.wrong}を付ける` : '✕を付ける'}>
            {r?.labels.wrong ?? '✕'}
          </button>
          <button type="button" onClick={through} disabled={!open || !r.canThrough} className={`${REMOTE_BUTTON} h-14 bg-panel border border-panel-edge text-lg`}>スルー</button>
          <button type="button" onClick={() => cmd('reset')} disabled={!open} className={`${REMOTE_BUTTON} h-14 bg-panel border border-panel-edge text-lg`}>リセット</button>
          {/* 今入った操作。押した○✕が誰に入ったかを確かめて、違えばすぐ下の「元に戻す」で戻せる */}
          <p aria-live="polite" className="col-span-2 min-h-5 text-sm text-ink-dim">
            {last && <>直前の操作 <span className="font-bold text-ink">{last}</span></>}
          </p>
          <button type="button" onClick={undo} disabled={!open || !r.canUndo} className={`${REMOTE_BUTTON} h-12 bg-panel border border-panel-edge text-base text-ink-dim`}>元に戻す</button>
          <button type="button" onClick={() => cmd('redo')} disabled={!open || !r.canRedo} className={`${REMOTE_BUTTON} h-12 bg-panel border border-panel-edge text-base text-ink-dim`}>やり直し</button>
          {board && (
            <button type="button" onClick={() => cmd('boardOpenAll')} disabled={!open || board.closed === 0} className={`${REMOTE_BUTTON} col-span-2 h-12 bg-lamp/15 text-lamp text-base tabular-nums`}>全員の答えを開く（送った人 {board.sent} / {board.total}人）</button>
          )}
        </div>
        </>}
        {s.notice === 'stale' && <p className="text-sm font-bold text-ng">ボードの様子が変わっていたので取り消しました。画面を見てもう一度押してください</p>}
        {s.notice === 'unconfirmed' && <p className="text-sm font-bold text-ng">届いたか確かめられません。ボードを見てください</p>}

        {r?.question && (
          <section className="rounded-2xl bg-panel border border-panel-edge p-4 flex flex-col gap-2 select-text">
            <p className="text-xs font-bold text-ink-dim">問題 {r.question.no}</p>
            <p className="text-lg leading-relaxed whitespace-pre-wrap">{r.question.question}</p>
            <p className="text-xl font-black text-ok whitespace-pre-wrap">{r.question.answer}</p>
            {r.question.note && <p className="text-sm text-ink-dim whitespace-pre-wrap">{r.question.note}</p>}
          </section>
        )}

        {r && r.people.length > 0 && (
          <section className="flex flex-col gap-1">
            <h2 className="text-xs font-bold text-ink-dim">全員</h2>
            <ul className="flex flex-col divide-y divide-panel-edge rounded-2xl bg-panel border border-panel-edge overflow-hidden">
              {r.people.map((p) => (
                <li key={p.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 ${r.current?.targetId === p.id ? 'bg-ok/10' : ''}`}>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold break-words">{p.name}</p>
                    <StateLine badges={p.badges} sub={p.sub} className="mt-1" />
                  </div>
                  <span className="text-sm font-bold text-lamp tabular-nums whitespace-nowrap">{p.score}</span>
                  {r.hasConvert && (
                    <button type="button" onClick={() => cmd('convert', p.id)} disabled={!open || !p.canConvert} aria-label={`${p.name}のためた○を点に換える`} className={`${REMOTE_BUTTON} h-11 px-2 bg-lamp/15 text-lamp text-sm whitespace-nowrap`}>換算</button>
                  )}
                  {/* まだ開いていない答えがある人は、○✕の代わりに「開く」を出す（答えを読んでそのまま○を押すと、早押しの○になるため） */}
                  {p.board?.canOpen ? (
                    <button type="button" onClick={() => cmd('boardOpen', p.id)} disabled={!open} aria-label={`${p.name}の答えを開く`} className={`${REMOTE_BUTTON} h-11 w-[6.5rem] bg-lamp text-stage text-base`}>開く</button>
                  ) : (
                    <>
                      <button type="button" onClick={() => judge(p, 'correct')} disabled={!open || !(shown ? p.board.canMark : p.canJudge)} aria-pressed={shown ? p.board.mark === 'correct' : undefined} aria-label={`${p.name}に${r.labels.correct}`} className={`${REMOTE_BUTTON} h-11 w-12 text-xl ${shown && p.board.mark === 'correct' ? 'bg-ok text-white' : 'bg-ok/15 text-ok'}`}>{r.labels.correct}</button>
                      <button type="button" onClick={() => judge(p, 'wrong')} disabled={!open || !(shown ? p.board.canMark : p.canJudge)} aria-pressed={shown ? p.board.mark === 'wrong' : undefined} aria-label={`${p.name}に${r.labels.wrong}`} className={`${REMOTE_BUTTON} h-11 w-12 text-xl ${shown && p.board.mark === 'wrong' ? 'bg-ng text-white' : 'bg-ng/15 text-ng'}`}>{r.labels.wrong}</button>
                    </>
                  )}
                  {/* 開く前の中身は司会にだけ見える。答えが届いたときに下の行がずれて押し間違えないよう、いつも1行分を空けておく */}
                  {p.board && (
                    <p className={`basis-full min-h-7 wrap-anywhere [line-break:strict] ${p.board.sent ? 'text-lg font-black' : 'text-sm text-ink-dim'}`}>{p.board.text ?? (shown ? '答えなし' : '')}</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        <button type="button" onClick={() => session.setRole('viewer')} className={`${TEXT_LINK} mt-auto self-center`}>司会をやめて観戦にする</button>
      </div>
    </Screen>
  );
}

function PhoneMain({ session }) {
  const s = useSyncExternalStore(session.subscribe, session.getState);
  const [, setTick] = useState(0);
  useWakeLock((s.role === 'player' || s.role === 'host') && s.link !== 'stopped');
  useForeground(session);

  // つなぎ直しの残り秒数を出すため、待っているあいだは1秒ごとに描き直す
  useEffect(() => {
    if (s.link !== 'waiting') return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [s.link]);

  if (s.link === 'stopped') {
    return (
      <Center title={STOP_TEXT[s.stopReason] ?? 'つながっていません'}>
        <button
          type="button"
          onClick={() => (s.stopReason === 'version' ? location.reload() : session.retry())}
          className="px-6 py-3 rounded-xl bg-lamp text-stage font-bold"
        >
          {s.stopReason === 'version' ? '再読み込み' : 'もう一度つなぐ'}
        </button>
      </Center>
    );
  }
  if (s.role === 'host') return <Remote session={session} s={s} />;
  if (!s.role) return <RoleChooser session={session} s={s} />;
  if (s.role === 'viewer') return <Watch session={session} s={s} />;
  if (!s.binding || !s.view?.me) return <Join session={session} s={s} />;
  return <Player session={session} s={s} />;
}

export default function PhoneApp({ roomId }) {
  const [loaded, setLoaded] = useState(transportFactory != null || loadError);
  const valid = isValidRoomId(roomId);

  useEffect(() => {
    if (loaded) return undefined;
    let alive = true;
    ready.then(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [loaded]);

  const session = loaded && valid && !loadError ? getPhone(roomId) : null;

  // start は2回呼んでも1回しか始めない
  useEffect(() => {
    session?.start();
  }, [session]);

  if (!valid) return <Center title="参加用のリンクが正しくありません。QR コードを読み直してください" />;
  if (loadError) {
    return (
      <Center title="ページを再読み込みしてください">
        <button type="button" onClick={() => location.reload()} className="px-6 py-3 rounded-xl bg-lamp text-stage font-bold">再読み込み</button>
      </Center>
    );
  }
  if (!session) return <Center title="準備しています…" />;
  return <PhoneMain session={session} />;
}
