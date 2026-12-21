import { Loader2, Laptop, Monitor, Smartphone, Tablet, HelpCircle } from 'lucide-react';

export const Spinner = ({ className = 'h-5 w-5' }) => <Loader2 className={`animate-spin ${className}`} aria-label="Loading" />;

export const PageSpinner = () => (
  <div className="flex min-h-[40vh] items-center justify-center text-brand-600">
    <Spinner className="h-8 w-8" />
  </div>
);

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, children }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <div className="mb-3 rounded-2xl bg-slate-100 p-3 text-slate-400 dark:bg-slate-800">
        <Icon className="h-6 w-6" />
      </div>
      <p className="font-medium">{title}</p>
      {text && <p className="mt-1 max-w-xs text-sm text-slate-500 dark:text-slate-400">{text}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export const StatusDot = ({ online }) => (
  <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
    <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
    {online ? 'Online' : 'Offline'}
  </span>
);

const ICONS = { desktop: Monitor, laptop: Laptop, phone: Smartphone, tablet: Tablet };
export function DeviceIcon({ type, className = 'h-5 w-5' }) {
  const Icon = ICONS[type] || HelpCircle;
  return <Icon className={className} />;
}

export const ProgressBar = ({ value, tone = 'brand' }) => (
  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
    <div className={`h-full rounded-full transition-all ${tone === 'green' ? 'bg-emerald-500' : 'bg-brand-600'}`} style={{ width: `${value}%` }} />
  </div>
);
