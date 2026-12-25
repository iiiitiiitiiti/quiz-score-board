import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Undo2, Redo2, Camera, RotateCcw, Trash2 } from 'lucide-react';
import { canEditTeams } from './store/reducer.js';
import { clearBuzzState } from './store/store.js';
import ProblemArea from './components/ProblemArea.jsx';
import ScoreBoard from './components/ScoreBoard.jsx';
import TeamBoard from './components/TeamBoard.jsx';
import Toolbar from './components/Toolbar.jsx';
import ErrorBanner from './components/ErrorBanner.jsx';
import HelpModal from './components/HelpModal.jsx';
import WinnerOverlay from './components/WinnerOverlay.jsx';
import Tooltip from './components/Tooltip.jsx';
import Toast from './components/Toast.jsx';
import { getRule, playerView, poolKey } from './rules/index.js';
import { copyScreenshot } from './lib/screenshot.js';
import BuzzerPanel from './components/buzzer/BuzzerPanel.jsx';
import BoardAnswerBar from './components/buzzer/BoardAnswerBar.jsx';
import BuzzerSwitchDialog from './components/buzzer/BuzzerSwitchDialog.jsx';
import { startBuzzer, stopBuzzer, subscribeRuntime, getRuntime } from './buzzer/boardRuntime.js';
import { loadBuzzerSettings, saveBuzzerSettings } from './buzzer/storage.js';
import { randomId, orderRows, undoDropsAnswers, throughDropsAnswers } from './buzzer/logic.js';
import { keyToBuzzAction } from './buzzer/keys.js';
import { boardEntry, supportsBoard } from './buzzer/boardAnswer.js';
import { canJudge } from './buzzer/eligibility.js';
import { throughAction, canThrough } from './buzzer/actions.js';
import { unlockAudio } from './buzzer/sound.js';

// store は main.jsx で1回だけ作る（src/store/store.js）。state はアプリ、buzz は早押しの状態
function App({ store }) {
  const { app: state, buzz } = useSyncExternalStore(store.subscribe, store.getState);
  const dispatch = store.dispatch;
  const runtime = useSyncExternalStore(subscribeRuntime, getRuntime);
  const [buzzer, setBuzzer] = useState(loadBuzzerSettings);
  const [switching, setSwitching] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [winner, setWinner] = useState(null);
  const [toast, setToast] = useState(null);
  const boardRef = useRef(null);
  const copyingRef = useRef(false);

  const updateBuzzer = useCallback((patch) => {
    setBuzzer((prev) => {
      const next = { ...prev, ...patch };
      saveBuzzerSettings(next);
      return next;
    });
  }, []);

  // 入れている間だけ通信を動かす。部品はモジュールで1つなので、effect が2回走っても増えない
  useEffect(() => {
    if (buzzer.enabled) startBuzzer(store, buzzer.roomId);
    else stopBuzzer();
  }, [buzzer.enabled, buzzer.roomId, store]);

  // ページを閉じるときは ID を早く放す。戻る・進むで戻ってきたら入れ直す
  useEffect(() => {
    const onHide = () => stopBuzzer();
    const onShow = (e) => { if (e.persisted && buzzer.enabled) startBuzzer(store, buzzer.roomId); };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
    };
  }, [buzzer.enabled, buzzer.roomId, store]);

  // 誤答のあとの設定は次に開いたときも同じにする
  useEffect(() => {
    if (buzz.mode !== buzzer.mode) updateBuzzer({ mode: buzz.mode });
  }, [buzz.mode, buzzer.mode, updateBuzzer]);

  // 届いている答えが戻せない形で消えるときだけ、確かめてからスルーする
  const through = useCallback(() => {
    const { app, buzz: b } = store.getState();
    if (throughDropsAnswers(app, b) && !window.confirm('スルーしますか？ スマホから届いている答えは消えて、元に戻せません。')) return;
    store.dispatch(throughAction(app));
  }, [store]);

  const undo = () => {
    if (buzzer.enabled && undoDropsAnswers(state, buzz) && !window.confirm('前の問題に戻しますか？ 今の問題に届いている答えは消えます。')) return;
    dispatch({ type: 'history/undo' });
  };

  // キーボード: O ○・X ✕（答える番の人）・S スルー・R リセット
  const modalOpen = showHelp || winner != null || switching;
  useEffect(() => {
    if (!buzzer.enabled) return undefined;
    const onKey = (e) => {
      const kind = keyToBuzzAction(e, { modalOpen });
      if (!kind) return;
      const { app, buzz: b } = store.getState();
      // ボード解答の採点中は早押しの操作を止める
      if (b.board.phase === 'shown') return;
      if (kind === 'reset') store.dispatch({ type: 'buzz/reset' });
      else if (kind === 'through') {
        if (!canThrough(app)) return;
        through();
      } else {
        if (b.current == null || canJudge(app, b.current) != null) return;
        store.dispatch({ type: 'answer/record', payload: { playerId: b.current, result: kind } });
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [buzzer.enabled, modalOpen, store, through]);

  const confirmSwitch = (resetScores) => {
    const enabling = !buzzer.enabled;
    if (resetScores) dispatch({ type: 'scores/reset' });
    if (enabling) {
      // このクリックで音を鳴らせるようにしておく
      unlockAudio();
      dispatch({ type: 'buzz/enable' });
    } else {
      dispatch({ type: 'buzz/disable' });
      clearBuzzState();
    }
    updateBuzzer({ enabled: enabling });
    setSwitching(false);
  };

  const handleRegenerate = () => {
    if (!window.confirm('部屋を作り直しますか？ QR コードが変わり、今つながっているスマホは全部外れます。')) return;
    stopBuzzer();
    dispatch({ type: 'buzz/reset' });
    updateBuzzer({ roomId: randomId(22) });
  };

  const closeSwitch = useCallback(() => setSwitching(false), []);

  // 着順はカードの名前のところに出す（帯は置かない）
  const buzzOrder = buzzer.enabled ? Object.fromEntries(orderRows(buzz, state).map((r) => [r.targetId, r])) : null;

  // ボード解答: カードに答えの枠を出す。採点中（1人以上を開いたあと）は、元に戻す・やり直しを止める
  const boardOn = buzzer.enabled && supportsBoard(state.rule);
  const scoring = boardOn && buzz.board.phase === 'shown';
  const boardOf = boardOn ? (id) => boardEntry(state, buzz, id) : null;

  const canUndo = !scoring && state.historyIndex >= 0;
  const canRedo = !scoring && state.historyIndex < state.history.length - 1;

  const usesTeams = getRule(state.rule.id).usesTeams ?? false;
  const pool = state[poolKey(state.rule)];

  const handleResetScores = () => {
    if (window.confirm(`${usesTeams ? '全チーム' : '全プレイヤー'}の点数をルールの最初の値に戻しますか？（操作履歴も消えます）`)) {
      dispatch({ type: 'scores/reset' });
    }
  };

  const handleAllClear = () => {
    if (window.confirm('すべてのデータ（プレイヤー・チーム・問題・履歴）を削除しますか？')) {
      dispatch({ type: 'app/clear' });
    }
  };

  const handleCopyScreenshot = async () => {
    if (copyingRef.current) return;
    copyingRef.current = true;
    try {
      await copyScreenshot(boardRef.current);
      setToast({ id: Date.now(), message: '画面をコピーしました' });
    } catch {
      setToast({ id: Date.now(), message: '画面をコピーできませんでした', error: true });
    } finally {
      copyingRef.current = false;
    }
  };

  const closeToast = useCallback(() => setToast(null), []);

  return (
    <>
    <div ref={boardRef} className="min-h-screen bg-stage">
      <div className="max-w-7xl mx-auto px-4 py-6">
        {/* ヘッダー: タイトル + 進行中に使う操作（undo/redo・ヘルプ）+ 破壊的操作（右端に隔離） */}
        <header className="mb-6 flex flex-wrap items-center gap-3">
          {editingTitle ? (
            <input
              className="text-2xl font-bold text-ink tracking-tight bg-transparent border-b-2 border-lamp outline-none w-full max-w-sm"
              value={state.title}
              onChange={(e) =>
                dispatch({ type: 'title/update', payload: { title: e.target.value } })
              }
              onBlur={() => setEditingTitle(false)}
              onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === 'Escape') && !e.nativeEvent.isComposing) setEditingTitle(false); }}
              aria-label="タイトル"
              autoFocus
            />
          ) : (
            <h1 className="min-w-0 text-2xl font-bold text-ink tracking-tight">
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                title="クリックして編集"
                className="max-w-full text-left wrap-anywhere rounded-lg cursor-pointer hover:text-lamp transition-colors"
              >
                {state.title || 'クイズ得点板'}
              </button>
            </h1>
          )}

          {/* 準備バーのルール名は画像に写らないので、画像にだけ出す */}
          <p
            data-share-only
            hidden
            className="ml-auto whitespace-nowrap px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-ink border border-panel-edge"
          >
            ルール: {getRule(state.rule.id).name}
          </p>

          <div data-share-hide className="ml-auto flex items-center gap-1">
            <Tooltip label="元に戻す">
              <button
                onClick={undo}
                disabled={!canUndo}
                className="flex items-center gap-1 px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-ink hover:bg-panel-edge disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="元に戻す"
              >
                <Undo2 size={16} />
                <span className="hidden sm:inline">元に戻す</span>
              </button>
            </Tooltip>
            <Tooltip label="やり直し">
              <button
                onClick={() => dispatch({ type: 'history/redo' })}
                disabled={!canRedo}
                className="flex items-center gap-1 px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-ink hover:bg-panel-edge disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="やり直し"
              >
                <Redo2 size={16} />
                <span className="hidden sm:inline">やり直し</span>
              </button>
            </Tooltip>
            <Tooltip label="スクリーンショット">
              <button
                onClick={handleCopyScreenshot}
                className="flex items-center gap-1 px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-ink hover:bg-panel-edge transition-colors"
                aria-label="画面をコピー"
              >
                <Camera size={16} />
                <span className="hidden sm:inline">画面をコピー</span>
              </button>
            </Tooltip>
            <Tooltip label="使い方">
              <button
                onClick={() => setShowHelp(true)}
                className="ml-1 flex items-center justify-center w-9 h-9 rounded-full text-sm font-bold text-ink-dim bg-panel hover:bg-panel-edge hover:text-ink transition-colors shrink-0"
                aria-label="使い方"
              >
                ?
              </button>
            </Tooltip>
          </div>

          <div data-share-hide className="flex items-center gap-1 pl-3 border-l border-panel-edge">
            <Tooltip label="スコアリセット">
              <button
                onClick={handleResetScores}
                disabled={pool.length === 0}
                className="flex items-center gap-1 px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-lamp/80 hover:bg-panel-edge disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="スコアリセット"
              >
                <RotateCcw size={16} />
                <span className="hidden md:inline">スコアリセット</span>
              </button>
            </Tooltip>
            <Tooltip label="全クリア" align="end">
              <button
                onClick={handleAllClear}
                className="flex items-center gap-1 px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-ng hover:bg-ng/20 transition-colors"
                aria-label="全クリア"
              >
                <Trash2 size={16} />
                <span className="hidden md:inline">全クリア</span>
              </button>
            </Tooltip>
          </div>
        </header>

        {state.ui.importError && (
          <div data-share-hide className="mb-4">
            <ErrorBanner
              message={state.ui.importError}
              onClose={() =>
                dispatch({ type: 'ui/setImportError', payload: { message: '' } })
              }
            />
          </div>
        )}

        {state.questions.length > 0 && (
          <ProblemArea
            questions={state.questions}
            currentIndex={state.currentIndex}
            dispatch={dispatch}
          />
        )}

        {/* 準備バー: CSV・プレイヤー追加・ルール設定 */}
        <div data-share-hide className="mb-4">
          <Toolbar state={state} dispatch={dispatch} buzzerOn={buzzer.enabled} onBuzzer={() => setSwitching(true)} />
        </div>

        {buzzer.enabled && (
          <BuzzerPanel
            runtime={runtime}
            roomId={buzzer.roomId}
            app={state}
            buzz={buzz}
            dispatch={dispatch}
            open={buzzer.panelOpen}
            onToggleOpen={() => updateBuzzer({ panelOpen: !buzzer.panelOpen })}
            onThrough={through}
            onRegenerate={handleRegenerate}
          />
        )}

        {usesTeams ? (
          <TeamBoard dispatch={dispatch} teams={state.teams} slots={state.slots} rule={state.rule} questionNo={state.questionNo} answeringId={buzzer.enabled ? buzz.current : null} buzzOrder={buzzOrder} editable={canEditTeams(state)} onWinner={setWinner} />
        ) : (
          <ScoreBoard
            players={state.players}
            rule={state.rule}
            questionNo={state.questionNo}
            answeringId={buzzer.enabled ? buzz.current : null}
            buzzOrder={buzzOrder}
            boardOf={boardOf}
            scoring={scoring}
            dispatch={dispatch}
            onWinner={(p) => setWinner({ name: p.name, summary: playerView(state.rule, p, state.players).summary })}
          />
        )}

        {scoring && <BoardAnswerBar app={state} buzz={buzz} dispatch={dispatch} />}
      </div>
    </div>

    {switching && <BuzzerSwitchDialog enabling={!buzzer.enabled} onConfirm={confirmSwitch} onCancel={closeSwitch} />}
    {showHelp && <HelpModal onClose={() => setShowHelp(false)} />}
    {winner && <WinnerOverlay winner={winner} onClose={() => setWinner(null)} />}
    <Toast toast={toast} onClose={closeToast} />
    </>
  );
}

export default App;
