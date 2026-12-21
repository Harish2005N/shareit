import { useEffect, useRef, useState } from 'react';
import { ClipboardList, Search } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ClipItem, QuickShare } from '../components/Clips.jsx';
import { EmptyState, PageHeader } from '../components/ui.jsx';
import { errMsg } from '../utils/format.js';

export default function ClipboardPage() {
  const { clips, loadClips, config } = useSync();
  const toast = useToast();
  const [q, setQ] = useState('');
  const first = useRef(true);

  // Server-side search (debounced). Live updates still stream in via Socket.IO when not searching.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    const t = setTimeout(() => loadClips(q.trim()).catch((e) => toast.error(errMsg(e))), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const visible = q.trim() ? clips.filter((c) => c.content.toLowerCase().includes(q.trim().toLowerCase())) : clips;

  return (
    <div className="fade-up">
      <PageHeader title="Clipboard" subtitle={`Shared text is kept for ${config.clipboardRetentionDays} days, then deleted.`} />
      <section className="card mb-6">
        <QuickShare rows={4} />
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Browsers can't watch your system clipboard in the background, so copy something, then press “Paste from clipboard” and share.
        </p>
      </section>

      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
        <label htmlFor="clip-search" className="sr-only">Search clipboard history</label>
        <input id="clip-search" className="input !pl-10" placeholder="Search history…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {visible.length ? (
        <ul className="space-y-3">{visible.map((c) => <ClipItem key={c.id} clip={c} />)}</ul>
      ) : (
        <div className="card">
          <EmptyState icon={ClipboardList} title={q ? 'No matches' : 'Clipboard is empty'} text={q ? 'Try a different search.' : 'Share some text above and it appears on every connected device.'} />
        </div>
      )}
    </div>
  );
}
