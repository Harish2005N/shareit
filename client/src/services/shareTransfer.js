import { io } from 'socket.io-client';
import { API_URL, getToken } from './api.js';

const CHUNK = 16 * 1024;
const RELAY_CHUNK = 48 * 1024; // fits under server's 64 KB maxHttpBufferSize
const RELAY_PIPELINE = 4;
const READ_BLOCK = 256 * 1024;
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;
const CONNECT_TIMEOUT = 5000;

function connectShareSocket(withAuth = false) {
  const base = API_URL ? `${API_URL}/share` : '/share';
  return io(base, {
    auth: withAuth ? { token: getToken() } : {},
    transports: ['websocket', 'polling'],
    reconnection: false,
  });
}

function waitConnected(socket) {
  return new Promise((resolve, reject) => {
    if (socket.connected) return resolve();
    const timer = setTimeout(() => reject(new Error('Could not reach the server. Check your connection.')), 8000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(new Error(err?.message || 'Connection failed'));
    });
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'Server timed out. Please try again.' }), 10_000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res || { ok: false, error: 'No response from server' });
    });
  });
}

function makePeer(iceServers, onIce, onFailed) {
  const pc = new RTCPeerConnection({ iceServers: iceServers || [] });
  const peer = { pc, pending: [] };
  pc.onicecandidate = (e) => e.candidate && onIce(e.candidate.toJSON());
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) onFailed();
  };
  return peer;
}

async function flushIce(peer) {
  for (const c of peer.pending.splice(0)) {
    await peer.pc.addIceCandidate(c).catch(() => {});
  }
}

export function formatShareCode(code = '') {
  const d = String(code).replace(/\D/g, '').slice(0, 6);
  return d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
}

/**
 * Starts a pairless text/link share session.
 * Returns a controller with { code, expiresAt, shareUrl, text, stop() }.
 */
export async function createTextShareSession(text, { onClosed } = {}) {
  const socket = connectShareSocket(true);
  await waitConnected(socket);

  const res = await emitAck(socket, 'share:create', { text });
  if (!res.ok) {
    socket.disconnect();
    throw new Error(res.error || 'Could not generate a share code.');
  }

  const { code, expiresAt } = res;
  let closed = false;

  socket.on('share:relay-chunk', ({ transferId, chunk, eof }) => {
    const r = relays.get(transferId);
    if (!r) return;
    if (eof) {
      relays.delete(transferId);
      if (r.received !== r.fileMeta.size) {
        onFileState?.(r.fileMeta.id, { status: 'failed', error: 'File transfer was incomplete.' });
        return;
      }
      const blob = new Blob(r.chunks, { type: r.fileMeta.mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      blobUrls.set(r.fileMeta.id, url);
      onFileState?.(r.fileMeta.id, { status: 'done', progress: 100, blobUrl: url });
      socket.emit('share:complete', { code, transferId });
      triggerDownload(url, r.fileMeta.name);
      return;
    }
    if (!chunk) return;
    const bytes = chunk instanceof ArrayBuffer ? chunk : new Uint8Array(chunk).buffer;
    r.received += bytes.byteLength;
    if (r.received > r.fileMeta.size) {
      relays.delete(transferId);
      onFileState?.(r.fileMeta.id, { status: 'failed', error: 'Received unexpected data size.' });
      return;
    }
    r.chunks.push(bytes);
    const now = Date.now();
    if (now - r.lastUi > 120) {
      r.lastUi = now;
      onFileState?.(r.fileMeta.id, { status: 'transferring', progress: Math.round((r.received / r.fileMeta.size) * 100) });
    }
  });

  socket.on('share:closed', ({ reason }) => {
    if (closed) return;
    closed = true;
    socket.disconnect();
    onClosed?.(reason || 'expired');
  });

  socket.on('disconnect', () => {
    if (closed) return;
    closed = true;
    onClosed?.('disconnected');
  });

  return {
    code,
    expiresAt,
    shareUrl: `${window.location.origin}/receive?code=${code}`,
    text,
    stop() {
      if (closed) return;
      closed = true;
      socket.emit('share:close', { code });
      socket.disconnect();
    },
  };
}

/**
 * Starts a pairless sender session for the given File objects.
 * Returns a controller with { code, expiresAt, shareUrl, files, stop() }.
 */
export async function createShareSession(fileList, { onTransferUpdate, onReceiverCount, onClosed }) {
  const files = Array.from(fileList).map((file) => ({
    id: crypto.randomUUID(),
    file,
    meta: {
      id: '',
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
    },
  }));
  files.forEach((entry) => {
    entry.meta.id = entry.id;
  });
  const fileMap = new Map(files.map((e) => [e.id, e.file]));

  const socket = connectShareSocket(true);
  await waitConnected(socket);

  const res = await emitAck(socket, 'share:create', { files: files.map((e) => e.meta) });
  if (!res.ok) {
    socket.disconnect();
    throw new Error(res.error || 'Could not generate a share code.');
  }

  const { code, expiresAt, iceServers } = res;
  const receivers = new Set();
  const peers = new Map(); // transferId -> { pc, pending, receiverSocketId, timer }
  const transfers = new Map(); // transferId -> { id, fileId, name, size, progress, status, error }
  let closed = false;

  const pushTransfers = () => onTransferUpdate?.([...transfers.values()].sort((a, b) => b.createdAt - a.createdAt));
  const setTransfer = (id, patch) => {
    const cur = transfers.get(id) || { id };
    transfers.set(id, { ...cur, ...patch });
    pushTransfers();
  };

  const closePeer = (transferId) => {
    const p = peers.get(transferId);
    if (!p) return;
    clearTimeout(p.timer);
    try {
      p.pc.close();
    } catch {}
    peers.delete(transferId);
  };

  const pump = async (transferId, dc, file) => {
    dc.send(JSON.stringify({ kind: 'meta', name: file.name, size: file.size, mime: file.type || 'application/octet-stream' }));
    setTransfer(transferId, { status: 'transferring', progress: 0 });
    let offset = 0;
    let lastUi = 0;
    while (offset < file.size) {
      if (closed || !peers.has(transferId)) return;
      const block = await file.slice(offset, offset + READ_BLOCK).arrayBuffer();
      for (let p = 0; p < block.byteLength; p += CHUNK) {
        if (dc.readyState !== 'open') throw new Error('Connection lost');
        if (dc.bufferedAmount > HIGH_WATER) {
          await new Promise((resolve) => {
            dc.onbufferedamountlow = () => {
              dc.onbufferedamountlow = null;
              resolve();
            };
          });
        }
        dc.send(block.slice(p, p + CHUNK));
      }
      offset += block.byteLength;
      const now = Date.now();
      if (now - lastUi > 120) {
        lastUi = now;
        setTransfer(transferId, { progress: Math.round((offset / file.size) * 100) });
      }
    }
    dc.send(JSON.stringify({ kind: 'end' }));
    setTransfer(transferId, { progress: 100, status: 'awaiting' });
  };

  socket.on('share:receiver-joined', ({ receiverSocketId }) => {
    receivers.add(receiverSocketId);
    onReceiverCount?.(receivers.size);
  });

  socket.on('share:receiver-left', ({ receiverSocketId }) => {
    receivers.delete(receiverSocketId);
    onReceiverCount?.(receivers.size);
  });

  socket.on('share:request-file', async ({ fileId, transferId, receiverSocketId }) => {
    const file = fileMap.get(fileId);
    if (!file || peers.has(transferId) || closed) return;
    setTransfer(transferId, {
      id: transferId,
      fileId,
      name: file.name,
      size: file.size,
      progress: 0,
      status: 'connecting',
      error: null,
      createdAt: Date.now(),
    });
    const peer = makePeer(
      iceServers,
      (candidate) => socket.emit('share:signal', { code, transferId, toSocketId: receiverSocketId, data: { candidate } }),
      () => {
        const cur = transfers.get(transferId);
        if (cur && !['done', 'cancelled'].includes(cur.status)) {
          setTransfer(transferId, { status: 'failed', error: 'Direct connection failed. If on different networks, try TURN or same Wi-Fi.' });
        }
        closePeer(transferId);
      },
    );
    peer.receiverSocketId = receiverSocketId;
    peer.timer = setTimeout(() => {
      const cur = transfers.get(transferId);
      if (cur && cur.status === 'connecting') {
        setTransfer(transferId, { status: 'failed', error: 'Connection timed out.' });
        closePeer(transferId);
      }
    }, CONNECT_TIMEOUT);
    peers.set(transferId, peer);

    try {
      const dc = peer.pc.createDataChannel('file', { ordered: true });
      dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = LOW_WATER;
      dc.onopen = () => {
        clearTimeout(peer.timer);
        pump(transferId, dc, file).catch((err) => {
          setTransfer(transferId, { status: 'failed', error: err.message || 'Transfer interrupted' });
          closePeer(transferId);
        });
      };
      dc.onclose = () => {
        const cur = transfers.get(transferId);
        if (cur && cur.status === 'transferring') {
          setTransfer(transferId, { status: 'failed', error: 'Receiver disconnected' });
        }
        closePeer(transferId);
      };
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      socket.emit('share:signal', { code, transferId, toSocketId: receiverSocketId, data: { sdp: peer.pc.localDescription } });
    } catch (err) {
      setTransfer(transferId, { status: 'failed', error: err.message || 'Could not start transfer' });
      closePeer(transferId);
    }
  });

  // Fallback: stream file in 48 KB pipelined chunks over Socket.IO if direct WebRTC failed.
  socket.on('share:relay-start', async ({ fileId, transferId, receiverSocketId }) => {
    const file = fileMap.get(fileId);
    if (!file || closed) return;
    closePeer(transferId);
    setTransfer(transferId, {
      id: transferId,
      fileId,
      name: file.name,
      size: file.size,
      progress: 0,
      status: 'transferring',
      error: null,
      createdAt: Date.now(),
    });
    try {
      let offset = 0;
      let lastUi = 0;
      const inFlight = new Set();
      while (offset < file.size) {
        if (closed) return;
        const buf = await file.slice(offset, offset + RELAY_CHUNK).arrayBuffer();
        offset += buf.byteLength;
        const p = emitAck(socket, 'share:relay-chunk', {
          code,
          transferId,
          toSocketId: receiverSocketId,
          chunk: buf,
          eof: false,
        }).then((ack) => {
          inFlight.delete(p);
          if (!ack.ok) throw new Error('Relay interrupted');
        });
        inFlight.add(p);
        if (inFlight.size >= RELAY_PIPELINE) await Promise.race(inFlight);
        const now = Date.now();
        if (now - lastUi > 120) {
          lastUi = now;
          setTransfer(transferId, { progress: Math.round((offset / file.size) * 100) });
        }
      }
      await Promise.all(inFlight);
      await emitAck(socket, 'share:relay-chunk', { code, transferId, toSocketId: receiverSocketId, eof: true });
      setTransfer(transferId, { progress: 100, status: 'awaiting' });
    } catch (err) {
      setTransfer(transferId, { status: 'failed', error: err.message || 'Transfer interrupted' });
    }
  });

  socket.on('share:signal', async ({ transferId, fromSocketId, data }) => {
    const peer = peers.get(transferId);
    if (!peer || peer.receiverSocketId !== fromSocketId || !data) return;
    try {
      if (data.sdp?.type === 'answer') {
        await peer.pc.setRemoteDescription(data.sdp);
        await flushIce(peer);
      } else if (data.candidate) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
        else peer.pending.push(data.candidate);
      }
    } catch {}
  });

  socket.on('share:complete', ({ transferId }) => {
    if (transfers.has(transferId)) {
      setTransfer(transferId, { status: 'done', progress: 100 });
      closePeer(transferId);
    }
  });

  socket.on('share:cancel', ({ transferId }) => {
    if (transfers.has(transferId)) {
      setTransfer(transferId, { status: 'cancelled' });
      closePeer(transferId);
    }
  });

  socket.on('share:relay-chunk', ({ transferId, chunk, eof }) => {
    const r = relays.get(transferId);
    if (!r) return;
    if (eof) {
      relays.delete(transferId);
      if (r.received !== r.fileMeta.size) {
        onFileState?.(r.fileMeta.id, { status: 'failed', error: 'File transfer was incomplete.' });
        return;
      }
      const blob = new Blob(r.chunks, { type: r.fileMeta.mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      blobUrls.set(r.fileMeta.id, url);
      onFileState?.(r.fileMeta.id, { status: 'done', progress: 100, blobUrl: url });
      socket.emit('share:complete', { code, transferId });
      triggerDownload(url, r.fileMeta.name);
      return;
    }
    if (!chunk) return;
    const bytes = chunk instanceof ArrayBuffer ? chunk : new Uint8Array(chunk).buffer;
    r.received += bytes.byteLength;
    if (r.received > r.fileMeta.size) {
      relays.delete(transferId);
      onFileState?.(r.fileMeta.id, { status: 'failed', error: 'Received unexpected data size.' });
      return;
    }
    r.chunks.push(bytes);
    const now = Date.now();
    if (now - r.lastUi > 120) {
      r.lastUi = now;
      onFileState?.(r.fileMeta.id, { status: 'transferring', progress: Math.round((r.received / r.fileMeta.size) * 100) });
    }
  });

  socket.on('share:closed', ({ reason }) => {
    if (closed) return;
    closed = true;
    [...peers.keys()].forEach(closePeer);
    socket.disconnect();
    onClosed?.(reason || 'expired');
  });

  socket.on('disconnect', () => {
    if (closed) return;
    closed = true;
    [...peers.keys()].forEach(closePeer);
    onClosed?.('disconnected');
  });

  const shareUrl = `${window.location.origin}/receive?code=${code}`;

  return {
    code,
    expiresAt,
    shareUrl,
    files: files.map((e) => e.meta),
    stop() {
      if (closed) return;
      closed = true;
      socket.emit('share:close', { code });
      [...peers.keys()].forEach(closePeer);
      socket.disconnect();
    },
  };
}

function triggerDownload(blobUrl, fileName) {
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Joins a sender's share session using a 6-digit code (no login or pairing required).
 */
export async function joinShareSession(rawCode, { onFileState, onClosed }) {
  const cleanCode = String(rawCode).replace(/\D/g, '');
  if (cleanCode.length !== 6) throw new Error('Enter a 6-digit code.');

  const socket = connectShareSocket(false);
  await waitConnected(socket);

  const res = await emitAck(socket, 'share:join', { code: cleanCode });
  if (!res.ok) {
    socket.disconnect();
    throw new Error(res.error || 'Invalid or expired code.');
  }

  const { code, kind = 'files', senderName, files = [], text = '', contentType = 'text', expiresAt, iceServers } = res;
  const peers = new Map(); // transferId -> { pc, pending, fileId, timer }
  const relays = new Map(); // transferId -> { fileMeta, chunks, received, lastUi }
  const blobUrls = new Map(); // fileId -> objectURL
  let closed = false;

  const closePeer = (transferId) => {
    const p = peers.get(transferId);
    if (!p) return;
    clearTimeout(p.timer);
    try {
      p.pc.close();
    } catch {}
    peers.delete(transferId);
  };

  socket.on('share:signal', async ({ transferId, data }) => {
    const peer = peers.get(transferId);
    if (!peer || !data) return;
    try {
      if (data.sdp?.type === 'offer') {
        await peer.pc.setRemoteDescription(data.sdp);
        await flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        socket.emit('share:signal', { code, transferId, data: { sdp: peer.pc.localDescription } });
      } else if (data.candidate) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
        else peer.pending.push(data.candidate);
      }
    } catch (err) {
      onFileState?.(peer.fileId, { status: 'failed', error: err.message || 'Signalling failed' });
      closePeer(transferId);
    }
  });

  socket.on('share:cancel', ({ transferId }) => {
    const peer = peers.get(transferId);
    if (peer) {
      onFileState?.(peer.fileId, { status: 'failed', error: 'Sender cancelled the transfer.' });
      closePeer(transferId);
    }
  });

  socket.on('share:relay-chunk', ({ transferId, chunk, eof }) => {
    const r = relays.get(transferId);
    if (!r) return;
    if (eof) {
      relays.delete(transferId);
      if (r.received !== r.fileMeta.size) {
        onFileState?.(r.fileMeta.id, { status: 'failed', error: 'File transfer was incomplete.' });
        return;
      }
      const blob = new Blob(r.chunks, { type: r.fileMeta.mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      blobUrls.set(r.fileMeta.id, url);
      onFileState?.(r.fileMeta.id, { status: 'done', progress: 100, blobUrl: url });
      socket.emit('share:complete', { code, transferId });
      triggerDownload(url, r.fileMeta.name);
      return;
    }
    if (!chunk) return;
    const bytes = chunk instanceof ArrayBuffer ? chunk : new Uint8Array(chunk).buffer;
    r.received += bytes.byteLength;
    if (r.received > r.fileMeta.size) {
      relays.delete(transferId);
      onFileState?.(r.fileMeta.id, { status: 'failed', error: 'Received unexpected data size.' });
      return;
    }
    r.chunks.push(bytes);
    const now = Date.now();
    if (now - r.lastUi > 120) {
      r.lastUi = now;
      onFileState?.(r.fileMeta.id, { status: 'transferring', progress: Math.round((r.received / r.fileMeta.size) * 100) });
    }
  });

  socket.on('share:closed', ({ reason }) => {
    closed = true;
    [...peers.keys()].forEach(closePeer);
    socket.disconnect();
    onClosed?.(reason || 'closed');
  });

  socket.on('disconnect', () => {
    if (closed) return;
    closed = true;
    [...peers.keys()].forEach(closePeer);
    onClosed?.('sender_left');
  });

  const downloadFile = async (fileMeta) => {
    if (closed) return;
    const existingUrl = blobUrls.get(fileMeta.id);
    if (existingUrl) {
      triggerDownload(existingUrl, fileMeta.name);
      return;
    }
    const transferId = crypto.randomUUID();
    onFileState?.(fileMeta.id, { status: 'connecting', progress: 0, error: null });

    const startRelayFallback = async () => {
      if (closed || relays.has(transferId)) return;
      closePeer(transferId);
      relays.set(transferId, { fileMeta, chunks: [], received: 0, lastUi: 0 });
      onFileState?.(fileMeta.id, { status: 'transferring', progress: 0, error: null });
      const ack = await emitAck(socket, 'share:relay-start', { code, fileId: fileMeta.id, transferId });
      if (!ack.ok) {
        relays.delete(transferId);
        onFileState?.(fileMeta.id, { status: 'failed', error: ack.error === 'EXPIRED' ? 'Share code expired.' : 'Could not transfer file.' });
      }
    };

    const peer = makePeer(
      iceServers,
      (candidate) => socket.emit('share:signal', { code, transferId, data: { candidate } }),
      () => {
        if (peers.has(transferId)) startRelayFallback();
      },
    );
    peer.fileId = fileMeta.id;
    peer.timer = setTimeout(() => {
      if (peers.has(transferId)) startRelayFallback();
    }, CONNECT_TIMEOUT);

    peer.pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      dc.binaryType = 'arraybuffer';
      const chunks = [];
      let received = 0;
      let lastUi = 0;
      let meta = null;
      let finished = false;

      dc.onmessage = (msg) => {
        if (typeof msg.data === 'string') {
          let m;
          try {
            m = JSON.parse(msg.data);
          } catch {
            return;
          }
          if (m.kind === 'meta') {
            clearTimeout(peer.timer);
            meta = m;
            onFileState?.(fileMeta.id, { status: 'transferring', progress: 0 });
          } else if (m.kind === 'end') {
            if (!meta || received !== fileMeta.size) {
              onFileState?.(fileMeta.id, { status: 'failed', error: 'File transfer was incomplete.' });
              closePeer(transferId);
              return;
            }
            finished = true;
            const blob = new Blob(chunks, { type: fileMeta.mime || 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            blobUrls.set(fileMeta.id, url);
            onFileState?.(fileMeta.id, { status: 'done', progress: 100, blobUrl: url });
            socket.emit('share:complete', { code, transferId });
            triggerDownload(url, fileMeta.name);
            closePeer(transferId);
          }
          return;
        }
        if (!meta) return;
        received += msg.data.byteLength;
        if (received > fileMeta.size) {
          onFileState?.(fileMeta.id, { status: 'failed', error: 'Received unexpected data size.' });
          closePeer(transferId);
          return;
        }
        chunks.push(msg.data);
        const now = Date.now();
        if (now - lastUi > 120) {
          lastUi = now;
          onFileState?.(fileMeta.id, { progress: Math.round((received / fileMeta.size) * 100) });
        }
      };

      dc.onclose = () => {
        if (!finished && peers.has(transferId)) {
          onFileState?.(fileMeta.id, { status: 'failed', error: 'Connection lost before transfer finished.' });
          closePeer(transferId);
        }
      };
    };

    peers.set(transferId, peer);
    const ack = await emitAck(socket, 'share:request-file', { code, fileId: fileMeta.id, transferId });
    if (!ack.ok) {
      onFileState?.(fileMeta.id, { status: 'failed', error: ack.error === 'EXPIRED' ? 'Share code expired.' : 'Could not request file.' });
      closePeer(transferId);
    }
  };

  return {
    code,
    kind,
    senderName,
    files,
    text,
    contentType,
    expiresAt,
    downloadFile,
    leave() {
      if (closed) return;
      closed = true;
      [...peers.keys()].forEach(closePeer);
      blobUrls.forEach((url) => URL.revokeObjectURL(url));
      blobUrls.clear();
      socket.disconnect();
    },
  };
}
