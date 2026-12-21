import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Check, Cloud, Download, FileIcon, Trash2, X, Zap } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { formatBytes, formatCountdown } from '../utils/format.js';
import { ProgressBar } from './ui.jsx';

const STATUS_LABEL = {
  waiting: 'Waiting for the other device…',
  incoming: 'Incoming file',
  connecting: 'Connecting directly…',
  transferring: 'Transferring',
  uploading: 'Uploading to temporary cloud',
  done: 'Completed',
  cloud: 'Sent via temporary cloud',
  failed: 'Failed',
  cancelled: 'Cancelled',
  rejected: 'Declined',
};

const BUSY = ['waiting', 'connecting', 'transferring', 'uploading'];

/** Session-only list of direct (WebRTC) and fallback transfers. Nothing here is persisted. */
export function TransferList({ items }) {
  const { acceptTransfer, rejectTransfer, cancelTransfer, dismissTransfer, deviceName } = useSync();

  return (
    <ul className="space-y-3">
      {items.map((t) => {
        const send = t.direction === 'send';
        const busy = BUSY.includes(t.status);
        return (
          <li key={t.id} className="fade-up rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-slate-100 p-2 text-slate-500 dark:bg-slate-800">
                <FileIcon className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{t.name}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                  {send ? <ArrowUpFromLine className="h-3.5 w-3.5" /> : <ArrowDownToLine className="h-3.5 w-3.5" />}
                  <span>{send ? `To ${deviceName(t.peerDeviceId)}` : `From ${deviceName(t.peerDeviceId)}`}</span>
                  <span>· {formatBytes(t.size)}</span>
                  <span className="inline-flex items-center gap-1">
                    · {t.via === 'cloud' ? <Cloud className="h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
                    {t.via === 'cloud' ? 'Cloud fallback' : 'Direct (WebRTC)'}
                  </span>
                </p>
                <p className={`mt-1 text-sm ${t.status === 'failed' ? 'text-rose-600' : t.status === 'done' || t.status === 'cloud' ? 'text-emerald-600' : 'text-slate-600 dark:text-slate-300'}`}>
                  {STATUS_LABEL[t.status]}
                  {t.error ? `: ${t.error}` : ''}
                </p>
                {t.note && <p className="mt-0.5 text-xs text-slate-500">{t.note}</p>}
                {(t.status === 'transferring' || t.status === 'uploading') && (
                  <div className="mt-2 flex items-center gap-3">
                    <ProgressBar value={t.progress} />
                    <span className="w-10 text-right text-xs tabular-nums">{t.progress}%</span>
                  </div>
                )}
              </div>
              <div className="flex shrink-0 gap-1.5">
                {t.status === 'incoming' && (
                  <>
                    <button className="btn-primary !px-3 !py-1.5" onClick={() => acceptTransfer(t.id)}>
                      <Check className="h-4 w-4" /> Accept
                    </button>
                    <button className="btn-secondary !px-3 !py-1.5" onClick={() => rejectTransfer(t.id)}>
                      Decline
                    </button>
                  </>
                )}
                {t.status === 'done' && t.blobUrl && (
                  <a className="btn-primary !px-3 !py-1.5" href={t.blobUrl} download={t.name}>
                    <Download className="h-4 w-4" /> Save
                  </a>
                )}
                {busy && (
                  <button className="btn-secondary !px-3 !py-1.5" onClick={() => cancelTransfer(t.id)}>
                    Cancel
                  </button>
                )}
                {!busy && t.status !== 'incoming' && (
                  <button className="btn-ghost !px-2 !py-1.5" onClick={() => dismissTransfer(t.id)} aria-label="Dismiss">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Countdown({ expiresAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums">{formatCountdown(new Date(expiresAt).getTime() - now)}</span>;
}

/** Active temporary cloud copies. Each is auto-deleted server-side within 5 minutes of upload. */
export function CloudFileList({ files }) {
  const { downloadCloud, deleteCloud, deviceName } = useSync();
  return (
    <ul className="space-y-3">
      {files.map((f) => (
        <li key={f.id} className="fade-up flex items-center gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
          <div className="rounded-lg bg-amber-50 p-2 text-amber-600 dark:bg-amber-500/10">
            <Cloud className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{f.fileName}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatBytes(f.fileSize)} · from {deviceName(f.senderDeviceId)} · deleted in <Countdown expiresAt={f.expiresAt} />
            </p>
          </div>
          <button className="btn-primary !px-3 !py-1.5" onClick={() => downloadCloud(f)}>
            <Download className="h-4 w-4" /> <span className="hidden sm:inline">Download</span>
          </button>
          <button className="btn-ghost !px-2 !py-1.5 text-rose-600" onClick={() => deleteCloud(f)} aria-label={`Delete ${f.fileName} now`} title="Delete now">
            <Trash2 className="h-4 w-4" />
          </button>
        </li>
      ))}
    </ul>
  );
}
