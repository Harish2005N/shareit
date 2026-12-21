import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Camera, CheckCircle2, XCircle } from 'lucide-react';
import api from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { detectDeviceInfo } from '../utils/device.js';
import { errMsg } from '../utils/format.js';
import { Spinner } from '../components/ui.jsx';

const tokenFrom = (text) => {
  try {
    return new URL(text).searchParams.get('token') || '';
  } catch {
    return /^[A-Za-z0-9_-]{20,100}$/.test(text.trim()) ? text.trim() : '';
  }
};

function CameraScanner({ onToken }) {
  const videoRef = useRef(null);
  const [error, setError] = useState('');
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window;

  useEffect(() => {
    if (!supported) return undefined;
    let stream;
    let raf;
    let stopped = false;
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const loop = async () => {
          if (stopped) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const t = codes.length && tokenFrom(codes[0].rawValue);
            if (t) return onToken(t);
          } catch {}
          raf = requestAnimationFrame(loop);
        };
        loop();
      } catch {
        setError('Camera unavailable. Use your phone camera app to scan the QR code instead, or paste the link below.');
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [supported, onToken]);

  if (!supported) return <p className="text-sm text-slate-500">In-app scanning isn't supported in this browser. Scan the QR code with your camera app, or paste the pairing link below.</p>;
  return (
    <div>
      <video ref={videoRef} className="mx-auto aspect-square w-full max-w-xs rounded-2xl bg-black object-cover" muted playsInline />
      {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
    </div>
  );
}

export default function PairJoin() {
  const [params, setParams] = useSearchParams();
  const token = params.get('token') || '';
  const { startPairedSession } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState(token ? 'starting' : 'idle'); // idle | starting | waiting | approved | rejected | expired | error
  const [error, setError] = useState('');
  const [manual, setManual] = useState('');
  const [scanning, setScanning] = useState(false);
  const started = useRef(null);

  const begin = useCallback(async (t) => {
    setState('starting');
    setError('');
    try {
      const { data } = await api.post('/pairing/scan', { token: t, ...detectDeviceInfo() });
      sessionStorage.setItem('syncdrop_pair', JSON.stringify({ id: data.pairingId, secret: data.pollSecret }));
      setState('waiting');
    } catch (err) {
      setError(errMsg(err, 'Pairing failed'));
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (token && started.current !== token) {
      started.current = token;
      begin(token);
    }
  }, [token, begin]);

  // Poll for the approval decision made on the signed-in device.
  useEffect(() => {
    if (state !== 'waiting') return undefined;
    const { id, secret } = JSON.parse(sessionStorage.getItem('syncdrop_pair') || '{}');
    const timer = setInterval(async () => {
      try {
        const { data } = await api.get(`/pairing/${id}/status`, { params: { secret } });
        if (data.status === 'approved' && data.token) {
          clearInterval(timer);
          sessionStorage.removeItem('syncdrop_pair');
          startPairedSession(data.token, data.user);
          setState('approved');
          setTimeout(() => navigate('/dashboard'), 1200);
        } else if (['rejected', 'expired', 'claimed'].includes(data.status)) {
          clearInterval(timer);
          setState(data.status === 'rejected' ? 'rejected' : 'expired');
        }
      } catch {
        clearInterval(timer);
        setError('Lost contact with the server.');
        setState('error');
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [state, navigate, startPairedSession]);

  const handleToken = useCallback((t) => {
    setScanning(false);
    setParams({ token: t });
  }, [setParams]);

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="card w-full max-w-md text-center !p-8">
        <img src="/icon.svg" alt="" className="mx-auto mb-4 h-12 w-12" />
        <h1 className="text-xl font-semibold">Join with a pairing code</h1>

        {state === 'idle' && (
          <div className="mt-5 space-y-4 text-left">
            {scanning ? <CameraScanner onToken={handleToken} /> : (
              <button className="btn-primary w-full" onClick={() => setScanning(true)}><Camera className="h-4 w-4" /> Scan QR code</button>
            )}
            <form onSubmit={(e) => { e.preventDefault(); const t = tokenFrom(manual); t ? handleToken(t) : setError('That does not look like a pairing link.'); }}>
              <label htmlFor="manual" className="label">Or paste the pairing link</label>
              <input id="manual" className="input" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="https://…/pair?token=…" />
              {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
              <button className="btn-secondary mt-3 w-full">Continue</button>
            </form>
          </div>
        )}
        {state === 'starting' && <div className="mt-6 flex justify-center text-brand-600"><Spinner className="h-8 w-8" /></div>}
        {state === 'waiting' && (
          <div className="mt-5">
            <div className="flex justify-center text-brand-600"><Spinner className="h-8 w-8" /></div>
            <p className="mt-4 font-medium">Waiting for approval</p>
            <p className="mt-1 text-sm text-slate-500">Approve “{detectDeviceInfo().deviceName}” on your signed-in device.</p>
          </div>
        )}
        {state === 'approved' && (
          <div className="mt-5"><CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" /><p className="mt-3 font-medium">Paired! Opening SyncDrop…</p></div>
        )}
        {['rejected', 'expired', 'error'].includes(state) && (
          <div className="mt-5">
            <XCircle className="mx-auto h-12 w-12 text-rose-500" />
            <p className="mt-3 font-medium">
              {state === 'rejected' ? 'Pairing was declined' : state === 'expired' ? 'This pairing code expired' : 'Pairing failed'}
            </p>
            {error && <p className="mt-1 text-sm text-slate-500">{error}</p>}
            <button className="btn-primary mt-5" onClick={() => { setParams({}); setState('idle'); setError(''); started.current = null; }}>Try again</button>
          </div>
        )}
        <p className="mt-6 text-xs text-slate-500">Want to use your account instead? <Link to="/login" className="font-medium text-brand-600">Sign in</Link></p>
      </div>
    </div>
  );
}
