import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QrCode, Smartphone, Trash2 } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { DeviceIcon, EmptyState, PageHeader, StatusDot } from '../components/ui.jsx';
import { formatTime, timeAgo } from '../utils/format.js';

export default function DevicesPage() {
  const { devices, self, revokeDevice } = useSync();
  const { deviceScoped } = useAuth();
  const [confirmId, setConfirmId] = useState(null);

  return (
    <div className="fade-up">
      <PageHeader title="Devices" subtitle="Everything paired with your account.">
        {!deviceScoped && <Link to="/pairing" className="btn-primary"><QrCode className="h-4 w-4" /> Pair new device</Link>}
      </PageHeader>

      {devices.length ? (
        <ul className="space-y-3">
          {devices.map((d) => {
            const isSelf = d.id === self?.id;
            const canRemove = !deviceScoped || isSelf;
            return (
              <li key={d.id} className="card flex flex-wrap items-center gap-4 !p-4">
                <div className="rounded-xl bg-slate-100 p-3 text-slate-600 dark:bg-slate-800"><DeviceIcon type={d.deviceType} className="h-6 w-6" /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{d.deviceName}{isSelf && <span className="badge ml-2 bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-400">This device</span>}</p>
                  <p className="text-xs capitalize text-slate-500">{d.deviceType} · paired {formatTime(d.pairedAt)}</p>
                  <p className="mt-1 text-xs text-slate-500">{d.connectionStatus === 'online' ? <StatusDot online /> : `Last active ${timeAgo(d.lastActive)}`}</p>
                </div>
                {canRemove && (
                  confirmId === d.id ? (
                    <div className="flex gap-2">
                      <button className="btn-danger !px-3 !py-1.5" onClick={() => { revokeDevice(d.id); setConfirmId(null); }}>Confirm remove</button>
                      <button className="btn-secondary !px-3 !py-1.5" onClick={() => setConfirmId(null)}>Keep</button>
                    </div>
                  ) : (
                    <button className="btn-ghost text-rose-600" onClick={() => setConfirmId(d.id)}>
                      <Trash2 className="h-4 w-4" /> {isSelf ? 'Disconnect' : 'Revoke'}
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="card"><EmptyState icon={Smartphone} title="No devices" /></div>
      )}
      <p className="mt-4 text-xs text-slate-500">Revoking a device disconnects it immediately and invalidates its session. It must be paired again to return.</p>
    </div>
  );
}
