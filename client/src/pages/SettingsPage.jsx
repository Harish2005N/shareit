import { LogOut, Moon, Sun } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useSync } from '../context/SyncContext.jsx';
import { PageHeader } from '../components/ui.jsx';
import { formatBytes } from '../utils/format.js';

function Row({ title, text, children }) {
  return (
    <div className="flex items-center justify-between gap-4 py-4">
      <div>
        <p className="text-sm font-medium">{title}</p>
        {text && <p className="text-xs text-slate-500 dark:text-slate-400">{text}</p>}
      </div>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const { user, logout, deviceScoped } = useAuth();
  const { dark, toggle } = useTheme();
  const { autoAccept, setAutoAccept, config, self } = useSync();
  const navigate = useNavigate();

  return (
    <div className="fade-up mx-auto max-w-2xl">
      <PageHeader title="Profile & settings" />

      <section className="card mb-6">
        <h2 className="mb-2 font-semibold">Profile</h2>
        <dl className="grid grid-cols-[auto,1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-slate-500">Name</dt><dd>{user.name}</dd>
          <dt className="text-slate-500">Email</dt><dd className="break-all">{user.email}</dd>
          <dt className="text-slate-500">This device</dt><dd>{self?.deviceName}{deviceScoped && ' (paired via QR)'}</dd>
        </dl>
      </section>

      <section className="card mb-6 divide-y divide-slate-100 dark:divide-slate-800 !py-1">
        <Row title="Dark theme" text="Easier on the eyes at night.">
          <button className="btn-secondary" onClick={toggle}>{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{dark ? 'Light' : 'Dark'}</button>
        </Row>
        <Row title="Auto-accept direct files" text="Skip the confirmation for files sent from your own devices. Off by default.">
          <button
            role="switch"
            aria-checked={autoAccept}
            aria-label="Auto-accept direct files"
            onClick={() => setAutoAccept(!autoAccept)}
            className={`relative h-6 w-11 rounded-full transition ${autoAccept ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-700'}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${autoAccept ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        </Row>
      </section>

      <section className="card mb-6">
        <h2 className="mb-2 font-semibold">Server limits</h2>
        <ul className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
          <li>Max file size: {formatBytes(config.maxFileSizeBytes)}</li>
          <li>Temporary cloud fallback: {config.storageAvailable ? `on, files deleted after ${Math.round(config.fileTtlSeconds / 60)} min` : 'not configured'}</li>
          <li>Clipboard history retention: {config.clipboardRetentionDays} days</li>
        </ul>
      </section>

      <button className="btn-secondary w-full" onClick={async () => { await logout(); navigate('/'); }}>
        <LogOut className="h-4 w-4" /> Sign out everywhere
      </button>
      <p className="mt-2 text-center text-xs text-slate-500">Signing out ends all sessions for your account, including paired devices.</p>
    </div>
  );
}
