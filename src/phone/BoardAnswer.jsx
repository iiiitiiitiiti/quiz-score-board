import { useState } from 'react';
import { ANSWER_MAX, cleanAnswer } from '../buzzer/boardAnswer.js';

// ボード解答の入力欄。締め切りまでは何度でも送り直せる
export function AnswerForm({ session, s }) {
  const sent = s.view.status.text;
  // 同じ名前を選んだ別のスマホが、先に答えを送っている
  const other = sent == null && s.view.status.sent;
  const [draft, setDraft] = useState(sent ?? '');
  const open = s.link === 'open';
  const text = cleanAnswer(draft);
  const same = sent != null && text === sent;
  const canSend = open && text !== '' && !same && s.notice !== 'sent';

  const submit = () => {
    if (!canSend) return;
    if (session.submitAnswer(text)) navigator.vibrate?.(30);
  };

  const message = !open
    ? ['つながるのを待っています', 'text-ink-dim']
    : s.notice === 'unconfirmed'
      ? ['届いたか確かめられません。もう一度送ってください', 'text-ng']
      : s.notice === 'sent'
        ? ['送っています…', 'text-ink-dim']
        : same
          ? ['送りました。締め切りまで書き直せます', 'text-ok']
          : sent != null
            ? [`まだ「${sent}」のままです`, 'text-ng']
            : other
              ? ['この名前の答えは別のスマホから届いています。送ると置き換わります', 'text-ink-dim']
              : ['', ''];

  return (
    <div className="w-full max-w-md mx-auto px-4 pt-6 flex flex-col gap-3">
      <label htmlFor="board-answer" className="text-xl font-black">答えを書いてください</label>
      <input
        id="board-answer"
        value={draft}
        maxLength={ANSWER_MAX}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="send"
        onChange={(e) => setDraft(e.target.value)}
        // iPhone の Safari は変換を確定する Enter で isComposing が false になるので、keyCode も見る
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(); }}
        className="w-full px-4 py-4 rounded-2xl border-2 border-panel-edge bg-panel text-2xl font-bold select-text outline-none focus:border-lamp"
      />
      <button type="button" onClick={submit} disabled={!canSend} className="w-full py-4 rounded-2xl bg-lamp text-stage text-xl font-bold transition-transform active:scale-[0.98] disabled:opacity-40">
        {sent != null ? '書き直して送る' : '送る'}
      </button>
      <p aria-live="polite" className={`min-h-6 text-center font-bold break-words ${message[1]}`}>{message[0]}</p>
    </div>
  );
}

// 締め切ったあと。自分の答えと、司会が付けた○✕
export function AnswerShown({ s, labels }) {
  const { text, mark } = s.view.status;
  return (
    <div className="flex-1 w-full max-w-md mx-auto px-4 pb-16 flex flex-col items-center justify-center gap-4 text-center">
      {s.notice === 'stale' && <p className="font-bold text-ng">最後に送った答えは締め切りに間に合いませんでした</p>}
      <p className="text-ink-dim font-bold">{text != null ? 'あなたの答え' : '答えは届いていません'}</p>
      {text != null && <p className="text-4xl font-black wrap-anywhere text-balance [line-break:strict]">{text}</p>}
      <p aria-live="polite" className={`min-h-20 text-7xl leading-none font-black ${mark === 'correct' ? 'text-ok' : 'text-ng'}`}>
        {mark ? labels[mark] : ''}
      </p>
    </div>
  );
}

// 観戦の画面: 受け付け中は送ったかどうかだけ、締め切ったら全員の答え
export function WatchAnswers({ board, labels }) {
  return (
    <section aria-label="ボード解答" className="rounded-2xl bg-panel border border-panel-edge p-3">
      <p className="mb-2 font-bold text-ink-dim">{board.phase === 'open' ? `ボード解答 受け付け中（${board.sent} / ${board.total}人）` : 'ボード解答'}</p>
      <ul className="flex flex-col gap-1">
        {board.rows.map((r, i) => (
          <li key={`${r.name}-${i}`} className="flex items-baseline gap-2">
            <span className="w-2/5 min-w-0 truncate text-sm">{r.name}</span>
            {r.phase === 'open' ? (
              <span className={`flex-1 text-sm font-bold ${r.sent ? 'text-ok' : 'text-ink-dim'}`}>{r.sent ? '送信済み' : '−'}</span>
            ) : (
              <>
                <span className={`flex-1 min-w-0 wrap-anywhere [line-break:strict] ${r.text != null ? 'text-lg font-bold' : 'text-sm text-ink-dim'}`}>{r.text ?? '答えなし'}</span>
                {r.mark && <span className={`text-xl font-black ${r.mark === 'correct' ? 'text-ok' : 'text-ng'}`}>{labels[r.mark]}</span>}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
