// appReducer を包む root reducer。state は { app, buzz }
// 早押しの状態はアプリの action の前後を見て進める（docs/design-buzzer.md「root reducer」）
import { appReducer } from './reducer.js';
import { buzzReducer } from '../buzzer/logic.js';
import { blockedByBoard } from '../buzzer/boardAnswer.js';

export function rootReducer(state, action) {
  // ボード解答の採点中に問題が進んだり戻ったりすると、集めた答えが消える。入口ごとではなくここで1回だけ止める
  if (blockedByBoard(state.buzz, action)) return state;
  const app = action.type.startsWith('buzz/') ? state.app : appReducer(state.app, action);
  const buzz = buzzReducer(state.buzz, action, state.app, app);
  return app === state.app && buzz === state.buzz ? state : { app, buzz };
}
