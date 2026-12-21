import { Link } from 'react-router-dom';
import { Cloud, FileDown, FileUp, Info, QrCode, Zap } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import DropZone, { TargetPicker } from '../components/DropZone.jsx';
import QuickShareCard from '../components/QuickShareCard.jsx';
import { CloudFileList, TransferList } from '../components/TransferList.jsx';
import { EmptyState, PageHeader } from '../components/ui.jsx';

export default function FilesPage() {
  const { transfers, cloudFiles, otherDevices, config } = useSync();

  return (
    <div className="fade-up">
      <PageHeader title="File sharing" subtitle="Share by 6-digit code & QR with anyone, or send directly to a paired device.">
        <Link to="/receive" className="btn-secondary"><FileDown className="h-4 w-4" /> Receive files</Link>
      </PageHeader>

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <div className="card flex gap-3 !p-4">
          <Zap className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
          <p className="text-sm"><b>Direct first.</b> Files travel peer-to-peer over WebRTC. Both devices must be online.</p>
        </div>
        <div className="card flex gap-3 !p-4">
          <Cloud className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <p className="text-sm">
            <b>Temporary fallback.</b>{' '}
            {config.storageAvailable
              ? `If direct fails, a private copy is auto-deleted after ${Math.round(config.fileTtlSeconds / 60)} minutes.`
              : 'The cloud fallback is not configured on this server, so only direct transfers will work.'}
          </p>
        </div>
      </div>

      <section className="card mb-6">
        <div className="mb-3 flex items-center gap-2">
          <QrCode className="h-5 w-5 text-brand-600" />
          <h2 className="font-semibold">Share with code & QR (no pairing needed)</h2>
        </div>
        <QuickShareCard />
      </section>

      {otherDevices.length > 0 && (
        <section className="card mb-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Send to a paired device</h2>
            <TargetPicker />
          </div>
          <DropZone />
        </section>
      )}

      {cloudFiles.length > 0 && (
        <section className="card mb-6">
          <h2 className="mb-1 font-semibold">Temporary downloads</h2>
          <p className="mb-3 flex items-center gap-1.5 text-xs text-slate-500"><Info className="h-3.5 w-3.5" /> Downloaded files stay on your device. The cloud copy is removed automatically when the timer ends.</p>
          <CloudFileList files={cloudFiles} />
        </section>
      )}

      <section className="card">
        <h2 className="mb-3 font-semibold">This session's transfers</h2>
        {transfers.length ? (
          <TransferList items={transfers} />
        ) : (
          <EmptyState icon={FileUp} title="No transfers yet" text="Progress for direct transfers appears here. This list clears when you close the app." />
        )}
      </section>
    </div>
  );
}
