import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, HandHeart, ChevronDown, LogOut, Home, BarChart3, LayoutDashboard } from 'lucide-react';
import { useApp } from '@/lib/context';
import NotificationBell from './NotificationBell';
import Badge from './Badge';
import { useI18n } from '@/lib/i18n';

export default function Header() {
  const { user, logout } = useApp();
  const { language, setLanguage, largeText, setLargeText, simpleLanguage, setSimpleLanguage, t } = useI18n();
  const [menu, setMenu] = useState(false);
  const [dashMenu, setDashMenu] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();

  const go = (p: string) => {
    setMenu(false);
    nav(p);
  };

  const dashPath = user ? `/${user.role}` : '/login';

  const links = [
    { to: '/', label: t('nav.home') },
    { to: '/how-it-works', label: t('nav.how') },
    { to: '/impact', label: t('nav.impact') },
  ];

  const languageControl = (
    <label className="flex items-center gap-1.5 text-xs font-medium text-forest-700">
      <span className="sr-only">{t('nav.languageSelect')}</span>
      <select
        className="input min-h-10 w-auto px-2 py-1 text-sm"
        value={language}
        onChange={(event) => setLanguage(event.target.value as 'en' | 'hi')}
        aria-label={t('nav.languageSelect')}
      >
        <option value="en">English</option>
        <option value="hi">हिन्दी</option>
      </select>
    </label>
  );

  const accessibilityControls = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-forest-700">
      <label className="inline-flex items-center gap-1.5">
        <input type="checkbox" checked={largeText} onChange={(event) => setLargeText(event.target.checked)} />
        {t('accessibility.largeText')}
      </label>
      <label className="inline-flex items-center gap-1.5">
        <input type="checkbox" checked={simpleLanguage} onChange={(event) => setSimpleLanguage(event.target.checked)} />
        {t('accessibility.simple')}
      </label>
    </div>
  );

  return (
    <header className="sticky top-0 z-40 bg-cream-50/85 backdrop-blur-md border-b border-cream-200">
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-2">
        <Link to="/" onClick={() => setMenu(false)} aria-label="Sajha Plate home" className="flex items-center gap-2 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-forest-600 text-white flex items-center justify-center shadow-soft">
            <HandHeart size={20} />
          </div>
          <div className="text-left leading-tight">
            <div className="font-serif font-semibold text-forest-900 text-lg">Sajha Plate</div>
            <div className="text-[10px] uppercase tracking-wider text-forest-500 -mt-0.5">{t('home.surplus')}</div>
          </div>
        </Link>

        <nav aria-label={t('nav.main')} className="hidden md:flex items-center gap-1">
          {links.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              aria-current={loc.pathname === l.to ? 'page' : undefined}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${loc.pathname === l.to ? 'text-forest-900 bg-cream-100' : 'text-forest-600 hover:text-forest-900 hover:bg-cream-100'}`}
            >
              {l.label}
            </Link>
          ))}
          {user && (
            <div className="relative" onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDashMenu(false);
            }}>
              <button
                onClick={() => setDashMenu((v) => !v)}
                aria-expanded={dashMenu}
                aria-haspopup="true"
                aria-controls="dashboard-navigation-menu"
                className="px-3 py-2 rounded-lg text-sm font-medium text-forest-600 hover:text-forest-900 hover:bg-cream-100 flex items-center gap-1"
              >
                {t('nav.dashboard')} <ChevronDown size={14} />
              </button>
              {dashMenu && (
                <div id="dashboard-navigation-menu" className="absolute right-0 top-full mt-1 card py-1 w-44 shadow-card">
                  <Link to={dashPath} className="flex items-center gap-2 px-3 py-2 text-sm text-forest-700 hover:bg-cream-100 rounded-lg mx-1">
                    <LayoutDashboard size={15} /> {t('nav.myDashboard')}
                  </Link>
                  <Link to="/impact" className="flex items-center gap-2 px-3 py-2 text-sm text-forest-700 hover:bg-cream-100 rounded-lg mx-1">
                    <BarChart3 size={15} /> Impact
                  </Link>
                </div>
              )}
            </div>
          )}
        </nav>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="hidden md:block">{languageControl}</div>
          <div className="hidden md:block">{accessibilityControls}</div>
          {user && <NotificationBell />}
          {user ? (
            <div className="hidden sm:flex items-center gap-2">
              <Link to={dashPath} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-cream-100">
                <div className="w-8 h-8 rounded-full bg-forest-100 text-forest-700 flex items-center justify-center font-semibold text-sm">
                  {user.name.charAt(0)}
                </div>
                <div className="text-left leading-tight">
                  <div className="text-sm font-semibold text-forest-900">{user.name.split(' ')[0]}</div>
                  <div className="text-[10px] text-forest-500">{t(`roles.${user.role}`)}</div>
                </div>
              </Link>
              <button
                onClick={logout}
                className="p-2 rounded-lg text-forest-600 hover:bg-cream-100 hover:text-forest-900"
                aria-label={t('nav.logout')}
              >
                <LogOut size={18} />
              </button>
            </div>
          ) : (
            <>
              <Link to="/login" className="hidden sm:inline-flex btn-ghost">{t('nav.login')}</Link>
              <Link to="/register" className="hidden sm:inline-flex btn-primary">{t('nav.register')}</Link>
            </>
          )}
          <button
            className="md:hidden p-2 rounded-lg text-forest-700 hover:bg-cream-100"
            onClick={() => setMenu((v) => !v)}
            aria-label={menu ? t('nav.closeMenu') : t('nav.openMenu')}
            aria-expanded={menu}
            aria-controls="mobile-navigation"
          >
            {menu ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>

      {menu && (
        <nav id="mobile-navigation" aria-label={t('nav.mobile')} className="md:hidden border-t border-cream-200 bg-cream-50 px-4 py-3 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
            {languageControl}
            {accessibilityControls}
          </div>
          {links.map((l) => (
            <Link key={l.to} to={l.to} onClick={() => setMenu(false)} aria-current={loc.pathname === l.to ? 'page' : undefined} className={`block w-full text-left px-3 py-2 rounded-lg text-sm font-medium ${loc.pathname === l.to ? 'bg-cream-100 text-forest-900' : 'text-forest-600'}`}>
              {l.label}
            </Link>
          ))}
          {user ? (
            <>
              <button onClick={() => go(dashPath)} className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-forest-600 flex items-center gap-2">
                <Home size={15} /> {t('nav.dashboard')}
              </button>
              <button onClick={() => { logout(); setMenu(false); nav('/'); }} className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-red-600 flex items-center gap-2">
                <LogOut size={15} /> {t('nav.logout')}
              </button>
            </>
          ) : (
            <>
              <button onClick={() => go('/login')} className="w-full btn-secondary">{t('nav.login')}</button>
              <button onClick={() => go('/register')} className="w-full btn-primary">{t('nav.register')}</button>
            </>
          )}
          {user && user.status === 'pending' && (
            <div className="px-3 pt-2">
              <Badge tone="amber">{t('dashboard.pendingVerificationShort')}</Badge>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}
