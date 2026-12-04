import type { LucideIcon } from 'lucide-react';

interface DashboardStatProps {
  label: string;
  value: string | number;
  detail?: string;
  icon: LucideIcon;
  tone?: 'green' | 'orange' | 'blue';
  loading?: boolean;
}

const toneStyles = {
  green: 'bg-forest-100 text-forest-700',
  orange: 'bg-amber-400/15 text-amber-700',
  blue: 'bg-sky-50 text-sky-700',
};

export default function DashboardStat({
  label,
  value,
  detail,
  icon: Icon,
  tone = 'green',
  loading = false,
}: DashboardStatProps) {
  return (
    <article className="group rounded-2xl border border-cream-200 bg-white p-4 shadow-soft transition duration-200 hover:-translate-y-0.5 hover:border-forest-200 hover:shadow-card sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium leading-5 text-forest-500 sm:text-sm">{label}</p>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${toneStyles[tone]}`}>
          <Icon size={18} />
        </span>
      </div>
      <p className="mt-4 font-serif text-3xl font-semibold tracking-tight text-forest-950 sm:text-4xl" aria-live="polite">
        {loading ? <span className="inline-block h-9 w-14 animate-pulse rounded-lg bg-cream-100" aria-label="Loading" /> : value}
      </p>
      {detail && <p className="mt-1 text-[11px] leading-4 text-forest-400 sm:text-xs">{detail}</p>}
    </article>
  );
}
