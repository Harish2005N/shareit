import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Activity, ClipboardList, FileDown, FileUp, LayoutDashboard, LogOut, Moon, QrCode, Settings, Smartphone, Sun, Wifi, WifiOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useSync } from '../context/SyncContext.jsx';
import { PageSpinner } from '../components/ui.jsx';

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/clipboard', label: 'Clipboard', icon: ClipboardList },
  { to: '/files', label: 'Files', icon: FileUp },
  { to: '/receive', label: 'Receive', icon: FileDown },
  { to: '/devices', label: 'Devices', icon: Smartphone },
  { to: '/pairing', label: 'Pair device', icon: QrCode, fullOnly: true },
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/settings', label: 'Settings', icon: Settings },
];
// Bottom bar on mobile shows the five most-used destinations; the rest live under Settings/menu.
const MOBILE = ['/dashboard', '/clipboard', '/files', '/devices', '/settings'];

const linkCls = ({ isActive }) =>
  `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-400' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`;

export default function AppLayout() {
  const { user, logout, deviceScoped } = useAuth();
  const { dark, toggle } = useTheme();
  const { ready, bootstrapError, retryBootstrap, connected, self } = useSync();
  const navigate = useNavigate();
  const items = NAV.filter((n) => !(n.fullOnly && deviceScoped));

  const signOut = async () => {
    await logout();
    navigate('/');
  };

  return (
    <div className="min-h-screen md:flex">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2 text-lg font-bold">
          <img src="/icon.svg" alt="" className="h-8 w-8" /> SyncDrop
        </div>
        <nav className="flex-1 space-y-1" aria-label="Main">
          {items.map((n) => (
            <NavLink key={n.to} to={n.to} className={linkCls}>
              <n.icon className="h-5 w-5" /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <p className="truncate px-2 text-sm font-medium">{user?.name}</p>
          <p className="truncate px-2 text-xs text-slate-500">{self?.deviceName}</p>
          <button onClick={signOut} className="btn-ghost mt-2 w-full !justify-start">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/80 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80 md:px-8">
          <div className="flex items-center gap-2 font-bold md:hidden">
            <img src="/icon.svg" alt="" className="h-7 w-7" /> SyncDrop
          </div>
          <div className="hidden md:block" />
          <div className="flex items-center gap-2">
            <span className={`badge ${connected ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400' : bootstrapError ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400' : 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400'}`}>
              {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {connected ? 'Live' : bootstrapError ? 'Disconnected' : 'Connecting…'}
            </span>
            <button onClick={toggle} className="btn-ghost !p-2" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
              {dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <button onClick={signOut} className="btn-ghost !p-2 md:hidden" aria-label="Sign out">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-6 md:px-8 md:pb-10">
          {ready ? (
            <Outlet />
          ) : bootstrapError ? (
            <div className="card mx-auto mt-10 max-w-md text-center">
              <p className="font-semibold">Could not load your workspace</p>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{bootstrapError}</p>
              <button onClick={retryBootstrap} className="btn-primary mt-4">Try again</button>
            </div>
          ) : (
            <PageSpinner />
          )}
        </main>

        <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-slate-800 dark:bg-slate-900 md:hidden" aria-label="Mobile">
          {NAV.filter((n) => MOBILE.includes(n.to)).map((n) => (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${isActive ? 'text-brand-600' : 'text-slate-500'}`}>
              <n.icon className="h-5 w-5" /> {n.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
