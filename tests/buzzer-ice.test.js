import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadRelay, currentRelay, resetRelayForTest } from '../src/buzzer/ice.js';

const SERVERS = [{ urls: ['turn:turn.example:3478'], username: 'u', credential: 'c' }];
const ok = (body) => async () => ({ ok: true, json: async () => body });

beforeEach(() => resetRelayForTest());

test('入場券が取れたら持っておき、期限までは currentRelay で返す', async () => {
  let t = 1000;
  const now = () => t;
  assert.deepEqual(await loadRelay({ fetchFn: ok({ iceServers: SERVERS, ttl: 100 }), now }), SERVERS);
  assert.deepEqual(currentRelay(t + 99_000), SERVERS);
  assert.equal(currentRelay(t + 100_000), null);
});

test('窓口がエラーなら null（直接つなぐ方式で始める）', async () => {
  const r = await loadRelay({ fetchFn: async () => ({ ok: false, json: async () => ({}) }) });
  assert.equal(r, null);
  assert.equal(await loadRelay({ fetchFn: async () => { throw new Error('offline'); } }), null);
});

test('返事が遅ければ待つのをやめて null。あとで届けば次から使う', async () => {
  let release;
  const slow = () => new Promise((resolve) => { release = () => resolve({ ok: true, json: async () => ({ iceServers: SERVERS, ttl: 86400 }) }); });
  assert.equal(await loadRelay({ fetchFn: slow, timeoutMs: 10 }), null);
  release();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(currentRelay(), SERVERS);
});

test('期限までたっぷりあるうちは取り直さない', async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return { ok: true, json: async () => ({ iceServers: SERVERS, ttl: 86400 }) }; };
  await loadRelay({ fetchFn });
  await loadRelay({ fetchFn });
  assert.equal(calls, 1);
});

test('空の一覧は入場券として扱わない', async () => {
  assert.equal(await loadRelay({ fetchFn: ok({ iceServers: [], ttl: 100 }) }), null);
});
