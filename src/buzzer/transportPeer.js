// PeerJS だけを触る薄い層（docs/design-buzzer.md「transport」）
// 公開するのは open（作った時点で始まる）・connect・answered・send・close・destroy・getStats と、
// open / signaling / connection / data / close / connectError のイベントだけ
import { Peer } from 'peerjs';
import { ICE_SERVERS } from './protocol.js';
import { currentRelay, loadRelay } from './ice.js';

const RECONNECT_MAX_MS = 10000;
const RELAY_REFRESH_MS = 10 * 60 * 1000;

// 中継の入場券があれば全員を中継経由にする（届く遅れを全員でそろえる）。無ければ直接つなぐ
function iceConfig() {
  const relay = currentRelay();
  return relay ? { iceServers: relay, iceTransportPolicy: 'relay' } : { iceServers: ICE_SERVERS };
}

export function createPeerTransport({ id = null } = {}) {
  const handlers = {};
  const conns = new Map(); // connId -> DataConnection
  let destroyed = false;
  let reconnectTimer = null;
  let reconnectTries = 0;
  let opened = false;

  const emit = (ev, ...args) => {
    if (!destroyed) for (const fn of handlers[ev] ?? []) fn(...args);
  };

  const options = { config: iceConfig(), debug: 0 };
  const peer = id ? new Peer(id, options) : new Peer(options);
  // 入場券には期限があるので、ときどき取り直して次の接続から使う（PeerJS は接続ごとに options.config を読む）
  const refreshTimer = setInterval(() => {
    loadRelay().then(() => {
      if (!destroyed) peer.options.config = iceConfig();
    });
  }, RELAY_REFRESH_MS);

  // シグナリングが切れても Peer は destroy しない（destroy はデータ接続も閉じる）。間隔を空けてつなぎ直す
  function scheduleReconnect() {
    if (destroyed || reconnectTimer != null) return;
    const delay = Math.min(RECONNECT_MAX_MS, 1000 * 2 ** reconnectTries) + Math.random() * 1000;
    reconnectTries++;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (destroyed || peer.destroyed || !peer.disconnected) return;
      try {
        peer.reconnect();
      } catch {
        scheduleReconnect();
      }
    }, delay);
  }

  function watch(conn) {
    const connId = conn.connectionId;
    conns.set(connId, conn);
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      conns.delete(connId);
      emit('close', connId);
    };
    conn.on('open', () => {
      // 直結が切れた（failed）ときは close が来ないことがあるので、自分で閉じる
      const pc = conn.peerConnection;
      pc?.addEventListener('iceconnectionstatechange', () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          conn.close();
          finish();
        }
      });
      emit('connection', connId);
    });
    conn.on('data', (data) => emit('data', connId, data));
    conn.on('close', finish);
    conn.on('error', () => {
      conn.close();
      finish();
    });
    return connId;
  }

  peer.on('open', (peerId) => {
    opened = true;
    reconnectTries = 0;
    emit('open', peerId);
    emit('signaling', 'open');
  });
  peer.on('connection', (conn) => watch(conn));
  peer.on('disconnected', () => {
    emit('signaling', 'disconnected');
    scheduleReconnect();
  });
  peer.on('error', (err) => {
    switch (err?.type) {
      case 'unavailable-id':
        // つなぎ直しの最中に前の自分の ID が残っていた場合は、データ接続を残したまま待つ
        if (opened) {
          emit('signaling', 'disconnected');
          scheduleReconnect();
        } else {
          emit('signaling', 'unavailable-id');
        }
        break;
      case 'peer-unavailable':
        emit('connectError');
        break;
      case 'network':
      case 'socket-error':
      case 'socket-closed':
      case 'server-error':
        emit('signaling', 'disconnected');
        if (peer.disconnected && !peer.destroyed) scheduleReconnect();
        break;
      default:
        break;
    }
  });

  return {
    on(ev, fn) {
      (handlers[ev] ??= []).push(fn);
    },
    connect(peerId) {
      peer.options.config = iceConfig();
      const conn = peer.connect(peerId, { reliable: true, serialization: 'json' });
      if (!conn) {
        // シグナリングが切れていると作れない。少し待って失敗として知らせる
        setTimeout(() => emit('connectError'), 0);
        return null;
      }
      return watch(conn);
    },
    // 相手の応答（ANSWER）が届いているか。届いていれば相手は居て、道が開くのを待っている
    answered: (connId) => conns.get(connId)?.peerConnection?.remoteDescription != null,
    send(connId, msg) {
      const conn = conns.get(connId);
      if (!conn?.open) return false;
      try {
        conn.send(msg);
        return true;
      } catch {
        return false;
      }
    },
    close(connId) {
      const conn = conns.get(connId);
      // 開く前に閉じると PeerJS は close を出さないので、ここで外す
      conns.delete(connId);
      conn?.close();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (reconnectTimer != null) clearTimeout(reconnectTimer);
      clearInterval(refreshTimer);
      peer.destroy();
    },
    // 直結の候補の種類（host / srflx / relay）。接続テストの詳細に出す
    async getStats(connId) {
      const pc = conns.get(connId)?.peerConnection;
      if (!pc) return null;
      const stats = await pc.getStats();
      let pair = null;
      stats.forEach((r) => {
        if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId);
      });
      if (!pair) stats.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
      if (!pair) return null;
      const local = stats.get(pair.localCandidateId);
      const remote = stats.get(pair.remoteCandidateId);
      return {
        local: local?.candidateType ?? null,
        remote: remote?.candidateType ?? null,
        rtt: pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
      };
    },
  };
}
