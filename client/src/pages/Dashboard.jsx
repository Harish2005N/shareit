import { Link } from 'react-router-dom';
import { Activity, ClipboardList, FileDown, FileUp, QrCode, Smartphone } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { QuickShare, ClipItem } from '../components/Clips.jsx';
import DropZone, { TargetPicker } from '../components/DropZone.jsx';
import QuickShareCard from '../components/QuickShareCard.jsx';
import { CloudFileList, TransferList } from '../components/TransferList.jsx';
import { DeviceIcon, EmptyState, PageHeader, StatusDot } from '../components/ui.jsx';
import { timeAgo } from '../utils/format.js';

function Stat({ icon: Icon, label, value }) {
  return (
    <div className="card flex items-center gap-4 !p-4">
      <div className="rounded-xl bg-brand-50 p-2.5 text-brand-600 dark:bg-brand-500/10"><Icon className="h-5 w-5" /></div>
      <div>
        <p className="text-2xl font-bold leading-none">{value}</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{label}</p>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user, deviceScoped } = useAuth();
  const { devices, otherDevices, clips, cloudFiles, transfers, activity, self } = useSync();
  const active = transfers.filter((t) => ['waiting', 'incoming', 'connecting', 'transferring', 'uploading'].includes(t.status));
  const online = devices.filter((d) => d.connectionStatus === 'online').length;

  return (
    <div className="fade-up">
      <PageHeader title={`Hi, ${user.name.split(' ')[0]}`} subtitle={`Signed in on ${self?.deviceName}`}>
        <Link to="/receive" className="btn-secondary"><FileDown className="h-4 w-4" /> Receive files</Link>
        {!deviceScoped && (
          <Link to="/pairing" className="btn-primary"><QrCode className="h-4 w-4" /> Pair new device</Link>
        )}
      </PageHeader>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat icon={Smartphone} label="Devices online" value={`${online}/${devices.length}`} />
        <Stat icon={ClipboardList} label="Clipboard entries" value={clips.length} />
        <Stat icon={FileUp} label="Active transfers" value={active.length} />
        <Stat icon={Activity} label="Temporary cloud files" value={cloudFiles.length} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 font-semibold">Quick share</h2>
          <QuickShare />
        </section>

        <section className="card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Send a file</h2>
            {otherDevices.length > 0 && <TargetPicker />}
          </div>
          {otherDevices.length > 0 ? <DropZone compact /> : <QuickShareCard compact />}
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">Connected devices</h2>
          <ul className="space-y-2">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <DeviceIcon type={d.deviceType} className="h-5 w-5 text-slate-500" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{d.deviceName}{d.id === self?.id && <span className="ml-2 text-xs text-brand-600">This device</span>}</p>
                  <p className="text-xs text-slate-500">{d.connectionStatus === 'online' ? 'Active now' : `Last active ${timeAgo(d.lastActive)}`}</p>
                </div>
                <StatusDot online={d.connectionStatus === 'online'} />
              </li>
            ))}
          </ul>
          {devices.length < 2 && !deviceScoped && (
            <p className="mt-3 text-sm text-slate-500">Only one device so far. <Link to="/pairing" className="font-medium text-brand-600">Pair another</Link> to start syncing.</p>
          )}
        </section>

        <section className="card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Recent clipboard</h2>
            <Link to="/clipboard" className="text-sm font-medium text-brand-600">View all</Link>
          </div>
          {clips.length ? (
            <ul className="space-y-2">{clips.slice(0, 3).map((c) => <ClipItem key={c.id} clip={c} preview />)}</ul>
          ) : (
            <EmptyState icon={ClipboardList} title="Nothing shared yet" text="Text you share appears here on all your devices." />
          )}
        </section>

        <section className="card lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Active transfers</h2>
            <Link to="/activity" className="text-sm font-medium text-brand-600">Transfer activity</Link>
          </div>
          {active.length || cloudFiles.length ? (
            <div className="space-y-3">
              {active.length > 0 && <TransferList items={active} />}
              {cloudFiles.length > 0 && <CloudFileList files={cloudFiles} />}
            </div>
          ) : (
            <EmptyState icon={FileUp} title="No active transfers" text="Files in progress show up here. Nothing is stored after a transfer ends." />
          )}
        </section>

        <section className="card lg:col-span-2">
          <h2 className="mb-3 font-semibold">Recent activity</h2>
          {activity.length ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {activity.slice(0, 6).map((a) => (
                <li key={a.id} className="flex justify-between gap-3 py-2 text-sm">
                  <span className="truncate">{a.text}</span>
                  <span className="shrink-0 text-xs text-slate-500">{timeAgo(a.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-4 text-center text-sm text-slate-500">Activity from this session will appear here.</p>
          )}
        </section>
      </div>
    </div>
  );
}
