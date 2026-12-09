// 中継（TURN）の入場券を窓口（turn-worker/）から受け取って持っておく。設計は docs/decisions/006_buzzer-relay-for-everyone.md
// 取れないときは null を返し、呼ぶ側は直接つなぐ方式で始める（早押しは止めない）
export const ICE_ENDPOINT = 'https://qsb-turn.pages.dev/ice';

// 期限まで6時間を切ったら取り直す
const REFRESH_BEFORE_MS = 6 * 3600 * 1000;

let cached = null; // { iceServers, expiresAt }
let inflight = null;

function valid(now) {
  return cached != null && cached.expiresAt > now;
}

// 今持っている入場券（期限切れなら null）
export function currentRelay(now = Date.now()) {
  return valid(now) ? cached.iceServers : null;
}

// 入場券を取る。timeoutMs で待つのをやめる（取得は裏で続き、届けば次から使う）
export function loadRelay({ timeoutMs = 4000, fetchFn = globalThis.fetch, now = Date.now } = {}) {
  if (valid(now()) && cached.expiresAt - now() > REFRESH_BEFORE_MS) return Promise.resolve(cached.iceServers);
  if (!inflight) {
    inflight = Promise.resolve()
      .then(() => fetchFn(ICE_ENDPOINT, { cache: 'no-store' }))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
          const ttl = Number.isFinite(data.ttl) ? data.ttl : 86400;
          cached = { iceServers: data.iceServers, expiresAt: now() + ttl * 1000 };
        }
      })
      .catch(() => {})
      .finally(() => {
        inflight = null;
      });
  }
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  return Promise.race([inflight, timeout]).then(() => {
    clearTimeout(timer);
    return currentRelay(now());
  });
}

// 試験用
export function resetRelayForTest() {
  cached = null;
  inflight = null;
}
