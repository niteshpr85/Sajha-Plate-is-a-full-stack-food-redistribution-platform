import { useEffect, type ReactNode } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  ClipboardList,
  HandHeart,
  LayoutDashboard,
  Package,
  Settings,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '@/lib/context';
import Badge from '@/components/Badge';
import { useI18n } from '@/lib/i18n';

export interface DashboardNavItem {
  label: string;
  href: string;
  icon?: typeof LayoutDashboard;
}

interface DashboardLayoutProps {
  title: string;
  subtitle: string;
  roleLabel: string;
  status?: ReactNode;
  actions?: ReactNode;
  navItems: DashboardNavItem[];
  children: ReactNode;
  toast?: string;
  onToastDismiss?: () => void;
}

const defaultIcons = [LayoutDashboard, Package, ClipboardList, BarChart3, Users, Settings];

export default function DashboardLayout({
  title,
  subtitle,
  roleLabel,
  status,
  actions,
  navItems,
  children,
  toast,
  onToastDismiss,
}: DashboardLayoutProps) {
  const { user } = useApp();
  const { t } = useI18n();

  useEffect(() => {
    if (!toast || !onToastDismiss) return;
    const timer = window.setTimeout(onToastDismiss, 4500);
    return () => window.clearTimeout(timer);
  }, [toast, onToastDismiss]);

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#f7f8f4]">
      <div className="mx-auto flex max-w-[1600px] gap-0 lg:gap-6 lg:px-6">
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-60 shrink-0 flex-col border-r border-cream-200 bg-white px-4 py-6 lg:flex">
          <Link to="/" className="mb-7 flex items-center gap-3 px-2">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-forest-700 text-white shadow-soft">
              <HandHeart size={21} />
            </span>
            <span>
              <span className="block font-serif text-base font-semibold leading-5 text-forest-950">Sajha Plate</span>
              <span className="text-[10px] uppercase tracking-[0.12em] text-forest-500">{t('dashboard.workspace')}</span>
            </span>
          </Link>
          <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-forest-400">{t('dashboard.workspace')}</p>
          <nav aria-label={`${roleLabel} ${t('dashboard.sections')}`} className="space-y-1">
            {navItems.map((item, index) => {
              const Icon = item.icon ?? defaultIcons[index % defaultIcons.length];
              return (
                <a
                  key={item.href}
                  href={item.href}
                  className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                    index === 0
                      ? 'bg-forest-50 text-forest-800'
                      : 'text-forest-600 hover:bg-cream-50 hover:text-forest-900'
                  }`}
                >
                  <Icon size={17} className={index === 0 ? 'text-forest-600' : 'text-forest-400 group-hover:text-forest-600'} />
                  {item.label}
                </a>
              );
            })}
          </nav>
          <div className="mt-auto rounded-2xl bg-forest-800 p-4 text-cream-50">
            <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl bg-white/10">
              <HandHeart size={18} className="text-amber-400" />
            </div>
            <p className="font-serif text-base font-semibold">{t('dashboard.goodFood')}</p>
            <p className="mt-1 text-xs leading-5 text-cream-100/70">{t('dashboard.care')}</p>
            <Link to="/how-it-works" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200">
              {t('dashboard.how')} <ArrowUpRight size={13} />
            </Link>
          </div>
        </aside>

        <div className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-7 lg:px-0 lg:py-8">
          <header className="mb-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Badge tone="green">{roleLabel} workspace</Badge>
                  {status}
                </div>
                <h1 className="font-serif text-2xl font-semibold tracking-tight text-forest-950 sm:text-3xl">{title}</h1>
                <p className="mt-1 text-sm text-forest-600">{subtitle}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">{actions}</div>
            </div>
          </header>

          <nav aria-label={t('dashboard.sections')} className="-mx-4 mb-5 flex gap-2 overflow-x-auto border-y border-cream-200 bg-white px-4 py-2 sm:-mx-6 sm:px-6 lg:hidden">
            {navItems.map((item) => (
              <a key={item.href} href={item.href} className="shrink-0 rounded-lg px-3 py-2 text-xs font-semibold text-forest-700 hover:bg-forest-50">
                {item.label}
              </a>
            ))}
          </nav>

          {user && (
            <div className="mb-5 flex items-center gap-3 rounded-2xl border border-cream-200 bg-white px-4 py-3 shadow-soft">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-forest-100 font-serif text-lg font-semibold text-forest-800">
                {user.name.charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-forest-900">{user.name}</p>
                <p className="truncate text-xs text-forest-500">{user.organization || t(`roles.${user.role}`)} · {user.area}</p>
              </div>
            </div>
          )}
          {children}
        </div>
      </div>
      {toast && (
        <div role="status" className="fixed right-4 top-20 z-50 flex max-w-sm items-center gap-3 rounded-xl border border-forest-200 bg-white px-4 py-3 text-sm font-medium text-forest-800 shadow-card">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-forest-100 text-forest-700">
            <HandHeart size={15} />
          </span>
          <span className="flex-1">{toast}</span>
          <button type="button" onClick={onToastDismiss} aria-label={t('dashboard.dismiss')} className="text-forest-400 hover:text-forest-800">×</button>
        </div>
      )}
    </div>
  );
}
