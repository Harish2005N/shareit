import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Code2, Copy, Link2, QrCode, Trash2, Type, X } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { createTextShareSession, formatShareCode } from '../services/shareTransfer.js';
import { timeAgo, formatTime, formatCountdown } from '../utils/format.js';

const TYPE_ICON = { url: Link2, code: Code2, text: Type };

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers/contexts without the async Clipboard API
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function ClipItem({ clip, preview = false }) {
  const { deleteClip, deviceName } = useSync();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const Icon = TYPE_ICON[clip.contentType] || Type;

  const copy = async () => {
    if (await copyText(clip.content)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else toast.error('Could not copy. Select the text and copy manually.');
  };

  return (
    <li className="fade-up rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
        <div className="min-w-0 flex-1">
          {clip.contentType === 'url' ? (
            <a href={clip.content} target="_blank" rel="noopener noreferrer" className="break-all text-sm text-brand-600 hover:underline">
              {clip.content}
            </a>
          ) : (
            <pre className={`whitespace-pre-wrap break-words text-sm ${clip.contentType === 'code' ? 'font-mono' : 'font-sans'} ${preview ? 'line-clamp-3' : 'max-h-60 overflow-auto'}`}>
              {clip.content}
            </pre>
          )}
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400" title={formatTime(clip.createdAt)}>
            {deviceName(clip.deviceId)} · {timeAgo(clip.createdAt)}
          </p>
        </div>
        <div className="flex shrink-0 gap-1">
          <button className="btn-ghost !p-2" onClick={copy} aria-label="Copy to clipboard">
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
          </button>
          {!preview && (
            <button className="btn-ghost !p-2 text-rose-600" onClick={() => deleteClip(clip.id)} aria-label="Delete entry">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

export function QuickShare({ rows = 3 }) {
  const { shareClip, self } = useSync();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeShare, setCodeShare] = useState(null); // { code, expiresAt, shareUrl }
  const [qr, setQr] = useState('');
  const [now, setNow] = useState(Date.now());
  const shareRef = useRef(null);

  useEffect(() => {
    if (!codeShare) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [codeShare]);

  useEffect(() => () => shareRef.current?.stop(), []);

  const stopCodeShare = () => {
    shareRef.current?.stop();
    shareRef.current = null;
    setCodeShare(null);
    setQr('');
  };

  const shareWithCode = async () => {
    if (!text.trim()) return;
    stopCodeShare();
    setCodeBusy(true);
    try {
      const created = await createTextShareSession(text.trim(), {
        onClosed: (reason) => {
          shareRef.current = null;
          setCodeShare(null);
          setQr('');
          if (reason === 'expired') toast.info('Clipboard share code expired.');
        },
      });
      const qrData = await QRCode.toDataURL(created.shareUrl, { width: 180, margin: 1 });
      shareRef.current = created;
      setCodeShare({ code: created.code, expiresAt: created.expiresAt, shareUrl: created.shareUrl });
      setQr(qrData);
      setNow(Date.now());
      toast.success(`Code ready: ${formatShareCode(created.code)}`);
    } catch (err) {
      toast.error(err?.message || 'Could not generate a share code.');
    } finally {
      setCodeBusy(false);
    }
  };

  const submit = async (e) => {
    e?.preventDefault();
    if (!text.trim() || !self) return;
    setBusy(true);
    try {
      await shareClip(text);
      setText('');
      toast.success('Shared to all your devices');
    } catch {
      /* toast shown by shareClip */
    } finally {
      setBusy(false);
    }
  };

  // Reading the clipboard needs a user gesture and browser permission; it cannot be monitored in the background.
  const paste = async () => {
    try {
      setText(await navigator.clipboard.readText());
    } catch {
      toast.error('Clipboard access was blocked. Paste into the box manually (Ctrl/Cmd+V).');
    }
  };

  return (
    <form onSubmit={submit}>
      <label htmlFor="quick-text" className="sr-only">Text to share</label>
      <textarea
        id="quick-text"
        className="input resize-y font-sans"
        rows={rows}
        maxLength={100000}
        placeholder="Type or paste text, a link or a code snippet…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && submit(e)}
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" className="btn-primary" disabled={busy || !text.trim() || !self}>
          Share to devices
        </button>
        <button type="button" className="btn-secondary" disabled={codeBusy || !text.trim()} onClick={shareWithCode}>
          <QrCode className="h-4 w-4" /> {codeBusy ? 'Generating…' : 'Share with code & QR'}
        </button>
        <button type="button" className="btn-ghost" onClick={paste}>
          Paste from clipboard
        </button>
      </div>
      {codeShare && (
        <div className="mt-4 flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
          {qr && (
            <div className="rounded-xl bg-white p-2 shadow-sm">
              <img src={qr} alt={`QR code for ${codeShare.code}`} width={120} height={120} />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Ready at /receive · expires in <b className="tabular-nums">{formatCountdown(Math.max(0, codeShare.expiresAt - now))}</b>
              </span>
              <button type="button" onClick={stopCodeShare} className="btn-ghost !p-1" aria-label="Stop sharing">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="font-mono text-2xl font-bold tracking-[0.18em]">{formatShareCode(codeShare.code)}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary !py-1 !text-xs" onClick={async () => (await copyText(codeShare.code)) && toast.success('Code copied')}>
                <Copy className="h-3.5 w-3.5" /> Copy code
              </button>
              <button type="button" className="btn-secondary !py-1 !text-xs" onClick={async () => (await copyText(codeShare.shareUrl)) && toast.success('Link copied')}>
                <Link2 className="h-3.5 w-3.5" /> Copy link
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
