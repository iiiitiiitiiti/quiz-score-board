// ボードでスマホ早押しを動かす部品。Peer・タイマー・音・二重起動の鍵・画面の消灯防止を
// モジュールで1つだけ持つ（React の StrictMode で effect が2回走っても増えないように）
import { playBuzz } from './sound.js';
import { currentRelay, loadRelay } from './ice.js';

const listeners = new Set();
let runtime = { roomId: null, status: 'off', error: null, session: null, relay: false };
let relayTimer = null;
let generation = 0;
let releaseLock = null;
let wakeLock = null;
let unsubscribeStore = null;
let unsubscribeSession = null;

function set(patch) {
  runtime = { ...runtime, ...patch };
  for (const fn of [...listeners]) fn();
}

// 司会の合言葉。ボードの画面の今の値を App から受け取る
let hostKeyNow = null;
export function setHostKey(key) {
  hostKeyNow = key;
}

export function subscribeRuntime(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getRuntime() {
  return runtime;
}

// 同じ部屋のボードを2つのタブで開いたら、後から開いた方は始めない
async function acquireLock(roomId) {
  if (!navigator.locks?.request) return true;
  // 止めた直後は前の鍵の解放が間に合わないことがあるので、一度だけ待って取り直す
  if (await tryLock(roomId)) return true;
  await new Promise((r) => setTimeout(r, 500));
  return tryLock(roomId);
}

function tryLock(roomId) {
  return new Promise((resolve) => {
    navigator.locks
      .request(`qsb-board-${roomId}`, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise((release) => {
          releaseLock = release;
        });
      })
      .catch(() => resolve(true));
  });
}

async function requestWakeLock() {
  try {
    if (navigator.wakeLock && document.visibilityState === 'visible' && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener?.('release', () => {
        wakeLock = null;
      });
    }
  } catch {
    // 対応していなければ何もしない
  }
}

function onVisible() {
  if (document.visibilityState === 'visible' && runtime.session) requestWakeLock();
}

// 1番が決まった（押した順が空から1件になった）ら鳴らす
function watchSound(store) {
  let prev = store.getState().buzz.order.length;
  return store.subscribe(() => {
    const { order } = store.getState().buzz;
    if (prev === 0 && order.length > 0) playBuzz();
    prev = order.length;
  });
}

export async function startBuzzer(store, roomId) {
  if (runtime.roomId === roomId && runtime.status !== 'off' && runtime.status !== 'error') return;
  stopBuzzer();
  const gen = ++generation;
  set({ roomId, status: 'starting', error: null, session: null });

  const locked = await acquireLock(roomId);
  if (gen !== generation) {
    releaseLock?.();
    releaseLock = null;
    return;
  }
  if (!locked) {
    set({ status: 'error', error: 'otherTab' });
    return;
  }

  let mods;
  try {
    // 中継の入場券は Peer を作る前に取る。5秒で取れなければ直接つなぐ方式で始める
    [mods] = await Promise.all([
      Promise.all([import('./transportPeer.js'), import('./sessionBoard.js')]),
      loadRelay({ timeoutMs: 5000 }),
    ]);
  } catch {
    // デプロイで古いファイルが消えたときなど
    if (gen === generation) set({ status: 'error', error: 'loadFailed' });
    return;
  }
  if (gen !== generation) return;
  const [{ createPeerTransport }, { createBoardSession, realClock }] = mods;
  const session = createBoardSession({ store, createTransport: createPeerTransport, roomId, clock: realClock, getHostKey: () => hostKeyNow });
  unsubscribeSession = session.subscribe(() => set({}));
  unsubscribeStore = watchSound(store);
  document.addEventListener('visibilitychange', onVisible);
  requestWakeLock();
  relayTimer = setInterval(() => {
    loadRelay().then(() => set({ relay: currentRelay() != null }));
  }, 10 * 60 * 1000);
  set({ status: 'running', session, relay: currentRelay() != null });
}

export function stopBuzzer() {
  generation++;
  clearInterval(relayTimer);
  relayTimer = null;
  unsubscribeSession?.();
  unsubscribeStore?.();
  unsubscribeSession = unsubscribeStore = null;
  runtime.session?.stop();
  document.removeEventListener('visibilitychange', onVisible);
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  releaseLock?.();
  releaseLock = null;
  if (runtime.status !== 'off') set({ roomId: null, status: 'off', error: null, session: null });
}

// 司会用のリンク。合言葉は # の後ろに置く（サーバーへ送られず、記録に残らない）
export function hostUrl(roomId, hostKey) {
  return `${joinUrl(roomId)}#host=${hostKey}`;
}

// 参加用のリンク。QR にも同じものを載せる
export function joinUrl(roomId) {
  return `${location.origin}${import.meta.env.BASE_URL}?join=${roomId}`;
}
