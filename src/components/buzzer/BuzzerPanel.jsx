import { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, ChevronDown, Copy, RefreshCw, UserX, Smartphone, Eye, SkipForward, RotateCcw, Volume2, Gamepad2, PencilLine } from 'lucide-react';
import Tooltip from '../Tooltip.jsx';
import { joinUrl } from '../../buzzer/boardRuntime.js';
import { getRule } from '../../rules/index.js';
import { canThrough } from '../../buzzer/actions.js';
import { boardCounts, supportsBoard } from '../../buzzer/boardAnswer.js';
import { audioReady, subscribeAudio, unlockAudio } from '../../buzzer/sound.js';

const SMALL_BUTTON = 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-panel-edge/60 hover:bg-panel-edge text-ink text-sm font-semibold transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50';

const STATUS_TEXT = {
  starting: '準備しています…',
  waitingId: '前の接続の片付けを待っています（最大90秒）',
  idTaken: '前の接続が残っています。少し待ってからページを再読み込みしてください',
  signalingLost: 'つなぐ手続きのサービスに届いていません。つながっているスマホはそのまま使えますが、新しいスマホは入れません。インターネットを確かめてください',
  otherTab: '別のタブでスマホ早押しが動いています。そちらを閉じてから入れ直してください',
  loadFailed: 'ページを再読み込みしてください',
  noRelay: '中継につながっていません。直接つなぐ方式で動いているため、会場の Wi-Fi によってはスマホがつながりません。インターネットを確かめてから入れ直してください',
};

const STAT_TEXT = { host: '中継なし（同じ回線で直結）', srflx: '中継なし（回線をまたいで直結）', relay: '中継', prflx: '中継なし（直結）' };

function QrCode({ url, alt = '参加用の QR コード' }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    import('qrcode')
      .then((m) => m.toDataURL(url, { margin: 1, width: 200 }))
      .then((data) => { if (alive) setSrc(data); })
      .catch(() => { if (alive) setSrc(''); });
    return () => { alive = false; };
  }, [url]);
  if (src === '') return <p className="w-40 h-40 flex items-center justify-center text-xs text-ink-dim text-center">QR コードを出せません。下のリンクを送ってください</p>;
  return src ? <img src={src} alt={alt} width={160} height={160} className="w-40 h-40 rounded-lg border border-panel-edge" /> : <div className="w-40 h-40" />;
}

function ClientRow({ client, testing, session, onKick }) {
  const [detail, setDetail] = useState(null);
  // 押されたら1.5秒だけ光らせる。消し終えた押しの時刻を覚えておく
  const [doneFlash, setDoneFlash] = useState(client.flashAt);
  const flashing = testing && client.flashAt !== doneFlash;

  useEffect(() => {
    if (!flashing) return undefined;
    const id = setTimeout(() => setDoneFlash(client.flashAt), 1500);
    return () => clearTimeout(id);
  }, [flashing, client.flashAt]);

  const showDetail = async () => {
    setDetail('確かめています…');
    try {
      const s = await session.getStats(client.clientId);
      if (!s?.local) setDetail('つながり方を確認できません');
      else setDetail(`${STAT_TEXT[s.local] ?? s.local}${s.rtt != null ? `・往復 ${s.rtt}ms` : ''}`);
    } catch {
      setDetail('つながり方を確認できません');
    }
  };

  const ok = client.connected && client.alive;
  const state = !client.connected ? '切れた' : client.alive ? 'つながっている' : '返事がない';
  const RoleIcon = client.role === 'viewer' ? Eye : client.role === 'host' ? Gamepad2 : Smartphone;
  return (
    <li className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border pl-3 pr-1 py-1 transition-colors ${flashing ? 'bg-lamp/25 border-lamp' : 'border-panel-edge'}`}>
      <RoleIcon size={16} className={`shrink-0 ${client.role === 'host' ? 'text-lamp' : 'text-ink-dim'}`} />
      <span className={`flex-1 min-w-24 font-semibold truncate ${client.name ? 'text-ink' : 'text-ink-dim'}`}>{client.name || '名前を選んでいません'}</span>
      {/* つながり方は色の点と文字の両方で出す */}
      <span className={`flex items-center gap-1 text-xs font-bold whitespace-nowrap ${ok ? 'text-ok' : 'text-ng'}`}>
        <span aria-hidden="true" className={`w-2 h-2 rounded-full ${ok ? 'bg-ok' : 'bg-ng'}`} />
        {state}
      </span>
      <span className="w-12 text-right text-xs text-ink-dim tabular-nums">{client.rtt != null ? `${client.rtt}ms` : '−'}</span>
      <button type="button" onClick={showDetail} disabled={!client.connected} className="px-2 py-2 rounded-lg text-xs font-semibold text-ink-dim hover:text-ink hover:bg-panel-edge/60 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
        詳細
      </button>
      <Tooltip label="このスマホを外す" align="end">
        <button
          type="button"
          onClick={() => onKick(client)}
          className="p-2 rounded-lg text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
          aria-label={`${client.name || 'このスマホ'} を外す`}
        >
          <UserX size={16} />
        </button>
      </Tooltip>
      {detail && <p className="w-full pb-1 text-xs text-ink-dim">{detail}</p>}
    </li>
  );
}

function Key({ children }) {
  return <kbd className="inline-flex items-center justify-center min-w-6 h-6 px-1 rounded-md border border-panel-edge bg-stage font-sans text-xs font-bold text-ink">{children}</kbd>;
}

const MODES = [
  ['endless', '次に押した人へ'],
  ['single', '1問1人まで'],
];

// スマホ早押しのパネル: 見出しの行に操作（音・スルー・リセット）、開くと参加用の QR・つながったスマホの一覧・設定
// 開け閉めは App が覚える（ボードの設定と一緒に保存し、読み込み直しても同じにする）
export default function BuzzerPanel({ runtime, roomId, app, buzz, dispatch, open, onToggleOpen, onThrough, onRegenerate }) {
  const soundOk = useSyncExternalStore(subscribeAudio, audioReady);
  // 問題の数を使うルールのスルーは QuestionBar にある。ここには使わないルールのときだけ出す
  const showThrough = !getRule(app.rule.id).usesQuestions;
  const [copied, setCopied] = useState(false);
  // ボード解答の採点中は、問題を進める・戻す操作を止める
  const scoring = buzz.board.phase === 'shown';
  const answers = boardCounts(app, buzz);
  const url = joinUrl(roomId);
  const info = runtime.session?.getInfo();
  const clients = info?.clients ?? [];
  const players = clients.filter((c) => c.role === 'player');
  const viewers = clients.filter((c) => c.role === 'viewer');
  const hostOn = clients.some((c) => c.role === 'host' && c.connected);
  const sessionKey = info?.status && info.status !== 'ready' ? info.status : null;
  const statusKey = runtime.error
    ?? (runtime.status === 'starting' ? 'starting' : sessionKey)
    ?? (runtime.status === 'running' && !runtime.relay ? 'noRelay' : null);
  const statusText = STATUS_TEXT[statusKey];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const kick = (client) => {
    if (window.confirm(`「${client.name || '名前を選んでいないスマホ'}」を外しますか？`)) runtime.session?.kick(client.clientId);
  };

  return (
    <section data-share-hide aria-label="スマホ早押し" className="mb-4 bg-panel rounded-2xl border border-panel-edge">
      <div className="flex flex-wrap items-center gap-2 p-2">
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          className="flex-1 basis-72 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1 rounded-xl text-left hover:bg-panel-edge/40 transition-colors"
        >
          {/* 狭い画面では、右のボタンを次の行へ送り、見出しの中も折り返す（文字がボタンの下に潜らないように） */}
          <ChevronDown size={16} className={`shrink-0 text-ink-dim transition-transform duration-300 ${open ? '' : '-rotate-90'}`} />
          <Smartphone size={16} className="shrink-0 text-lamp" />
          <span className="font-bold text-ink whitespace-nowrap">スマホ早押し</span>
          <span className="text-sm text-ink-dim whitespace-nowrap">押す人 {players.filter((c) => c.connected).length}台・観戦 {viewers.filter((c) => c.connected).length}台{hostOn ? '・司会あり' : ''}</span>
          {buzz.testing && <span className="px-2 py-1 rounded-full border border-lamp/40 bg-lamp/15 text-xs font-bold leading-none text-lamp whitespace-nowrap">接続テスト中</span>}
          {/* 開いているときは中に全文を出すので、見出しには閉じているときだけ出す */}
          {statusText && !open && <span className="min-w-0 max-w-full text-xs font-bold text-ng truncate">{statusText}</span>}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {!soundOk && (
            <button type="button" onClick={unlockAudio} className={`${SMALL_BUTTON} bg-lamp/15 text-lamp border border-lamp/40`}>
              <Volume2 size={15} />
              音を有効にする
            </button>
          )}
          {supportsBoard(app.rule) && (
            <button type="button" onClick={() => dispatch({ type: 'buzz/boardOpenAll' })} disabled={answers.closed === 0} className={`${SMALL_BUTTON} tabular-nums`} title="スマホで送られた答えを一斉に表示して締め切ります">
              <PencilLine size={15} />
              全員の答えを開く（{answers.sent} / {answers.total}人）
            </button>
          )}
          {showThrough && (
            <button type="button" onClick={onThrough} disabled={!canThrough(app) || scoring} className={SMALL_BUTTON} aria-label="スルー（S キー）">
              <SkipForward size={15} />
              スルー
            </button>
          )}
          <button type="button" onClick={() => dispatch({ type: 'buzz/reset' })} disabled={scoring} className={SMALL_BUTTON} aria-label="押した順をリセット（R キー）">
            <RotateCcw size={15} />
            リセット
          </button>
        </div>
      </div>

      {/* 開け閉めは高さをなめらかに変える（中身は描いたまま、閉じている間は操作できないようにする） */}
      <div className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="overflow-hidden min-h-0" inert={!open}>
          <div className="px-4 pt-2 pb-4 flex flex-wrap gap-6">
            {/* 左: 参加の入口 */}
            <div className="flex flex-col items-center gap-2">
              <QrCode url={url} />
              <button type="button" onClick={copy} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-panel-edge/60 hover:bg-panel-edge text-ink transition-colors">
                {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
                {copied ? 'コピーしました' : '参加用のリンクをコピー'}
              </button>
            </div>

            {/* 右: 設定 → つながっているスマホ → めったに使わない操作 */}
            <div className="flex-1 min-w-64 flex flex-col gap-4">
              {statusText && <p role="status" className="rounded-xl bg-ng/10 border border-ng/40 px-3 py-2 text-sm font-semibold text-ng">{statusText}</p>}

              <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
                <fieldset className="flex flex-wrap items-center gap-3">
                  <legend className="sr-only">誤答のあと</legend>
                  <span aria-hidden="true" className="font-semibold text-ink">誤答のあと</span>
                  <div className="inline-flex p-1 rounded-xl bg-panel-edge/60">
                    {MODES.map(([value, label]) => (
                      <label key={value} className="cursor-pointer">
                        <input
                          type="radio"
                          name="buzz-mode"
                          value={value}
                          checked={buzz.mode === value}
                          onChange={() => dispatch({ type: 'buzz/setMode', payload: { mode: value } })}
                          className="peer sr-only"
                        />
                        <span className="block px-3 py-1 rounded-lg font-semibold text-ink-dim transition-colors peer-checked:bg-panel peer-checked:text-ink peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-lamp">
                          {label}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      role="switch"
                      checked={buzz.testing}
                      disabled={scoring}
                      onChange={(e) => dispatch({ type: 'buzz/setTesting', payload: { testing: e.target.checked } })}
                      aria-describedby="buzz-test-help"
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className="relative w-10 h-6 rounded-full bg-ink-dim/60 transition-colors peer-checked:bg-lamp peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-lamp after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:after:translate-x-4"
                    />
                    <span className="font-semibold text-ink">接続テスト</span>
                  </label>
                  <span id="buzz-test-help" className="text-ink-dim">押しても順番に入らず、押したスマホが一覧で光ります</span>
                </div>
              </div>

              {clients.length === 0 ? (
                <p className="rounded-xl border border-dashed border-panel-edge px-3 py-4 text-sm text-ink-dim text-center">QR コードをスマホで読むと、ここに並びます。</p>
              ) : (
                <ul className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-2">
                  {clients.map((c) => (
                    <ClientRow key={c.clientId} client={c} testing={buzz.testing} session={runtime.session} onKick={kick} />
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-dim">
                  <span className="flex items-center gap-1"><Key>O</Key>答える番の人に○</span>
                  <span className="flex items-center gap-1"><Key>X</Key>✕</span>
                  <span className="flex items-center gap-1"><Key>S</Key>スルー</span>
                  <span className="flex items-center gap-1"><Key>R</Key>押した順をリセット</span>
                </p>
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="flex items-center gap-1.5 px-2 py-2 rounded-lg text-xs font-semibold text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
                >
                  <RefreshCw size={14} />
                  部屋を作り直す
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
