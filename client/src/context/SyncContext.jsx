import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import api from '../services/api.js';
import { createSocket } from '../services/socket.js';
import { TransferManager } from '../services/transferManager.js';
import { detectDeviceInfo } from '../utils/device.js';
import { validateFileMeta } from '../utils/fileRules.js';
import { errMsg } from '../utils/format.js';
import { getToken } from '../services/api.js';
import { useAuth } from './AuthContext.jsx';
import { useToast } from './ToastContext.jsx';

const SyncContext = createContext(null);
export const useSync = () => useContext(SyncContext);

const DEFAULT_CONFIG = { iceServers: [], maxFileSizeBytes: 100 * 1048576, fileTtlSeconds: 300, storageAvailable: false, clipboardRetentionDays: 7 };
const AUTO_ACCEPT_KEY = 'syncdrop_auto_accept';

export function SyncProvider({ children }) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [bootstrapError, setBootstrapError] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [connected, setConnected] = useState(false);
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [self, setSelf] = useState(null);
  const [devices, setDevices] = useState([]);
  const [clips, setClips] = useState([]);
  const [cloudFiles, setCloudFiles] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [activity, setActivity] = useState([]);
  const [targetDeviceId, setTargetDeviceId] = useState('');
  const [autoAccept, setAutoAcceptState] = useState(() => localStorage.getItem(AUTO_ACCEPT_KEY) === 'true');

  const socketRef = useRef(null);
  const managerRef = useRef(null);
  const configRef = useRef(config);
  const autoAcceptRef = useRef(autoAccept);
  const selfRef = useRef(null);
  configRef.current = config;
  autoAcceptRef.current = autoAccept;
  selfRef.current = self;

  const log = useCallback((text, kind = 'info') => {
    setActivity((a) => [{ id: crypto.randomUUID(), text, kind, at: Date.now() }, ...a].slice(0, 30));
  }, []);

  const setAutoAccept = (v) => {
    setAutoAcceptState(v);
    localStorage.setItem(AUTO_ACCEPT_KEY, String(v));
  };

  const deviceName = useCallback((id) => devices.find((d) => d.id === id)?.deviceName || 'Unknown device', [devices]);

  const loadClips = useCallback(async (q = '') => {
    const { data } = await api.get('/clipboard', { params: { q: q || undefined, limit: 100 } });
    setClips(data.clips);
    return data.clips;
  }, []);

  const loadDevices = useCallback(async () => {
    const { data } = await api.get('/devices');
    setDevices(data.devices);
  }, []);

  const retryBootstrap = useCallback(() => {
    setBootstrapError('');
    setRetryCount((c) => c + 1);
  }, []);

  // ---- bootstrap: register this device, load data, open socket ----
  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    let socket;
    setBootstrapError('');

    (async () => {
      try {
        const [{ data: dev }, { data: cfg }] = await Promise.all([api.post('/devices', detectDeviceInfo()), api.get('/config')]);
        if (cancelled) return;
        setSelf(dev.device);
        setConfig(cfg);
        configRef.current = cfg;
        const [devs, clipRes, files] = await Promise.all([api.get('/devices'), api.get('/clipboard', { params: { limit: 100 } }), api.get('/files/active')]);
        if (cancelled) return;
        setDevices(devs.data.devices);
        setClips(clipRes.data.clips);
        setCloudFiles(files.data.files);

        socket = createSocket(getToken(), dev.device.id);
        socketRef.current = socket;

        const manager = new TransferManager({
          socket,
          getIceServers: () => configRef.current.iceServers,
          getMaxBytes: () => configRef.current.maxFileSizeBytes,
          getAutoAccept: () => autoAcceptRef.current,
          onUpdate: setTransfers,
          cloudUpload: async (file, receiverDeviceId, onProgress, signal) => {
            if (!configRef.current.storageAvailable) {
              const e = new Error('Cloud fallback is not available on this server');
              e.userMessage = 'Direct transfer failed and the temporary cloud fallback is not configured on this server.';
              throw e;
            }
            const form = new FormData();
            form.append('senderDeviceId', selfRef.current.id);
            form.append('receiverDeviceId', receiverDeviceId);
            form.append('file', file);
            try {
              await api.post('/files/upload', form, {
                signal,
                timeout: 0,
                onUploadProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
              });
            } catch (err) {
              err.userMessage = errMsg(err, 'Cloud upload failed');
              throw err;
            }
          },
        });
        managerRef.current = manager;
        manager.attach();

        socket.on('connect', () => setConnected(true));
        socket.on('disconnect', () => setConnected(false));
        socket.on('connect_error', (e) => {
          setConnected(false);
          if (e.message === 'UNAUTHORIZED') logout();
        });
        socket.on('device:status', ({ deviceId, connectionStatus, lastActive }) =>
          setDevices((d) => d.map((x) => (x.id === deviceId ? { ...x, connectionStatus, lastActive } : x))),
        );
        socket.on('device:added', (d) => {
          setDevices((list) => (list.some((x) => x.id === d.id) ? list.map((x) => (x.id === d.id ? d : x)) : [...list, d]));
          log(`Device added: ${d.deviceName}`, 'device');
        });
        socket.on('device:removed', ({ deviceId }) => setDevices((d) => d.filter((x) => x.id !== deviceId)));
        socket.on('device:revoked', () => {
          toast.error('This device was removed from your account.');
          logout();
        });
        socket.on('clipboard:new', (c) => {
          setClips((list) => (list.some((x) => x.id === c.id) ? list : [c, ...list]));
          if (c.deviceId !== selfRef.current?.id) log('Clipboard received from another device', 'clipboard');
        });
        socket.on('clipboard:deleted', ({ id }) => setClips((l) => l.filter((x) => x.id !== id)));
        socket.on('file:available', (f) => {
          setCloudFiles((l) => (l.some((x) => x.id === f.id) ? l : [f, ...l]));
          if (f.senderDeviceId !== selfRef.current?.id) {
            toast.info(`${f.fileName} is ready to download (temporary, expires in 5 min)`);
            log(`File available via cloud fallback: ${f.fileName}`, 'file');
          }
        });
        socket.on('file:downloaded', ({ id }) => setCloudFiles((l) => l.map((f) => (f.id === id ? { ...f, transferStatus: 'downloaded' } : f))));
        socket.on('file:expired', ({ id }) => setCloudFiles((l) => l.filter((f) => f.id !== id)));
        socket.on('transfer:offer', ({ data, fromDeviceId }) => {
          log(`Incoming file: ${data?.name}`, 'file');
          toast.info(`Incoming file "${data?.name}" from another device`);
          void fromDeviceId;
        });
        setReady(true);
      } catch (err) {
        if (!cancelled) {
          const msg = errMsg(err, 'Could not connect to SyncDrop');
          setBootstrapError(msg);
          toast.error(msg);
        }
      }
    })();

    return () => {
      cancelled = true;
      managerRef.current?.detach();
      socket?.disconnect();
      socketRef.current = null;
      managerRef.current = null;
      setReady(false);
      setConnected(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, retryCount]);

  // Cloud copies are removed server-side after 5 minutes; hide them locally the moment they expire.
  useEffect(() => {
    const t = setInterval(() => setCloudFiles((l) => l.filter((f) => new Date(f.expiresAt).getTime() > Date.now())), 1000);
    return () => clearInterval(t);
  }, []);

  // Choose a sensible default target when exactly one other device exists.
  const otherDevices = useMemo(() => devices.filter((d) => d.id !== self?.id), [devices, self]);
  useEffect(() => {
    if (!otherDevices.some((d) => d.id === targetDeviceId)) setTargetDeviceId(otherDevices[0]?.id || '');
  }, [otherDevices, targetDeviceId]);

  // ---- actions ----
  const shareClip = useCallback(
    async (content) => {
      const text = content.trim();
      if (!text) return;
      try {
        await api.post('/clipboard', { deviceId: self.id, content: text });
        log('Shared to clipboard', 'clipboard');
      } catch (err) {
        toast.error(errMsg(err, 'Could not share text'));
        throw err;
      }
    },
    [self, toast, log],
  );

  const deleteClip = useCallback(
    async (id) => {
      try {
        await api.delete(`/clipboard/${id}`);
        setClips((l) => l.filter((c) => c.id !== id));
      } catch (err) {
        toast.error(errMsg(err));
      }
    },
    [toast],
  );

  const sendFiles = useCallback(
    async (fileList, toDeviceId = targetDeviceId) => {
      if (!toDeviceId) return toast.error('Pair or add another device first, then choose where to send.');
      for (const file of Array.from(fileList)) {
        const problem = validateFileMeta({ name: file.name, mime: file.type, size: file.size }, configRef.current.maxFileSizeBytes);
        if (problem) {
          toast.error(`${file.name}: ${problem}`);
          continue;
        }
        log(`Sending ${file.name}`, 'file');
        managerRef.current?.send(file, toDeviceId);
      }
    },
    [targetDeviceId, toast, log],
  );

  const downloadCloud = useCallback(
    async (file) => {
      try {
        const { data } = await api.get(`/files/${file.id}/download`);
        const a = document.createElement('a');
        a.href = data.url;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch (err) {
        toast.error(errMsg(err, 'Download failed'));
      }
    },
    [toast],
  );

  const deleteCloud = useCallback(
    async (file) => {
      try {
        const { data } = await api.delete(`/files/${file.id}`);
        if (data.deleted) {
          setCloudFiles((l) => l.filter((f) => f.id !== file.id));
          toast.success('Temporary copy deleted');
        } else {
          setCloudFiles((l) => l.filter((f) => f.id !== file.id));
          toast.info('Deletion is queued and will be retried automatically. The file can no longer be downloaded.');
        }
      } catch (err) {
        toast.error(errMsg(err));
      }
    },
    [toast],
  );

  const revokeDevice = useCallback(
    async (id) => {
      try {
        await api.delete(`/devices/${id}`);
        setDevices((d) => d.filter((x) => x.id !== id));
        toast.success('Device removed');
      } catch (err) {
        toast.error(errMsg(err));
      }
    },
    [toast],
  );

  const value = {
    ready, bootstrapError, retryBootstrap, connected, config, self, devices, otherDevices, clips, cloudFiles, transfers, activity,
    targetDeviceId, setTargetDeviceId, autoAccept, setAutoAccept, deviceName,
    loadClips, loadDevices, shareClip, deleteClip, sendFiles, downloadCloud, deleteCloud, revokeDevice,
    socket: socketRef,
    acceptTransfer: (id) => managerRef.current?.accept(id),
    rejectTransfer: (id) => managerRef.current?.reject(id),
    cancelTransfer: (id) => managerRef.current?.cancel(id),
    dismissTransfer: (id) => managerRef.current?.dismiss(id),
  };

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
