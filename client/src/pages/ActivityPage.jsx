import { Activity, FileUp } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { CloudFileList, TransferList } from '../components/TransferList.jsx';
import { EmptyState, PageHeader } from '../components/ui.jsx';
import { timeAgo } from '../utils/format.js';

export default function ActivityPage() {
  const { transfers, cloudFiles, activity } = useSync();
  return (
    <div className="fade-up">
      <PageHeader title="Transfer activity" subtitle="Active and recent transfers from this session. There is no permanent file history." />

      <section className="card mb-6">
        <h2 className="mb-3 font-semibold">Transfers</h2>
        {transfers.length ? <TransferList items={transfers} /> : <EmptyState icon={FileUp} title="No transfers this session" />}
      </section>

      <section className="card mb-6">
        <h2 className="mb-1 font-semibold">Temporary cloud copies</h2>
        <p className="mb-3 text-xs text-slate-500">Removed automatically, along with their metadata, when the timer reaches zero.</p>
        {cloudFiles.length ? <CloudFileList files={cloudFiles} /> : <p className="py-3 text-center text-sm text-slate-500">None right now.</p>}
      </section>

      <section className="card">
        <h2 className="mb-3 font-semibold">Session log</h2>
        {activity.length ? (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {activity.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 py-2 text-sm">
                <span>{a.text}</span>
                <span className="shrink-0 text-xs text-slate-500">{timeAgo(a.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Activity} title="Nothing yet" />
        )}
      </section>
    </div>
  );
}
