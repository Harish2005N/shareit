import { validateFileMeta } from '../utils/fileRules.js';

const CHUNK = 16 * 1024; // safe cross-browser SCTP message size
const READ_BLOCK = 256 * 1024;
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;
const CONNECT_TIMEOUT = 15000;
const ACCEPT_TIMEOUT = 90000;
const DONE_TIMEOUT = 30000;

/**
 * Direct device-to-device transfers over WebRTC data channels.
 * Socket.IO is used only for signalling and small status messages; file bytes never touch the server
 * unless the direct path fails and the temporary cloud fallback is used.
 */
export class TransferManager {
  constructor({ socket, getIceServers, getMaxBytes, getAutoAccept, cloudUpload, onUpdate }) {
    Object.assign(this, { socket, getIceServers, getMaxBytes, getAutoAccept, cloudUpload, onUpdate });
    this.transfers = new Map();
    this.peers = new Map(); // id -> { pc, pending: [], timers: [] }
    this.files = new Map(); // id -> File (sender side)
    this.aborts = new Map(); // id -> AbortController (cloud upload)
    this.handlers = {
      'transfer:offer': (m) => this._onOffer(m),
      'transfer:accept': (m) => this._onAccept(m),
      'transfer:reject': (m) => this._onReject(m),
      'transfer:cancel': (m) => this._onCancel(m),
      'transfer:complete': (m) => this._onComplete(m),
      'transfer:fallback': (m) => this._onFallbackNotice(m),
      'rtc:signal': (m) => this._onSignal(m),
    };
  }

  attach() {
    Object.entries(this.handlers).forEach(([e, h]) => this.socket.on(e, h));
  }

  detach() {
    Object.entries(this.handlers).forEach(([e, h]) => this.socket.off(e, h));
    [...this.peers.keys()].forEach((id) => this._closePeer(id));
    this.transfers.forEach((t) => t.blobUrl && URL.revokeObjectURL(t.blobUrl));
  }

  list() {
    return [...this.transfers.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  _set(id, patch) {
    const cur = this.transfers.get(id) || { id };
    this.transfers.set(id, { ...cur, ...patch });
    this.onUpdate(this.list());
  }

  _emit(event, toDeviceId, transferId, data) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, error: 'TIMEOUT' }), 8000);
      this.socket.emit(event, { toDeviceId, transferId, data }, (res) => {
        clearTimeout(timer);
        resolve(res || { ok: false });
      });
    });
  }

  _active(id) {
    const t = this.transfers.get(id);
    return t && !['done', 'failed', 'cancelled', 'rejected', 'cloud'].includes(t.status);
  }

  // ---------- sender ----------
  async send(file, toDeviceId) {
    const id = crypto.randomUUID();
    this.files.set(id, file);
    this._set(id, {
      id, direction: 'send', name: file.name, size: file.size, mime: file.type,
      peerDeviceId: toDeviceId, status: 'waiting', progress: 0, via: 'direct', createdAt: Date.now(),
    });
    const res = await this._emit('transfer:offer', toDeviceId, id, { name: file.name, size: file.size, mime: file.type });
    if (!this._active(id)) return id;
    if (!res.ok) {
      this._fallback(id, res.error === 'DEVICE_OFFLINE' ? 'Device is offline' : 'Could not reach the device');
      return id;
    }
    this._timer(id, setTimeout(() => this._active(id) && this.transfers.get(id).status === 'waiting' && this._failNow(id, 'Not accepted in time'), ACCEPT_TIMEOUT));
    return id;
  }

  async _onAccept({ fromDeviceId, transferId: id }) {
    const t = this.transfers.get(id);
    if (!t || t.direction !== 'send' || t.peerDeviceId !== fromDeviceId || t.status !== 'waiting') return;
    this._set(id, { status: 'connecting' });
    try {
      const peer = this._makePeer(id, fromDeviceId);
      const dc = peer.pc.createDataChannel('file', { ordered: true });
      dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = LOW_WATER;
      dc.onopen = () => this._pump(id, dc).catch((e) => this._fail(id, e.message || 'Transfer interrupted'));
      dc.onclose = () => {
        if (this._active(id) && this.transfers.get(id).status === 'transferring') this._fail(id, 'Connection lost');
      };
      this._timer(id, setTimeout(() => this._active(id) && this.transfers.get(id).status === 'connecting' && this._fail(id, 'Direct connection timed out'), CONNECT_TIMEOUT));
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      await this._emit('rtc:signal', fromDeviceId, id, { sdp: peer.pc.localDescription });
    } catch (e) {
      this._fail(id, e.message || 'Could not start direct connection');
    }
  }

  async _pump(id, dc) {
    const file = this.files.get(id);
    if (!file || !this._active(id)) return;
    dc.send(JSON.stringify({ kind: 'meta', name: file.name, size: file.size, mime: file.type }));
    this._set(id, { status: 'transferring', progress: 0 });
    let offset = 0;
    let lastUi = 0;
    while (offset < file.size) {
      if (!this._active(id)) return;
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
      if (now - lastUi > 150) {
        lastUi = now;
        this._set(id, { progress: Math.round((offset / file.size) * 100) });
      }
    }
    dc.send(JSON.stringify({ kind: 'end' }));
    this._timer(id, setTimeout(() => this._active(id) && this._fail(id, 'Receiver did not confirm'), DONE_TIMEOUT));
  }

  _onComplete({ transferId: id }) {
    const t = this.transfers.get(id);
    if (!t || t.direction !== 'send' || !this._active(id)) return;
    this._set(id, { status: 'done', progress: 100 });
    this._cleanup(id);
  }

  _onReject({ transferId: id }) {
    if (this._active(id)) this._set(id, { status: 'rejected', error: 'Declined by the other device' });
    this._cleanup(id);
  }

  _onCancel({ transferId: id }) {
    if (this._active(id)) this._set(id, { status: 'cancelled', error: 'Cancelled by the other device' });
    this._cleanup(id);
  }

  _onFallbackNotice({ transferId: id }) {
    const t = this.transfers.get(id);
    if (t && t.direction === 'receive' && this._active(id)) {
      this._closePeer(id);
      this._set(id, { status: 'cloud', via: 'cloud', error: null });
    }
  }

  // ---------- receiver ----------
  _onOffer({ fromDeviceId, transferId: id, data }) {
    if (this.transfers.has(id) || !data) return;
    const { name, size, mime } = data;
    const problem = validateFileMeta({ name, mime, size }, this.getMaxBytes());
    if (problem || typeof size !== 'number') {
      this._emit('transfer:reject', fromDeviceId, id);
      return;
    }
    this._set(id, {
      id, direction: 'receive', name, size, mime, peerDeviceId: fromDeviceId,
      status: 'incoming', progress: 0, via: 'direct', createdAt: Date.now(),
    });
    if (this.getAutoAccept()) this.accept(id);
  }

  async accept(id) {
    const t = this.transfers.get(id);
    if (!t || t.direction !== 'receive' || t.status !== 'incoming') return;
    this._set(id, { status: 'connecting' });
    this._timer(id, setTimeout(() => this._active(id) && this.transfers.get(id).status === 'connecting' && this._failNow(id, 'Direct connection timed out'), CONNECT_TIMEOUT + 5000));
    await this._emit('transfer:accept', t.peerDeviceId, id);
  }

  reject(id) {
    const t = this.transfers.get(id);
    if (!t || t.status !== 'incoming') return;
    this._set(id, { status: 'rejected' });
    this._emit('transfer:reject', t.peerDeviceId, id);
  }

  _receiveChannel(id, dc) {
    dc.binaryType = 'arraybuffer';
    const t = this.transfers.get(id);
    const chunks = [];
    let received = 0;
    let lastUi = 0;
    let meta = null;
    dc.onmessage = (ev) => {
      if (!this._active(id)) return;
      if (typeof ev.data === 'string') {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.kind === 'meta') {
          if (m.size !== t.size) return this._failNow(id, 'File size mismatch');
          meta = m;
          this._set(id, { status: 'transferring' });
        } else if (m.kind === 'end') {
          if (!meta || received !== t.size) return this._failNow(id, 'Transfer incomplete');
          const blob = new Blob(chunks, { type: t.mime || 'application/octet-stream' });
          this._set(id, { status: 'done', progress: 100, blobUrl: URL.createObjectURL(blob) });
          this._emit('transfer:complete', t.peerDeviceId, id);
          this._cleanup(id);
        }
        return;
      }
      if (!meta) return;
      received += ev.data.byteLength;
      if (received > t.size) return this._failNow(id, 'Received more data than expected');
      chunks.push(ev.data);
      const now = Date.now();
      if (now - lastUi > 150) {
        lastUi = now;
        this._set(id, { progress: Math.round((received / t.size) * 100) });
      }
    };
    dc.onclose = () => {
      if (this._active(id)) this._failNow(id, 'Connection lost');
    };
  }

  // ---------- signalling ----------
  async _onSignal({ fromDeviceId, transferId: id, data }) {
    const t = this.transfers.get(id);
    if (!t || t.peerDeviceId !== fromDeviceId || !data || !this._active(id)) return;
    try {
      let peer = this.peers.get(id);
      if (data.sdp?.type === 'offer' && t.direction === 'receive') {
        if (t.status !== 'connecting') return;
        peer = this._makePeer(id, fromDeviceId);
        peer.pc.ondatachannel = (ev) => this._receiveChannel(id, ev.channel);
        await peer.pc.setRemoteDescription(data.sdp);
        await this._flush(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        await this._emit('rtc:signal', fromDeviceId, id, { sdp: peer.pc.localDescription });
      } else if (data.sdp?.type === 'answer' && peer && t.direction === 'send') {
        await peer.pc.setRemoteDescription(data.sdp);
        await this._flush(peer);
      } else if (data.candidate && peer) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
        else peer.pending.push(data.candidate);
      }
    } catch (e) {
      this._fail(id, e.message || 'Signalling failed');
    }
  }

  async _flush(peer) {
    for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c).catch(() => {});
  }

  _makePeer(id, peerDeviceId) {
    const pc = new RTCPeerConnection({ iceServers: this.getIceServers() });
    const peer = { pc, pending: [], timers: [] };
    pc.onicecandidate = (e) => e.candidate && this._emit('rtc:signal', peerDeviceId, id, { candidate: e.candidate.toJSON() });
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState) && this._active(id)) this._fail(id, 'Direct connection failed');
    };
    this.peers.set(id, peer);
    return peer;
  }

  _timer(id, handle) {
    if (!this.timerBag) this.timerBag = new Map();
    this.timerBag.set(id, [...(this.timerBag.get(id) || []), handle]);
  }

  _closePeer(id) {
    (this.timerBag?.get(id) || []).forEach(clearTimeout);
    this.timerBag?.delete(id);
    const peer = this.peers.get(id);
    if (peer) {
      try { peer.pc.close(); } catch {}
      this.peers.delete(id);
    }
  }

  _cleanup(id) {
    this._closePeer(id);
    this.files.delete(id);
    this.aborts.delete(id);
  }

  // ---------- failure / fallback ----------
  _fail(id, reason) {
    const t = this.transfers.get(id);
    if (!t || !this._active(id)) return;
    if (t.direction === 'send') this._fallback(id, reason);
    else this._failNow(id, reason);
  }

  _failNow(id, error) {
    if (!this._active(id)) return;
    this._set(id, { status: 'failed', error });
    this._closePeer(id);
  }

  async _fallback(id, reason) {
    const t = this.transfers.get(id);
    const file = this.files.get(id);
    if (!t || !file || !this._active(id)) return;
    this._closePeer(id);
    const controller = new AbortController();
    this.aborts.set(id, controller);
    this._set(id, { status: 'uploading', via: 'cloud', progress: 0, error: null, note: `${reason}. Using temporary cloud fallback…` });
    this._emit('transfer:fallback', t.peerDeviceId, id);
    try {
      await this.cloudUpload(file, t.peerDeviceId, (p) => this._set(id, { progress: p }), controller.signal);
      this._set(id, { status: 'cloud', progress: 100, note: 'Uploaded to temporary storage. It is deleted automatically within 5 minutes.' });
    } catch (e) {
      if (controller.signal.aborted) return;
      this._set(id, { status: 'failed', error: e.userMessage || e.message || 'Cloud fallback failed', note: null });
    } finally {
      this.files.delete(id);
      this.aborts.delete(id);
    }
  }

  cancel(id) {
    const t = this.transfers.get(id);
    if (!t || !this._active(id)) return;
    this.aborts.get(id)?.abort();
    this._set(id, { status: 'cancelled', error: null, note: null });
    this._emit('transfer:cancel', t.peerDeviceId, id);
    this._cleanup(id);
  }

  dismiss(id) {
    const t = this.transfers.get(id);
    if (!t) return;
    if (t.blobUrl) URL.revokeObjectURL(t.blobUrl);
    this._cleanup(id);
    this.transfers.delete(id);
    this.onUpdate(this.list());
  }
}
