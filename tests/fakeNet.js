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

export function createNet(clock, { latency = 5 } = {}) {
  const peers = new Map(); // peerId -> endpoint
  const links = new Map(); // connId -> link
  let nextConn = 0;
  let nextPeer = 0;
  let signalingUp = true;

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
      return {
        on: ep.on,
        connect(peerId) {
          const connId = `c${++nextConn}`;
          clock.setTimeout(() => {
            const host = peers.get(peerId);
            if (ep.destroyed) return;
            if (!host || host.destroyed || !signalingUp) {
              ep.emit('connectError', peerId);
              return;
            }
            const link = {
              id: connId, a: ep, b: host, open: true, latency,
              held: { ab: false, ba: false }, queue: { ab: [], ba: [] }, lastAt: { ab: 0, ba: 0 }, sent: { ab: [], ba: [] },
            };
            links.set(connId, link);
            host.emit('connection', connId);
            ep.emit('connection', connId);
          }, latency * 2);
          return connId;
        },
        send(connId, m) {
          const link = links.get(connId);
          if (!link || !link.open || ep.destroyed) return false;
          deliver(link, ep, m);
          return true;
        },
        close: (connId) => closeLink(connId),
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
    setSignaling(up) {
      signalingUp = up;
    },
    linkOf(peerId) {
      return [...links.values()].filter((l) => l.a.id === peerId || l.b.id === peerId);
    },
  };
  return net;
}
