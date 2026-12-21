import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Link2, QrCode, UploadCloud, Users, X } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { createShareSession, formatShareCode } from '../services/shareTransfer.js';
import { ACCEPT_ATTR, validateFileMeta } from '../utils/fileRules.js';
import { formatBytes, formatCountdown } from '../utils/format.js';
import { copyText } from './Clips.jsx';
import { ProgressBar, Spinner } from './ui.jsx';

const STATUS_LABEL = {
  connecting: 'Connecting…',
  transferring: 'Sending…',
  awaiting: 'Finalizing…',
  done: 'Sent',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export default function QuickShareCard({ compact = false }) {
  const { config } = useSync();
  const toast = useToast();
  const inputRef = useRef(null);
  const sessionRef = useRef(null);

  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState(null); // { code, expiresAt, shareUrl, files }
  const [qr, setQr] = useState('');
  const [receiverCount, setReceiverCount] = useState(0);
  const [transfers, setTransfers] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!session) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [session]);

  useEffect(() => {
    return () => {
      sessionRef.current?.stop();
      sessionRef.current = null;
    };
  }, []);

  const stopSharing = () => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setSession(null);
    setQr('');
    setReceiverCount(0);
    setTransfers([]);
  };

  const startShare = async (fileList) => {
    const picked = Array.from(fileList || []);
    if (!picked.length) return;
    if (picked.length > 20) {
      toast.error('You can share up to 20 files at once.');
      return;
    }
    const valid = [];
    for (const file of picked) {
      const problem = validateFileMeta({ name: file.name, mime: file.type, size: file.size }, config.maxFileSizeBytes);
      if (problem) toast.error(`${file.name}: ${problem}`);
      else valid.push(file);
    }
    if (!valid.length) return;

    stopSharing();
    setBusy(true);
    try {
      const created = await createShareSession(valid, {
        onTransferUpdate: setTransfers,
        onReceiverCount: setReceiverCount,
        onClosed: (reason) => {
          sessionRef.current = null;
          setSession(null);
          setQr('');
          setReceiverCount(0);
          if (reason === 'expired') toast.info('Share code expired.');
          else if (reason === 'disconnected') toast.error('Lost connection. Start a new share to continue.');
        },
      });
      const qrData = await QRCode.toDataURL(created.shareUrl, { width: 220, margin: 1 });
      sessionRef.current = created;
      setSession({ code: created.code, expiresAt: created.expiresAt, shareUrl: created.shareUrl, files: created.files });
      setQr(qrData);
      setNow(Date.now());
      toast.success(`Share code ready: ${formatShareCode(created.code)}`);
    } catch (err) {
      toast.error(err?.message || 'Could not start sharing.');
    } finally {
      setBusy(false);
    }
  };

  const remaining = session ? Math.max(0, session.expiresAt - now) : 0;

  if (session) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">Ready to receive — no pairing needed</p>
            <p className="text-xs text-slate-500">
              Expires in <b className="tabular-nums">{formatCountdown(remaining)}</b> · Keep this tab open until downloads finish
            </p>
          </div>
          <button onClick={stopSharing} className="btn-secondary !py-1.5 !text-xs">
            <X className="h-3.5 w-3.5" /> Stop sharing
          </button>
        </div>

        <div className={`grid gap-4 ${compact ? 'sm:grid-cols-[auto,1fr]' : 'md:grid-cols-[auto,1fr]'} items-center rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40`}>
          <div className="mx-auto rounded-xl bg-white p-2.5 shadow-sm">
            {qr ? <img src={qr} alt={`QR code for share ${session.code}`} width={compact ? 148 : 176} height={compact ? 148 : 176} /> : <QrCode className="h-24 w-24 text-slate-400" />}
          </div>

          <div className="min-w-0 space-y-3 text-center sm:text-left">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">6-digit code</p>
              <p className="mt-1 font-mono text-3xl font-bold tracking-[0.18em] text-slate-900 dark:text-white sm:text-4xl" data-testid="share-code">
                {formatShareCode(session.code)}
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-2 sm:justify-start">
              <button
                className="btn-primary !py-1.5 !text-xs"
                onClick={async () => {
                  if (await copyText(session.code)) {
                    setCopiedCode(true);
                    toast.success('Share code copied');
                    setTimeout(() => setCopiedCode(false), 1800);
                  }
                }}
              >
                {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCode ? 'Copied' : 'Copy code'}
              </button>
              <button
                className="btn-secondary !py-1.5 !text-xs"
                onClick={async () => {
                  if (await copyText(session.shareUrl)) {
                    setCopiedLink(true);
                    toast.success('Receive link copied');
                    setTimeout(() => setCopiedLink(false), 1800);
                  }
                }}
              >
                {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                {copiedLink ? 'Copied' : 'Copy link'}
              </button>
            </div>

            <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500 sm:justify-start">
              <Users className="h-3.5 w-3.5" />
              {receiverCount === 0
                ? 'Ask the other person to scan the QR or enter this code at /receive.'
                : `${receiverCount} ${receiverCount === 1 ? 'person' : 'people'} connected`}
            </p>
          </div>
        </div>

        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {session.files.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="truncate font-medium">{f.name}</span>
              <span className="shrink-0 text-xs text-slate-500">{formatBytes(f.size)}</span>
            </li>
          ))}
        </ul>

        {transfers.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Transfers</p>
            {transfers.map((t) => (
              <div key={t.id} className="rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{t.name}</span>
                  <span className={`shrink-0 text-xs font-medium ${t.status === 'done' ? 'text-emerald-600' : t.status === 'failed' ? 'text-rose-600' : 'text-brand-600'}`}>
                    {STATUS_LABEL[t.status] || t.status} {t.status === 'transferring' ? `${t.progress}%` : ''}
                  </span>
                </div>
                {['connecting', 'transferring', 'awaiting'].includes(t.status) && <ProgressBar value={t.progress || 0} />}
                {t.error && <p className="mt-1 text-xs text-rose-600">{t.error}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        startShare(e.dataTransfer.files);
      }}
      className={`rounded-2xl border-2 border-dashed text-center transition ${compact ? 'p-5' : 'p-8'} ${over ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-slate-300 dark:border-slate-700'}`}
    >
      <UploadCloud className="mx-auto h-8 w-8 text-brand-600" />
      <p className="mt-2 font-medium">Drop files to get a code & QR instantly</p>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        No device pairing needed · Anyone can receive with the 6-digit code or QR · up to {Math.round(config.maxFileSizeBytes / 1048576)} MB
      </p>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        className="sr-only"
        id={compact ? 'quick-share-input-compact' : 'quick-share-input'}
        onChange={(e) => {
          startShare(e.target.files);
          e.target.value = '';
        }}
      />
      <button className="btn-primary mt-4" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? <><Spinner className="h-4 w-4" /> Generating code…</> : 'Choose files to share'}
      </button>
    </div>
  );
}
