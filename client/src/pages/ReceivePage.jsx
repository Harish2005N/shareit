import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Camera, Check, CheckCircle2, Copy, Download, ExternalLink, FileDown, X, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { copyText } from '../components/Clips.jsx';
import { formatShareCode, joinShareSession } from '../services/shareTransfer.js';
import { formatBytes, formatCountdown } from '../utils/format.js';
import { ProgressBar, Spinner } from '../components/ui.jsx';

function codeFromText(text = '') {
  const trimmed = String(text).trim();
  try {
    const u = new URL(trimmed);
    const param = u.searchParams.get('code') || '';
    const digits = param.replace(/\D/g, '');
    if (digits.length === 6) return digits;
  } catch {}
  const digits = trimmed.replace(/\D/g, '');
  return digits.length === 6 ? digits : '';
}

function QrCodeScanner({ onCode, onCancel }) {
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
            const found = codes.length && codeFromText(codes[0].rawValue);
            if (found) return onCode(found);
          } catch {}
          raf = requestAnimationFrame(loop);
        };
        loop();
      } catch {
        setError('Camera unavailable. Scan the QR code with your phone camera app, or enter the 6-digit code below.');
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [supported, onCode]);

  return (
    <div className="space-y-3">
      {supported ? (
        <>
          <video ref={videoRef} className="mx-auto aspect-square w-full max-w-xs rounded-2xl bg-black object-cover" muted playsInline />
          {error && <p className="text-sm text-rose-600">{error}</p>}
        </>
      ) : (
        <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          In-app QR scanning isn't supported in this browser. Use your phone's camera app to scan the QR code, or type the 6-digit code below.
        </p>
      )}
      <button onClick={onCancel} className="btn-secondary w-full">
        <X className="h-4 w-4" /> Close scanner
      </button>
    </div>
  );
}

export default function ReceivePage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const initialCode = codeFromText(params.get('code') || '');
  const sessionRef = useRef(null);
  const autoJoinedRef = useRef('');

  const [input, setInput] = useState(initialCode ? formatShareCode(initialCode) : '');
  const [scanning, setScanning] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  const [session, setSession] = useState(null); // { code, senderName, files, expiresAt }
  const [fileStates, setFileStates] = useState({}); // fileId -> { status, progress, error, blobUrl }
  const [closedMsg, setClosedMsg] = useState('');
  const [now, setNow] = useState(Date.now());
  const [copiedText, setCopiedText] = useState(false);

  useEffect(() => {
    if (!session) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [session]);

  useEffect(() => {
    return () => {
      sessionRef.current?.leave();
      sessionRef.current = null;
    };
  }, []);

  const connect = useCallback(async (rawCode) => {
    const clean = codeFromText(rawCode);
    if (!clean) {
      setError('Enter a valid 6-digit code.');
      return;
    }
    sessionRef.current?.leave();
    sessionRef.current = null;
    setError('');
    setClosedMsg('');
    setFileStates({});
    setJoining(true);
    try {
      const joined = await joinShareSession(clean, {
        onFileState: (fileId, patch) => {
          setFileStates((prev) => ({
            ...prev,
            [fileId]: { ...(prev[fileId] || {}), ...patch },
          }));
        },
        onClosed: (reason) => {
          sessionRef.current = null;
          setClosedMsg(
            reason === 'expired'
              ? 'This share code has expired.'
              : reason === 'sender_left'
                ? 'The sender closed their page or disconnected.'
                : 'The sender stopped sharing.',
          );
        },
      });
      sessionRef.current = joined;
      setSession({
        code: joined.code,
        kind: joined.kind,
        senderName: joined.senderName,
        files: joined.files,
        text: joined.text,
        contentType: joined.contentType,
        expiresAt: joined.expiresAt,
      });
      setNow(Date.now());
      setParams({ code: joined.code }, { replace: true });
    } catch (err) {
      setSession(null);
      setError(err?.message || 'Could not connect with that code.');
    } finally {
      setJoining(false);
    }
  }, [setParams]);

  // Auto-join if opened via QR link (/receive?code=123456)
  useEffect(() => {
    if (initialCode && autoJoinedRef.current !== initialCode) {
      autoJoinedRef.current = initialCode;
      connect(initialCode);
    }
  }, [initialCode, connect]);

  const reset = () => {
    sessionRef.current?.leave();
    sessionRef.current = null;
    setSession(null);
    setFileStates({});
    setClosedMsg('');
    setError('');
    setInput('');
    autoJoinedRef.current = '';
    setParams({}, { replace: true });
  };

  const handleScanned = useCallback((code) => {
    setScanning(false);
    setInput(formatShareCode(code));
    connect(code);
  }, [connect]);

  const downloadAll = () => {
    if (!session || !sessionRef.current) return;
    session.files.forEach((f, idx) => {
      const st = fileStates[f.id]?.status;
      if (st === 'connecting' || st === 'transferring') return;
      setTimeout(() => sessionRef.current?.downloadFile(f), idx * 250);
    });
  };

  const remaining = session ? Math.max(0, session.expiresAt - now) : 0;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg">
        <div className="mb-6 flex items-center justify-between">
          <Link to={user ? '/dashboard' : '/'} className="flex items-center gap-2 text-lg font-bold">
            <img src="/icon.svg" alt="" className="h-8 w-8" /> SyncDrop
          </Link>
          <Link to={user ? '/files' : '/login'} className="btn-ghost !py-1.5 !text-sm">
            <ArrowLeft className="h-4 w-4" /> {user ? 'Back to files' : 'Sign in'}
          </Link>
        </div>

        <div className="card !p-7">
          {!session ? (
            <>
              <div className="mb-5 text-center">
                <div className="mx-auto mb-3 inline-flex rounded-2xl bg-brand-50 p-3 text-brand-600 dark:bg-brand-500/10">
                  <FileDown className="h-6 w-6" />
                </div>
                <h1 className="text-xl font-semibold">Receive files</h1>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  No account or pairing needed. Enter the 6-digit code or scan the QR code.
                </p>
              </div>

              {scanning ? (
                <QrCodeScanner onCode={handleScanned} onCancel={() => setScanning(false)} />
              ) : (
                <div className="space-y-4">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      connect(input);
                    }}
                    className="space-y-3"
                  >
                    <label htmlFor="share-code-input" className="label text-center">
                      6-digit share code
                    </label>
                    <input
                      id="share-code-input"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="000 000"
                      className="input text-center font-mono text-2xl font-bold tracking-[0.2em]"
                      value={input}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const maybeUrl = codeFromText(raw);
                        if (raw.includes('http') && maybeUrl) setInput(formatShareCode(maybeUrl));
                        else setInput(formatShareCode(raw));
                        setError('');
                      }}
                    />
                    {error && (
                      <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-center text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-400">
                        {error}
                      </p>
                    )}
                    <button className="btn-primary w-full" disabled={joining}>
                      {joining ? <><Spinner className="h-4 w-4" /> Connecting…</> : 'Get files'}
                    </button>
                  </form>

                  <div className="relative flex items-center py-1">
                    <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                    <span className="px-3 text-xs uppercase text-slate-400">or</span>
                    <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                  </div>

                  <button onClick={() => setScanning(true)} className="btn-secondary w-full" disabled={joining}>
                    <Camera className="h-4 w-4" /> Scan QR code
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-brand-600">
                    Code {formatShareCode(session.code)}
                  </p>
                  <h1 className="text-xl font-semibold">
                    {session.kind === 'text' ? `Clipboard from ${session.senderName}` : `Files from ${session.senderName}`}
                  </h1>
                  <p className="text-xs text-slate-500">
                    {closedMsg ? closedMsg : <>Expires in <b className="tabular-nums">{formatCountdown(remaining)}</b>{session.kind === 'text' ? '' : ' · Direct peer-to-peer download'}</>}
                  </p>
                </div>
                <button onClick={reset} className="btn-ghost !py-1.5 !text-xs">Enter another code</button>
              </div>

              {closedMsg && (
                <div className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{closedMsg} Files already saved stay on your device.</p>
                </div>
              )}

              {session.kind === 'text' ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                    {session.contentType === 'url' ? (
                      <a href={session.text} target="_blank" rel="noopener noreferrer" className="break-all text-sm text-brand-600 hover:underline">
                        {session.text}
                      </a>
                    ) : (
                      <pre className={`max-h-72 overflow-auto whitespace-pre-wrap break-words text-sm ${session.contentType === 'code' ? 'font-mono' : 'font-sans'}`}>
                        {session.text}
                      </pre>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={async () => {
                        if (await copyText(session.text)) {
                          setCopiedText(true);
                          setTimeout(() => setCopiedText(false), 1800);
                        }
                      }}
                      className="btn-primary flex-1"
                    >
                      {copiedText ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      {copiedText ? 'Copied' : 'Copy to clipboard'}
                    </button>
                    {session.contentType === 'url' && (
                      <a href={session.text} target="_blank" rel="noopener noreferrer" className="btn-secondary">
                        <ExternalLink className="h-4 w-4" /> Open link
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <ul className="space-y-2.5">
                    {session.files.map((f) => {
                      const st = fileStates[f.id] || {};
                      const busy = st.status === 'connecting' || st.status === 'transferring';
                      const done = st.status === 'done';
                      return (
                        <li key={f.id} className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">{f.name}</p>
                              <p className="text-xs text-slate-500">{formatBytes(f.size)}</p>
                            </div>
                            {done ? (
                              <button onClick={() => sessionRef.current?.downloadFile(f)} className="btn-secondary shrink-0 !py-1.5 !text-xs">
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Save again
                              </button>
                            ) : (
                              <button
                                onClick={() => sessionRef.current?.downloadFile(f)}
                                disabled={busy || Boolean(closedMsg)}
                                className="btn-primary shrink-0 !py-1.5 !text-xs"
                              >
                                {busy ? <><Spinner className="h-3.5 w-3.5" /> {st.status === 'transferring' ? `${st.progress || 0}%` : 'Connecting'}</> : <><Download className="h-3.5 w-3.5" /> Download</>}
                              </button>
                            )}
                          </div>
                          {busy && <div className="mt-2.5"><ProgressBar value={st.progress || 0} /></div>}
                          {st.error && <p className="mt-2 text-xs text-rose-600">{st.error}</p>}
                        </li>
                      );
                    })}
                  </ul>

                  {session.files.length > 1 && !closedMsg && (
                    <button onClick={downloadAll} className="btn-primary w-full">
                      <Download className="h-4 w-4" /> Download all ({session.files.length} files)
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
