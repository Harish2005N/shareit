import { Link } from 'react-router-dom';
import { ClipboardCopy, Clock, Moon, QrCode, ShieldCheck, Sun, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';

const FEATURES = [
  { icon: ClipboardCopy, title: 'Universal clipboard', text: 'Copy on your laptop, paste on your phone. Text, links and code sync in real time.' },
  { icon: Zap, title: 'Direct file transfer', text: 'Files travel device-to-device over WebRTC. They never need to touch a server.' },
  { icon: Clock, title: 'Never a cloud drive', text: 'If a direct link fails, a private temporary copy is auto-deleted within 5 minutes. Always.' },
  { icon: QrCode, title: 'Pair with a scan', text: 'Add a device by scanning a short-lived QR code and approving it from your account.' },
  { icon: ShieldCheck, title: 'Private by design', text: 'Signed, short-lived download links. Revoke any device instantly.' },
];

export default function Landing() {
  const { user } = useAuth();
  const { dark, toggle } = useTheme();
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5">
        <div className="flex items-center gap-2 text-lg font-bold">
          <img src="/icon.svg" alt="" className="h-8 w-8" /> SyncDrop
        </div>
        <nav className="flex items-center gap-2">
          <button onClick={toggle} className="btn-ghost !p-2" aria-label="Toggle theme">
            {dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>
          {user ? (
            <Link to="/dashboard" className="btn-primary">Open app</Link>
          ) : (
            <>
              <Link to="/receive" className="btn-ghost">Receive files</Link>
              <Link to="/login" className="btn-ghost">Sign in</Link>
              <Link to="/register" className="btn-primary">Get started</Link>
            </>
          )}
        </nav>
      </header>

      <section className="mx-auto max-w-4xl px-4 pb-16 pt-14 text-center md:pt-24">
        <span className="badge bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-400">Clipboard + files, across every device</span>
        <h1 className="mt-5 text-4xl font-bold tracking-tight md:text-6xl">
          Move anything between your devices, <span className="text-brand-600">instantly.</span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-600 dark:text-slate-400">
          SyncDrop shares text, links, code and files between your laptop, phone and tablet. Direct when possible, with temporary storage that deletes itself in five minutes.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link to={user ? '/dashboard' : '/register'} className="btn-primary !px-6 !py-3">Start syncing free</Link>
          <Link to="/receive" className="btn-secondary !px-6 !py-3">Receive with code / QR</Link>
          <Link to="/login" className="btn-ghost !px-6 !py-3">Sign in</Link>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-20 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.title} className="card">
            <div className="mb-3 inline-flex rounded-xl bg-brand-50 p-2.5 text-brand-600 dark:bg-brand-500/10">
              <f.icon className="h-5 w-5" />
            </div>
            <h3 className="font-semibold">{f.title}</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{f.text}</p>
          </div>
        ))}
      </section>

      <footer className="border-t border-slate-200 py-6 text-center text-sm text-slate-500 dark:border-slate-800">
        SyncDrop · Transfers are temporary by design.
      </footer>
    </div>
  );
}
