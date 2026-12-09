// React の外に置く小さな store。App は useSyncExternalStore で読む
// dispatch が同期で終わるので、早押しの session は dispatch の直後に getState() で結果を読める
import { rootReducer } from './root.js';
import { loadState, saveState, clearStorage } from './persistence.js';
import { initialBuzz, restoreBuzz, serializeBuzz } from '../buzzer/logic.js';

export function createStore(reducer, initial) {
  let state = initial;
  const listeners = new Set();
  return {
    getState: () => state,
    dispatch(action) {
      const next = reducer(state, action);
      if (next === state) return;
      state = next;
      for (const fn of [...listeners]) fn();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

const BUZZ_STATE_KEY = 'quiz-scoreboard:buzz-state:v1';

function readBuzzState() {
  try {
    return JSON.parse(sessionStorage.getItem(BUZZ_STATE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

function writeBuzzState(buzz) {
  try {
    sessionStorage.setItem(BUZZ_STATE_KEY, JSON.stringify(serializeBuzz(buzz)));
  } catch {
    // 保存できなくても早押しは続けられる
  }
}

export function clearBuzzState() {
  try {
    sessionStorage.removeItem(BUZZ_STATE_KEY);
  } catch {
    // 無ければよい
  }
}

// ボードの store。保存データは入口で1回だけ読む。子機の画面では作らない
// buzzer は { enabled, mode }（早押しの設定）
export function createBoardStore({ buzzer } = {}) {
  const app = loadState();
  const buzz = buzzer?.enabled
    ? restoreBuzz(readBuzzState(), app, { mode: buzzer.mode })
    : initialBuzz({ mode: buzzer?.mode });
  const inner = createStore(rootReducer, { app, buzz });

  let lastApp = app;
  let lastBuzz = buzz;
  inner.subscribe(() => {
    const s = inner.getState();
    // 押すたびに履歴ごと書かないよう、アプリと早押しを分けて保存する
    if (s.app !== lastApp) {
      lastApp = s.app;
      saveState(s.app);
    }
    if (s.buzz !== lastBuzz) {
      lastBuzz = s.buzz;
      writeBuzzState(s.buzz);
    }
  });

  return {
    ...inner,
    dispatch(action) {
      // 全クリアは保存も消す。副作用はここ1か所だけに置く
      if (action.type === 'app/clear') clearStorage();
      inner.dispatch(action);
    },
  };
}
