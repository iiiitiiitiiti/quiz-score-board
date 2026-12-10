import { useEffect, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Copy, RefreshCw, UserX, Smartphone, Eye, SkipForward, RotateCcw, Volume2, Gamepad2 } from 'lucide-react';
import { joinUrl, hostUrl } from '../../buzzer/boardRuntime.js';
import { getRule } from '../../rules/index.js';
import { throughAction, canThrough } from '../../buzzer/actions.js';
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

  const state = !client.connected ? '切れた' : client.alive ? 'つながっている' : '返事がない';
  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-1.5 transition-colors ${flashing ? 'bg-lamp/25 border-lamp' : 'border-panel-edge'}`}>
      {client.role === 'viewer' ? <Eye size={14} className="text-ink-dim" /> : client.role === 'host' ? <Gamepad2 size={14} className="text-lamp" /> : <Smartphone size={14} className="text-ink-dim" />}
      <span className={`flex-1 min-w-24 font-semibold ${client.name ? 'text-ink' : 'text-ink-dim'}`}>{client.name || '名前を選んでいません'}</span>
      <span className={`text-xs font-bold ${client.connected && client.alive ? 'text-ok' : 'text-ng'}`}>{state}</span>
      <span className="w-16 text-right text-xs text-ink-dim tabular-nums">{client.rtt != null ? `${client.rtt}ms` : '−'}</span>
      <button type="button" onClick={showDetail} disabled={!client.connected} className="text-xs text-ink-dim hover:text-ink underline disabled:no-underline disabled:opacity-40">
        詳細
      </button>
      <button
        type="button"
        onClick={() => onKick(client)}
        className="p-1 rounded-lg text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
        aria-label={`${client.name || 'このスマホ'} を外す`}
      >
        <UserX size={14} />
      </button>
      {detail && <p className="w-full text-xs text-ink-dim pl-6">{detail}</p>}
    </li>
  );
}

// スマホ早押しのパネル: 見出しの行に操作（音・スルー・リセット）、開くと参加用の QR・つながったスマホの一覧・設定
export default function BuzzerPanel({ runtime, roomId, hostKey, onRegenerateHostKey, app, buzz, dispatch, onRegenerate }) {
  const [showHost, setShowHost] = useState(false);
  const [hostCopied, setHostCopied] = useState(false);
  const [open, setOpen] = useState(true);
  const soundOk = useSyncExternalStore(subscribeAudio, audioReady);
  // 問題の数を使うルールのスルーは QuestionBar にある。ここには使わないルールのときだけ出す
  const showThrough = !getRule(app.rule.id).usesQuestions;
  const [copied, setCopied] = useState(false);
  const url = joinUrl(roomId);
  const info = runtime.session?.getInfo();
  const clients = info?.clients ?? [];
  const players = clients.filter((c) => c.role === 'player');
  const viewers = clients.filter((c) => c.role === 'viewer');
  const hostOn = clients.some((c) => c.role === 'host' && c.connected);
  const hostLink = hostUrl(roomId, hostKey);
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

  const copyHost = async () => {
    try {
      await navigator.clipboard.writeText(hostLink);
      setHostCopied(true);
      setTimeout(() => setHostCopied(false), 1500);
    } catch {
      setHostCopied(false);
    }
  };

  const kick = (client) => {
    if (window.confirm(`「${client.name || '名前を選んでいないスマホ'}」を外しますか？`)) runtime.session?.kick(client.clientId);
  };

  return (
    <section data-share-hide aria-label="スマホ早押し" className="mb-4 bg-panel rounded-2xl border border-panel-edge">
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1 rounded-xl text-left hover:bg-panel-edge/40 transition-colors"
        >
          <ChevronDown size={16} className={`shrink-0 text-ink-dim transition-transform duration-300 ${open ? '' : '-rotate-90'}`} />
          <Smartphone size={16} className="shrink-0 text-lamp" />
          <span className="font-bold text-ink whitespace-nowrap">スマホ早押し</span>
          <span className="text-sm text-ink-dim whitespace-nowrap">押す人 {players.filter((c) => c.connected).length}台・見るだけ {viewers.filter((c) => c.connected).length}台{hostOn ? '・司会あり' : ''}</span>
          {buzz.testing && <span className="px-2 py-0.5 rounded-full border border-lamp/40 bg-lamp/15 text-xs font-bold text-lamp whitespace-nowrap">接続テスト中</span>}
          {statusText && <span className="text-xs font-bold text-ng truncate">{statusText}</span>}
        </button>
        <div className="flex items-center gap-2">
          {!soundOk && (
            <button type="button" onClick={unlockAudio} className={`${SMALL_BUTTON} bg-lamp/15 text-lamp border border-lamp/40`}>
              <Volume2 size={15} />
              音を有効にする
            </button>
          )}
          {showThrough && (
            <button type="button" onClick={() => dispatch(throughAction(app))} disabled={!canThrough(app)} className={SMALL_BUTTON} aria-label="スルー（S キー）">
              <SkipForward size={15} />
              スルー
            </button>
          )}
          <button type="button" onClick={() => dispatch({ type: 'buzz/reset' })} className={SMALL_BUTTON} aria-label="押した順をリセット（R キー）">
            <RotateCcw size={15} />
            リセット
          </button>
        </div>
      </div>

      {/* 開け閉めは高さをなめらかに変える（中身は描いたまま、閉じている間は操作できないようにする） */}
      <div className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="overflow-hidden min-h-0" inert={!open}>
        <div className="px-4 pb-4 flex flex-wrap gap-6">
          <div className="flex flex-col items-center gap-2">
            <QrCode url={url} />
            <div className="flex items-center gap-1">
              <button type="button" onClick={copy} className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-panel-edge/60 hover:bg-panel-edge text-ink">
                <Copy size={12} />
                {copied ? 'コピーしました' : '参加用のリンクをコピー'}
              </button>
            </div>
            {/* 司会用の QR は参加者に見えないよう、押したときだけ出す */}
            <button type="button" onClick={() => setShowHost((v) => !v)} aria-expanded={showHost} className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-lamp hover:bg-lamp/15">
              <Gamepad2 size={12} />
              {showHost ? '司会用の QR を隠す' : '司会用の QR を出す'}
            </button>
            {showHost && (
              <div className="flex flex-col items-center gap-1 rounded-xl border border-lamp/40 bg-lamp/5 p-2">
                <QrCode url={hostLink} alt="司会用の QR コード" />
                <button type="button" onClick={copyHost} className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-panel-edge/60 hover:bg-panel-edge text-ink">
                  <Copy size={12} />
                  {hostCopied ? 'コピーしました' : '司会用のリンクをコピー'}
                </button>
                <button type="button" onClick={onRegenerateHostKey} className="flex items-center gap-1 text-xs text-ink-dim hover:text-ng">
                  <RefreshCw size={12} />
                  司会用の QR を作り直す
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 min-w-64 flex flex-col gap-3">
            {statusText && <p className="text-sm font-semibold text-ng">{statusText}</p>}

            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <legend className="sr-only">誤答のあと</legend>
              <span className="font-semibold text-ink">誤答のあと</span>
              {[
                ['endless', '次に押した人へ'],
                ['single', '1問1人まで'],
              ].map(([value, label]) => (
                <label key={value} className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="radio"
                    name="buzz-mode"
                    value={value}
                    checked={buzz.mode === value}
                    onChange={() => dispatch({ type: 'buzz/setMode', payload: { mode: value } })}
                  />
                  {label}
                </label>
              ))}
            </fieldset>

            <label className="flex items-center gap-2 text-sm cursor-pointer w-fit">
              <input type="checkbox" checked={buzz.testing} onChange={(e) => dispatch({ type: 'buzz/setTesting', payload: { testing: e.target.checked } })} />
              <span className="font-semibold text-ink">接続テスト</span>
              <span className="text-ink-dim">押しても順番に入らず、押したスマホが一覧で光ります</span>
            </label>

            {clients.length === 0 ? (
              <p className="text-sm text-ink-dim">QR コードをスマホで読むと、ここに並びます。</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {clients.map((c) => (
                  <ClientRow key={c.clientId} client={c} testing={buzz.testing} session={runtime.session} onKick={kick} />
                ))}
              </ul>
            )}

            <div>
              <button
                type="button"
                onClick={onRegenerate}
                className="flex items-center gap-1 text-xs text-ink-dim hover:text-ng"
              >
                <RefreshCw size={12} />
                部屋を作り直す（QR が変わり、全部のスマホが外れます）
              </button>
            </div>
            <p className="text-xs text-ink-dim">キー: O ○ ／ X ✕ ／ S スルー ／ R 押した順をリセット</p>
          </div>
        </div>
        </div>
      </div>
    </section>
  );
}
