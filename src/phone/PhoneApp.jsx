import { useEffect, useState, useSyncExternalStore } from 'react';
import { isValidRoomId, loadPhoneEntry, savePhoneEntry } from '../buzzer/storage.js';
import { createPhoneSession } from '../buzzer/sessionPhone.js';
import { formatGap } from '../buzzer/actions.js';
import { NAME_MAX } from '../buzzer/protocol.js';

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
  full: '満員です。押す人は15台、見るだけの人は10台までです',
  byHost: 'ボードから外されました',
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

// 画面が前に戻ったら（visibilitychange と pageshow のどちらでも1回だけ）すぐ確かめる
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
    return () => {
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('pageshow', onBack);
    };
  }, [session]);
}

function Screen({ children }) {
  return <div className="min-h-[100dvh] flex flex-col bg-stage text-ink select-none">{children}</div>;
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

const BIG_BUTTON = 'w-full py-4 rounded-2xl text-lg font-bold transition-colors active:scale-[0.98]';

function LinkBanner({ s }) {
  if (s.link === 'open') {
    return s.noReply ? <p className="px-4 py-2 bg-ng/15 text-ng text-sm font-bold text-center">ボードから返事がありません</p> : null;
  }
  const seconds = s.retryAt ? Math.max(0, Math.ceil((s.retryAt - clock.now()) / 1000)) : null;
  const why = s.signaling === 'disconnected'
    ? 'つなぐ手続きのサービスに届いていません。インターネットを確かめてください'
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

function RoleChooser({ session }) {
  return (
    <Center title="早押しに参加します">
      <div className="w-full max-w-sm flex flex-col gap-3">
        <button type="button" onClick={() => session.setRole('player')} className={`${BIG_BUTTON} bg-lamp text-stage`}>
          押す
        </button>
        <button type="button" onClick={() => session.setRole('viewer')} className={`${BIG_BUTTON} bg-panel border border-panel-edge`}>
          見るだけ
        </button>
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
              <button type="button" onClick={() => session.select({ kind: 'player', playerId: p.id })} className="w-full py-3 px-2 rounded-xl bg-panel border border-panel-edge font-semibold break-words">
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
              <button type="button" onClick={() => setTeamId(t.id)} className="w-full py-3 rounded-xl bg-panel border border-panel-edge font-bold text-lg">
                {t.name}
              </button>
            </li>
          ))}
        </ul>
      )
    ) : (
      <>
        <button type="button" onClick={() => setTeamId(null)} className="text-sm text-ink-dim underline self-start">チームを選び直す</button>
        <p className="font-bold text-lg">{team.name}</p>
        <ul className="grid grid-cols-2 gap-2">
          {team.members.map((m) => (
            <li key={`${m.slotId}:${m.name}`}>
              <button type="button" onClick={() => session.select({ kind: 'member', slotId: m.slotId, name: m.name })} className="w-full py-3 px-2 rounded-xl bg-panel border border-panel-edge font-semibold break-words">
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
        <button type="button" onClick={() => session.setRole('viewer')} className="mt-auto text-sm text-ink-dim underline">見るだけにする</button>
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
  if (st.kind === 'order') {
    return st.n === 1
      ? { text: '1番！', tone: 'ok', canPress: false, first: true }
      : { text: `${st.n}番（${formatGap(st.gapMs)}）`, tone: 'lamp', canPress: false };
  }
  if (s.notice === 'sent') return { text: '押しました', tone: 'lamp', canPress: false };
  if (st.kind === 'blocked') return { text: st.reason, tone: 'dim', canPress: false };
  if (st.kind === 'ready') return { text: '押せます', tone: 'ink', canPress: true };
  return { text: '', tone: 'dim', canPress: false };
}

const TONE = { ng: 'text-ng', ok: 'text-ok', lamp: 'text-lamp', ink: 'text-ink', dim: 'text-ink-dim' };

function Buzzer({ session, s }) {
  const [flash, setFlash] = useState(false);
  const open = s.link === 'open';
  // つながっていないあいだは押しても届かないので、押せる表示にしない
  const status = open ? statusOf(s) : { text: 'つながるのを待っています', tone: 'dim', canPress: false };
  const pressable = open && status.canPress;

  useEffect(() => {
    if (!flash) return undefined;
    const id = setTimeout(() => setFlash(false), 250);
    return () => clearTimeout(id);
  }, [flash]);

  const press = () => {
    if (!pressable) return;
    if (session.press()) {
      // iPhone は震えないので、画面の色でも知らせる
      navigator.vibrate?.(30);
      setFlash(true);
    }
  };

  const me = s.view?.me;
  return (
    <Screen>
      <LinkBanner s={s} />
      <header className="flex items-center gap-3 px-4 pt-3">
        <p className="flex-1 min-w-0 text-lg font-bold truncate">{me?.name ?? ''}</p>
        <p className="text-2xl font-black text-lamp tabular-nums">{me?.score ?? ''}</p>
      </header>
      <p className={`px-4 pt-2 pb-3 text-center text-2xl font-black min-h-[3.5rem] ${TONE[status.tone]}`} aria-live="assertive">
        {status.text}
      </p>
      <div className="flex-1 px-4 pb-3 flex">
        <button
          type="button"
          // 主ポインターの主ボタンで、触れた瞬間に送る（click より早い）。続いて来る click では送らない
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            press();
          }}
          // キーボードで押したとき（detail が 0）だけ click で送る
          onClick={(e) => { if (e.detail === 0) press(); }}
          onContextMenu={(e) => e.preventDefault()}
          aria-disabled={!pressable}
          className={`flex-1 rounded-[2rem] text-5xl font-black shadow-lg touch-none transition-colors ${
            flash ? 'bg-ink text-stage' : status.first ? 'bg-ok text-white' : pressable ? 'bg-lamp text-stage active:bg-lamp/80' : 'bg-panel-edge text-ink-dim'
          }`}
        >
          押す
        </button>
      </div>
      <div className="flex justify-between px-4 pb-4 text-sm text-ink-dim">
        <button type="button" onClick={() => session.unselect()} className="underline">選び直す</button>
        <span className="tabular-nums">{s.rtt != null ? `電波の遅さ ${s.rtt}ms` : ''}</span>
      </div>
    </Screen>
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
        <section aria-label="押した順" className="rounded-2xl bg-panel border border-panel-edge p-3">
          {w?.testing ? (
            <p className="text-ink-dim font-bold">接続テスト中</p>
          ) : !w || w.order.length === 0 ? (
            <p className="text-ink-dim font-bold">まだ誰も押していません</p>
          ) : (
            <ol className="flex flex-col gap-1">
              {w.order.map((o) => (
                <li key={o.n} className={`flex items-baseline gap-2 ${o.current ? 'text-ok font-black text-xl' : 'text-ink'}`}>
                  <span className="w-10 text-sm">{o.n}番</span>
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
        <button type="button" onClick={() => session.setRole('player')} className="mt-auto text-sm text-ink-dim underline">押す側にする</button>
      </div>
    </Screen>
  );
}

function PhoneMain({ session }) {
  const s = useSyncExternalStore(session.subscribe, session.getState);
  const [, setTick] = useState(0);
  useWakeLock(s.role === 'player' && s.link !== 'stopped');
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
  if (!s.role) return <RoleChooser session={session} />;
  if (s.role === 'viewer') return <Watch session={session} s={s} />;
  if (!s.binding || !s.view?.me) return <Join session={session} s={s} />;
  return <Buzzer session={session} s={s} />;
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
