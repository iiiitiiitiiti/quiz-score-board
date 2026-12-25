// 早押しの session を node で試すための偽の時計と偽の transport
// 遅延・止める（hold）・重複・切断を仕込める。データチャネルは信頼配送なので、届く順は送った順のまま

export function createClock(start = 1000) {
  let now = start;
  let nextId = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = ++nextId;
      timers.set(id, { at: now + Math.max(0, ms ?? 0), fn, id });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    // ms だけ進め、そのあいだに来るタイマーを時刻順に動かす
    advance(ms = 0) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const t of timers.values()) {
          if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
        }
        if (!next) break;
        timers.delete(next.id);
        now = next.at;
        next.fn();
      }
      now = end;
    },
    // 時刻だけ飛ばす（スリープの再現）
    jump(ms) {
      now += ms;
    },
  };
}

const GONE_QUIET_MS = 2500;

export function createNet(clock, { latency = 5 } = {}) {
  const peers = new Map(); // peerId -> endpoint
  const saidGone = new Map(); // peerId -> 「居ない」と返した時刻
  const links = new Map(); // connId -> link
  let nextConn = 0;
  let nextPeer = 0;
  let signalingUp = true;
  let openDelay = 0; // ボードの応答が届いてから道が開くまで（遅い回線の再現）

  function endpoint(id) {
    const handlers = {};
    return {
      id,
      destroyed: false,
      emit: (ev, ...args) => (handlers[ev] ?? []).forEach((fn) => fn(...args)),
      on: (ev, fn) => (handlers[ev] ??= []).push(fn),
    };
  }

  function closeLink(connId) {
    const link = links.get(connId);
    if (!link) return;
    links.delete(connId);
    link.open = false;
    clock.setTimeout(() => {
      for (const ep of [link.a, link.b]) if (!ep.destroyed) ep.emit('close', connId);
    }, 0);
  }

  function deliver(link, from, m) {
    const to = from === link.a ? link.b : link.a;
    const dir = from === link.a ? 'ab' : 'ba';
    const copy = JSON.parse(JSON.stringify(m));
    link.sent[dir].push(copy);
    if (link.held[dir]) {
      link.queue[dir].push(copy);
      return;
    }
    // 信頼配送: 前に送ったものより先には届かない
    const at = Math.max(clock.now() + link.latency, link.lastAt[dir]);
    link.lastAt[dir] = at;
    clock.setTimeout(() => {
      if (link.open && !to.destroyed) to.emit('data', link.id, copy);
    }, at - clock.now());
  }

  const net = {
    peers,
    links,
    createTransport({ id }) {
      const ep = endpoint(id ?? `phone-${++nextPeer}`);
      clock.setTimeout(() => {
        if (ep.destroyed) return;
        if (!signalingUp) {
          ep.emit('signaling', 'disconnected');
          return;
        }
        if (peers.has(ep.id)) {
          ep.emit('signaling', 'unavailable-id');
          return;
        }
        peers.set(ep.id, ep);
        ep.emit('open', ep.id);
        ep.emit('signaling', 'open');
      }, latency);
      const answered = new Set(); // ボードの応答が届いた接続
      const dropped = new Set(); // 開く前に閉じた接続
      return {
        on: ep.on,
        answered: (connId) => answered.has(connId),
        connect(peerId) {
          const connId = `c${++nextConn}`;
          clock.setTimeout(() => {
            const host = peers.get(peerId);
            if (ep.destroyed) return;
            if (!signalingUp) {
              ep.emit('connectError', peerId);
              return;
            }
            if (!host || host.destroyed) {
              // 本物の 0.peerjs.com は、返してから2秒ほどのあいだは、同じ相手を呼んだ誰にも何も返さない（docs/decisions/015）
              if (clock.now() - (saidGone.get(peerId) ?? -Infinity) < GONE_QUIET_MS) return;
              saidGone.set(peerId, clock.now());
              ep.emit('connectError', peerId);
              return;
            }
            answered.add(connId);
            const link = {
              id: connId, a: ep, b: host, open: true, latency,
              held: { ab: false, ba: false }, queue: { ab: [], ba: [] }, lastAt: { ab: 0, ba: 0 }, sent: { ab: [], ba: [] },
            };
            const openLink = () => {
              if (ep.destroyed || host.destroyed || dropped.has(connId)) return;
              links.set(connId, link);
              host.emit('connection', connId);
              ep.emit('connection', connId);
            };
            if (openDelay) clock.setTimeout(openLink, openDelay);
            else openLink();
          }, latency * 2);
          return connId;
        },
        send(connId, m) {
          const link = links.get(connId);
          if (!link || !link.open || ep.destroyed) return false;
          deliver(link, ep, m);
          return true;
        },
        close(connId) {
          dropped.add(connId);
          closeLink(connId);
        },
        destroy() {
          ep.destroyed = true;
          if (peers.get(ep.id) === ep) peers.delete(ep.id);
          for (const [connId, link] of links) if (link.a === ep || link.b === ep) closeLink(connId);
        },
      };
    },
    // 子機 → 親機（ab）か親機 → 子機（ba）の向きを止める・流す
    hold(connId, dir = 'ab') {
      links.get(connId).held[dir] = true;
    },
    release(connId, dir = 'ab') {
      const link = links.get(connId);
      if (!link) return;
      link.held[dir] = false;
      const q = link.queue[dir];
      link.queue[dir] = [];
      for (const m of q) deliver(link, dir === 'ab' ? link.a : link.b, m);
    },
    // 同じものをもう一度届ける（重複の再現）
    duplicateLast(connId, dir = 'ab') {
      const link = links.get(connId);
      const last = link.sent[dir].at(-1);
      deliver(link, dir === 'ab' ? link.a : link.b, last);
    },
    // 何も知らせずに道を切る（電波が消えた）。どちらにも close は来ない
    blackhole(connId) {
      const link = links.get(connId);
      link.open = false;
    },
    cut(connId) {
      closeLink(connId);
    },
    // シグナリングがつなぎ直った（PeerJS は reconnect の成功でも open を出す）
    resignal() {
      for (const ep of peers.values()) if (!ep.destroyed) ep.emit('open', ep.id);
    },
    setOpenDelay(ms) {
      openDelay = ms;
    },
    setSignaling(up) {
      signalingUp = up;
    },
    linkOf(peerId) {
      return [...links.values()].filter((l) => l.a.id === peerId || l.b.id === peerId);
    },
  };
  return net;
}
