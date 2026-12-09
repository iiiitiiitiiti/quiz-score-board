// スマホ早押しの中継の入場券（TURN の短命な資格情報）を配る。設計は ../docs/decisions/006_buzzer-relay-for-everyone.md
// 鍵そのものはここから外へ出さない。ブラウザには期限つきの資格情報だけを返す

// 資格情報の有効期限（秒）。ボードは期限が近づくと取り直す（src/buzzer/ice.js）
const TTL = 86400;

// このアプリのページからの依頼だけに応じる
const ALLOWED_ORIGINS = [
  /^https:\/\/iiiitiiitiiti\.github\.io$/,
  /^http:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
];

// ポート53 の URL はブラウザが止めるので渡さない
function dropPort53(iceServers) {
  return iceServers
    .map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)) }))
    .filter((s) => s.urls.length > 0);
}

// Cloudflare Pages Functions の形。/ice への依頼を受ける
export async function onRequest({ request, env }) {
  const origin = request.headers.get('Origin') ?? '';
  const allowed = ALLOWED_ORIGINS.some((re) => re.test(origin));
  const cors = allowed ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: allowed ? 204 : 403,
      headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' },
    });
  }
  if (request.method !== 'GET') return new Response('not found', { status: 404 });
  if (!allowed) return new Response('forbidden', { status: 403 });
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return new Response('not configured', { status: 503, headers: cors });

  const res = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL }),
    },
  );
  if (!res.ok) return new Response('upstream error', { status: 502, headers: cors });
  const data = await res.json();
  return Response.json(
    { iceServers: dropPort53(data.iceServers ?? []), ttl: TTL },
    { headers: { ...cors, 'Cache-Control': 'no-store' } },
  );
}
