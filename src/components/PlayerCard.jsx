import { useState } from 'react';
import { Coins, Lock, LockOpen, PencilLine, Trash2, Trophy } from 'lucide-react';
import Tooltip from './Tooltip.jsx';
import { getRule, playerView, FINISH_WON, FINISH_OUT } from '../rules/index.js';
import BuzzOrderBadge from './buzzer/BuzzOrderBadge.jsx';
import Pop from './Pop.jsx';
import { canJudge, canConvert } from '../buzzer/eligibility.js';

const BADGE_TONES = {
  lamp: 'bg-lamp/15 text-lamp border-lamp/40',
  ok: 'bg-ok/15 text-ok border-ok/40',
  ng: 'bg-ng/15 text-ng border-ng/40',
};

// 解答者席パネル: 名前 → 電光数字 → 常時表示の操作ボタン、の縦構成
function PlayerCardShell({ player, locked, finish, answering, order, badges, isSorting, onRemove, onToggleLock, onWinner, onRename, children, actionButtons }) {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');

  const startEditName = () => {
    setDraftName(player.name);
    setEditingName(true);
  };

  const commitName = () => {
    onRename(draftName);
    setEditingName(false);
  };

  return (
    <div className={`relative bg-panel rounded-2xl border shadow-md p-4 pt-2 flex flex-col items-center gap-2 transition-colors ${
      locked ? 'border-ink-dim/50 opacity-60 grayscale' : answering ? 'border-ok ring-4 ring-ok/40' : finish === FINISH_WON ? 'border-lamp ring-2 ring-lamp/30' : finish === FINISH_OUT ? 'border-panel-edge opacity-60' : 'border-panel-edge'
    }`}>
      {/* 早押しの着順: 左上の角に重ねる（札の行は高さを固定しているので使わない） */}
      {order && <BuzzOrderBadge order={order} className="absolute top-2 left-2 z-20" />}

      {/* LOCKEDウォーターマーク */}
      {locked && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-30 rounded-2xl overflow-hidden">
          <span className="text-xl font-black text-white bg-black/40 px-3 py-0.5 rounded border-2 border-white/70 -rotate-12 tracking-widest select-none">
            LOCKED
          </span>
        </div>
      )}

      {/* 管理アイコン列: ロック・優勝・削除 */}
      {!isSorting && (
        <div data-share-hide className="w-full flex justify-end">
          <Tooltip label={locked ? 'ロック解除' : 'ロック'} align="end">
            <button
              onClick={onToggleLock}
              className={`p-2 rounded-lg transition-colors ${
                locked ? 'text-lamp hover:bg-lamp/15' : 'text-ink-dim hover:text-ink hover:bg-panel-edge'
              }`}
              aria-label={locked ? `${player.name} のロックを解除` : `${player.name} をロック`}
            >
              {locked ? <LockOpen size={16} /> : <Lock size={16} />}
            </button>
          </Tooltip>
          <Tooltip label="優勝確定" align="end">
            <button
              onClick={onWinner}
              className="p-2 rounded-lg text-ink-dim hover:text-lamp hover:bg-lamp/15 transition-colors"
              aria-label={`${player.name} を優勝者に設定`}
            >
              <Trophy size={16} />
            </button>
          </Tooltip>
          <Tooltip label="削除" align="end">
            <button
              onClick={onRemove}
              className="p-2 rounded-lg text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
              aria-label={`${player.name} を削除`}
            >
              <Trash2 size={16} />
            </button>
          </Tooltip>
        </div>
      )}

      {editingName ? (
        <input
          autoFocus
          type="text"
          value={draftName}
          maxLength={30}
          aria-label="プレイヤー名"
          onChange={(e) => setDraftName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitName();
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) setEditingName(false);
          }}
          // 親カードが draggable のため、dragstart を潰さないと入力内のテキスト選択がドラッグに化ける
          draggable
          onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
          className="text-lg font-semibold text-ink text-center w-full px-2 leading-snug bg-transparent border-b-2 border-lamp outline-none"
        />
      ) : (
        <p className="w-full px-2 text-center text-lg font-semibold text-ink leading-snug">
          {/* button 要素にすると、Firefox で名前の上からカードを掴めなくなる。役割とキー操作だけをボタンにする */}
          <span
            role="button"
            tabIndex={0}
            onClick={startEditName}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              startEditName();
            }}
            title="クリックして名前を編集"
            className="inline-block max-w-full break-words rounded-lg cursor-pointer hover:text-lamp transition-colors"
          >
            {player.name}
          </span>
        </p>
      )}

      {/* 札: 勝ち抜け・失格とルールごとの状態（阻止権・休みなど）。1行分の高さを空けてカードの段をそろえる
          札が2行に折り返すとき（休みと 3 points ahead の札が重なるときなど）は、点の数字に重ならないよう伸ばす */}
      <div className="min-h-6 flex flex-wrap items-center justify-center gap-1">
        {badges.map((b) => (
          <span key={b.label} className={`px-2 py-0.5 rounded-full border text-xs font-bold leading-none ${BADGE_TONES[b.tone] ?? BADGE_TONES.lamp}`}>
            {b.label}
          </span>
        ))}
      </div>

      {children}

      {!isSorting && <div data-share-hide className="w-full mt-1">{actionButtons}</div>}
    </div>
  );
}

// ボード解答の枠。答えが届くと「答えを開く」、開くと答えと○✕の印になる。開いた答えは画面のコピーにも写す
// 早押しの最中に答えが届いてもカードの高さが変わらないよう、答えが無いときも同じ高さを空けておく
function BoardBox({ board, labels, name, onOpen }) {
  if (board.canOpen) {
    return (
      <div data-share-hide className="w-full h-14">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`${name} の答えを開く`}
          className="w-full h-full flex items-center justify-center gap-1.5 rounded-xl border-2 border-lamp bg-lamp/15 hover:bg-lamp/30 text-lamp text-sm font-bold transition-colors active:scale-95"
        >
          <PencilLine size={15} />
          答えを開く
        </button>
      </div>
    );
  }
  // 受け付け中で、まだ答えが届いていない
  if (board.phase === 'open') return <div data-share-hide className="w-full h-14" />;
  const tone = board.mark === 'correct' ? 'border-ok bg-ok/10' : board.mark === 'wrong' ? 'border-ng bg-ng/10' : 'border-panel-edge bg-stage';
  return (
    <div className={`w-full min-h-14 flex items-center justify-center gap-2 rounded-xl border-2 px-2 py-2 transition-colors ${tone}`}>
      {board.mark && <span className={`shrink-0 text-2xl font-black leading-none ${board.mark === 'correct' ? 'text-ok' : 'text-ng'}`}>{labels[board.mark]}</span>}
      <span className={`min-w-0 text-center leading-snug wrap-anywhere text-balance [line-break:strict] ${board.text == null ? 'text-sm text-ink-dim' : board.text.length > 6 ? 'text-lg font-bold text-ink' : 'text-2xl font-black text-ink'}`}>
        {board.text ?? '答えなし'}
      </span>
    </div>
  );
}

function ScoreDisplay({ view }) {
  if (view.kind === 'circle') {
    return (
      <div className="h-14 flex items-center gap-2">
        <span className="text-xl font-bold text-ok leading-none">○</span>
        <Pop value={view.correct} className="text-4xl font-black text-ok tabular-nums leading-none" />
        {view.correctMax != null && <span className="text-base font-bold text-ok/70 tabular-nums leading-none">/{view.correctMax}</span>}
        <div className="w-px h-8 bg-panel-edge mx-1" />
        <span className="text-xl font-bold text-ng leading-none">✕</span>
        <Pop value={view.wrong} className="text-4xl font-black text-ng tabular-nums leading-none" />
        {view.wrongMax != null && <span className="text-base font-bold text-ng/70 tabular-nums leading-none">/{view.wrongMax}</span>}
      </div>
    );
  }
  if (view.kind === 'text') {
    return (
      <p className="h-14 flex items-center text-2xl font-black tabular-nums text-lamp leading-none text-center">
        <Pop value={view.value} />
      </p>
    );
  }
  // 電光数字: このカードの主役
  return (
    <p
      className="h-14 flex items-center text-5xl font-black tabular-nums text-lamp leading-none"
      style={{ textShadow: '0 0 24px rgba(66, 101, 121, 0.25)' }}
    >
      <Pop value={view.value} />
    </p>
  );
}

export default function PlayerCard({ player, players, rule, questionNo, answering = false, order = null, board = null, dispatch, isSorting, onWinner }) {
  const locked = player.locked ?? false;
  const def = getRule(rule.id);
  const view = playerView(rule, player, players, questionNo);
  // 勝ち負けの決まった人は reducer でも受け付けない。ボタンも止めて見た目で分かるようにする
  // 問題数の上限に達したら全員止める。休み中は○✕だけ止め、換算はできる（条件は eligibility.js にまとめてある）
  const convertDisabled = canConvert({ rule, players, questionNo }, player.id) != null;
  const cannotJudge = canJudge({ rule, players, questionNo }, player.id) != null;
  // ボード解答の採点中は、○✕を「印を付ける」に変える（点に入るのは確定したとき）。答えを開いていない人には付けられない
  const marking = board?.phase === 'shown';
  const disabled = marking ? !board.canMark : cannotJudge;
  const pressed = (result) => (marking ? board.mark === result : undefined);

  const finishBadge =
    player.finish === FINISH_WON
      ? [{ label: `${player.finishOrder}抜け`, tone: 'lamp' }]
      : player.finish === FINISH_OUT
        ? [{ label: '失格', tone: 'ng' }]
        : [];

  const handleAnswer = (result) => {
    if (disabled) return;
    if (marking) {
      // 同じ印をもう一度押すと外れる
      dispatch({ type: 'buzz/boardMark', payload: { targetId: player.id, mark: board.mark === result ? null : result } });
      return;
    }
    dispatch({ type: 'answer/record', payload: { playerId: player.id, result } });
  };

  const handleConvert = () => {
    if (convertDisabled) return;
    dispatch({ type: 'answer/record', payload: { playerId: player.id, result: 'convert' } });
  };

  const handleRemove = () => {
    if (window.confirm(`「${player.name}」を削除しますか？`)) {
      dispatch({ type: 'player/remove', payload: { id: player.id } });
    }
  };

  const handleToggleLock = () => {
    dispatch({ type: 'player/toggleLock', payload: { id: player.id } });
  };

  const handleRename = (name) => {
    dispatch({ type: 'player/rename', payload: { id: player.id, name } });
  };

  const actionButtons =
    def.buttonStyle === 'score' ? (
      <div className="flex gap-2">
        <button
          onClick={() => handleAnswer('wrong')}
          disabled={disabled}
          aria-pressed={pressed('wrong')}
          className={`flex-1 flex items-center justify-center py-2 rounded-xl font-bold text-base transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${pressed('wrong') ? 'bg-ng text-white' : 'bg-panel-edge/60 hover:bg-panel-edge text-ink'}`}
          aria-label={`${player.name} のスコアを減らす`}
        >
          {def.labels.wrong}
        </button>
        <button
          onClick={() => handleAnswer('correct')}
          disabled={disabled}
          aria-pressed={pressed('correct')}
          className={`flex-1 flex items-center justify-center py-2 rounded-xl font-bold text-base transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${pressed('correct') ? 'bg-ok text-white' : 'bg-lamp hover:bg-lamp/85 text-stage'}`}
          aria-label={`${player.name} のスコアを増やす`}
        >
          {def.labels.correct}
        </button>
      </div>
    ) : (
      <div className="flex gap-2">
        <button
          onClick={() => handleAnswer('correct')}
          disabled={disabled}
          aria-pressed={pressed('correct')}
          className={`flex-1 flex items-center justify-center py-2 rounded-xl font-bold text-xl border border-ok/40 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${pressed('correct') ? 'bg-ok text-white' : 'bg-ok/15 hover:bg-ok/30 text-ok'}`}
          aria-label={`${player.name} に${def.labels.correct}`}
        >
          {def.labels.correct}
        </button>
        <button
          onClick={() => handleAnswer('wrong')}
          disabled={disabled}
          aria-pressed={pressed('wrong')}
          className={`flex-1 flex items-center justify-center py-2 rounded-xl font-bold text-xl border border-ng/40 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${pressed('wrong') ? 'bg-ng text-white' : 'bg-ng/15 hover:bg-ng/30 text-ng'}`}
          aria-label={`${player.name} に${def.labels.wrong}`}
        >
          {def.labels.wrong}
        </button>
      </div>
    );

  // 換算のあるルール（ポイント換算）だけ、○✕の下に換算ボタンを出す
  const buttons = def.convert ? (
    <div className="flex flex-col gap-2">
      {actionButtons}
      <button
        onClick={handleConvert}
        disabled={convertDisabled}
        className="flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-lamp/15 hover:bg-lamp/30 text-lamp font-bold text-sm border border-lamp/40 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
        aria-label={`${player.name} のためた○を点に換える`}
      >
        <Coins size={15} />
        換算
      </button>
    </div>
  ) : actionButtons;

  return (
    <PlayerCardShell
      player={player}
      locked={locked}
      finish={player.finish}
      answering={answering}
      order={order}
      badges={[...finishBadge, ...view.badges]}
      isSorting={isSorting}
      onRemove={handleRemove}
      onToggleLock={handleToggleLock}
      onWinner={onWinner}
      onRename={handleRename}
      actionButtons={buttons}
    >
      <ScoreDisplay view={view} />
      <p className="h-5 text-sm text-ink-dim tabular-nums leading-5">{view.sub ?? ''}</p>
      {board && <BoardBox board={board} labels={def.labels} name={player.name} onOpen={() => dispatch({ type: 'buzz/boardOpen', payload: { targetId: player.id } })} />}
    </PlayerCardShell>
  );
}
