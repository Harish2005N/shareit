import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { Check, Copy, QrCode, RefreshCw, X } from 'lucide-react';
import api from '../services/api.js';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { PageHeader, Spinner, DeviceIcon } from '../components/ui.jsx';
import { copyText } from '../components/Clips.jsx';
import { errMsg, formatCountdown } from '../utils/format.js';

export default function PairingPage() {
  const { socket, loadDevices } = useSync();
  const { deviceScoped } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [pairing, setPairing] = useState(null); // { pairingId, pairingUrl, expiresAt }
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanned, setScanned] = useState(null); // device info awaiting approval
  const [done, setDone] = useState(false);
  const [now, setNow] = useState(Date.now());

  const create = useCallback(async () => {
    setBusy(true);
    setScanned(null);
    setDone(false);
    try {
      const { data } = await api.post('/pairing/create');
      setPairing(data);
      setQr(await QRCode.toDataURL(data.pairingUrl, { width: 280, margin: 1 }));
    } catch (err) {
      toast.error(errMsg(err, 'Could not create a pairing code'));
    } finally {
      setBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!deviceScoped) create();
  }, [create, deviceScoped]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const s = socket.current;
    if (!s) return undefined;
    const onScan = (p) => pairing && p.pairingId === pairing.pairingId && setScanned(p.deviceInformation);
    s.on('pairing:scanned', onScan);
    return () => s.off('pairing:scanned', onScan);
  }, [socket, pairing]);

  if (deviceScoped) {
    return (
      <div className="card text-center">
        <p className="font-medium">Pairing is only available when signed in with your account.</p>
        <button className="btn-secondary mt-4" onClick={() => navigate('/devices')}>Back to devices</button>
      </div>
    );
  }

  const remaining = pairing ? new Date(pairing.expiresAt).getTime() - now : 0;
  const expired = pairing && remaining <= 0;

  const decide = async (approve) => {
    try {
      await api.post('/pairing/approve', { pairingId: pairing.pairingId, approve });
      if (approve) {
        toast.success(`${scanned.deviceName} paired`);
        setDone(true);
        loadDevices();
      } else toast.info('Pairing declined');
      setScanned(null);
      if (!approve) create();
    } catch (err) {
      toast.error(errMsg(err, 'Pairing failed'));
      create();
    }
  };

  return (
    <div className="fade-up mx-auto max-w-xl">
      <PageHeader title="Pair a new device" subtitle="Open SyncDrop on the other device and scan this code." />
      <div className="card text-center">
        {done ? (
          <div className="py-6">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600"><Check className="h-7 w-7" /></div>
            <p className="font-semibold">Device paired successfully</p>
            <div className="mt-5 flex justify-center gap-2">
              <button className="btn-secondary" onClick={create}>Pair another</button>
              <button className="btn-primary" onClick={() => navigate('/devices')}>View devices</button>
            </div>
          </div>
        ) : scanned ? (
          <div className="py-4">
            <p className="text-sm text-slate-500">A device wants to join your account</p>
            <div className="my-4 inline-flex items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 dark:border-slate-700">
              <DeviceIcon type={scanned.deviceType} className="h-6 w-6" />
              <div className="text-left">
                <p className="font-medium">{scanned.deviceName}</p>
                <p className="text-xs capitalize text-slate-500">{scanned.deviceType}</p>
              </div>
            </div>
            <p className="mb-4 text-xs text-slate-500">Only approve if you just scanned the code on this device yourself.</p>
            <div className="flex justify-center gap-2">
              <button className="btn-primary" onClick={() => decide(true)}><Check className="h-4 w-4" /> Approve</button>
              <button className="btn-secondary" onClick={() => decide(false)}><X className="h-4 w-4" /> Decline</button>
            </div>
          </div>
        ) : busy && !pairing ? (
          <div className="flex justify-center py-16 text-brand-600"><Spinner className="h-8 w-8" /></div>
        ) : pairing ? (
          <>
            <div className={`mx-auto inline-block rounded-2xl bg-white p-3 ${expired ? 'opacity-30' : ''}`}>
              {qr ? <img src={qr} alt="Pairing QR code" width={260} height={260} /> : <QrCode className="h-24 w-24" />}
            </div>
            <p className="mt-4 text-sm">
              {expired ? <span className="text-rose-600">This code has expired.</span> : <>Expires in <b className="tabular-nums">{formatCountdown(remaining)}</b> · single use</>}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button className="btn-secondary" onClick={create} disabled={busy}><RefreshCw className="h-4 w-4" /> New code</button>
              {!expired && (
                <button className="btn-ghost" onClick={async () => (await copyText(pairing.pairingUrl)) && toast.success('Pairing link copied')}>
                  <Copy className="h-4 w-4" /> Copy link
                </button>
              )}
            </div>
            <p className="mt-5 text-xs text-slate-500">The code only starts a request. A device is added only after you approve it here. It never contains your password or a login session.</p>
          </>
        ) : null}
      </div>
    </div>
  );
}
