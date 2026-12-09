// appReducer を包む root reducer。state は { app, buzz }
// 早押しの状態はアプリの action の前後を見て進める（docs/design-buzzer.md「root reducer」）
import { appReducer } from './reducer.js';
import { buzzReducer } from '../buzzer/logic.js';

export function rootReducer(state, action) {
  const app = action.type.startsWith('buzz/') ? state.app : appReducer(state.app, action);
  const buzz = buzzReducer(state.buzz, action, state.app, app);
  return app === state.app && buzz === state.buzz ? state : { app, buzz };
}
