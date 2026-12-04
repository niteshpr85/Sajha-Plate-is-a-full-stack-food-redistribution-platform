import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, HandHeart, ChevronDown, LogOut, Home, BarChart3, LayoutDashboard } from 'lucide-react';
import { useApp } from '@/lib/context';
import NotificationBell from './NotificationBell';
import Badge from './Badge';

export default function Header() {
  const { user, logout } = useApp();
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
    { to: '/', label: 'Home' },
    { to: '/how-it-works', label: 'How it works' },
    { to: '/impact', label: 'Impact' },
  ];

  return (
    <header className="sticky top-0 z-40 bg-cream-50/85 backdrop-blur-md border-b border-cream-200">
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-2">
        <Link to="/" onClick={() => setMenu(false)} aria-label="Sajha Plate home" className="flex items-center gap-2 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-forest-600 text-white flex items-center justify-center shadow-soft">
            <HandHeart size={20} />
          </div>
          <div className="text-left leading-tight">
            <div className="font-serif font-semibold text-forest-900 text-lg">Sajha Plate</div>
            <div className="text-[10px] uppercase tracking-wider text-forest-500 -mt-0.5">Surplus food coordination</div>
          </div>
        </Link>

        <nav aria-label="Main navigation" className="hidden md:flex items-center gap-1">
          {links.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${loc.pathname === l.to ? 'text-forest-900 bg-cream-100' : 'text-forest-600 hover:text-forest-900 hover:bg-cream-100'}`}
            >
              {l.label}
            </Link>
          ))}
          {user && (
            <div className="relative">
              <button
                onClick={() => setDashMenu((v) => !v)}
                onBlur={() => setTimeout(() => setDashMenu(false), 150)}
                className="px-3 py-2 rounded-lg text-sm font-medium text-forest-600 hover:text-forest-900 hover:bg-cream-100 flex items-center gap-1"
              >
                Dashboard <ChevronDown size={14} />
              </button>
              {dashMenu && (
                <div className="absolute right-0 top-full mt-1 card py-1 w-44 shadow-card">
                  <Link to={dashPath} className="flex items-center gap-2 px-3 py-2 text-sm text-forest-700 hover:bg-cream-100 rounded-lg mx-1">
                    <LayoutDashboard size={15} /> My dashboard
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
          {user && <NotificationBell />}
          {user ? (
            <div className="hidden sm:flex items-center gap-2">
              <Link to={dashPath} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-cream-100">
                <div className="w-8 h-8 rounded-full bg-forest-100 text-forest-700 flex items-center justify-center font-semibold text-sm">
                  {user.name.charAt(0)}
                </div>
                <div className="text-left leading-tight">
                  <div className="text-sm font-semibold text-forest-900">{user.name.split(' ')[0]}</div>
                  <div className="text-[10px] text-forest-500 capitalize">{user.role}</div>
                </div>
              </Link>
              <button
                onClick={logout}
                className="p-2 rounded-lg text-forest-600 hover:bg-cream-100 hover:text-forest-900"
                aria-label="Sign out"
              >
                <LogOut size={18} />
              </button>
            </div>
          ) : (
            <>
              <Link to="/login" className="hidden sm:inline-flex btn-ghost">Log in</Link>
              <Link to="/register" className="hidden sm:inline-flex btn-primary">Get started</Link>
            </>
          )}
          <button
            className="md:hidden p-2 rounded-lg text-forest-700 hover:bg-cream-100"
            onClick={() => setMenu((v) => !v)}
            aria-label={menu ? 'Close menu' : 'Open menu'}
            aria-expanded={menu}
            aria-controls="mobile-navigation"
          >
            {menu ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>

      {menu && (
        <nav id="mobile-navigation" aria-label="Mobile navigation" className="md:hidden border-t border-cream-200 bg-cream-50 px-4 py-3 space-y-1">
          {links.map((l) => (
            <button key={l.to} onClick={() => go(l.to)} className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium ${loc.pathname === l.to ? 'bg-cream-100 text-forest-900' : 'text-forest-600'}`}>
              {l.label}
            </button>
          ))}
          {user ? (
            <>
              <button onClick={() => go(dashPath)} className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-forest-600 flex items-center gap-2">
                <Home size={15} /> Dashboard
              </button>
              <button onClick={() => { logout(); setMenu(false); nav('/'); }} className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-red-600 flex items-center gap-2">
                <LogOut size={15} /> Sign out
              </button>
            </>
          ) : (
            <>
              <button onClick={() => go('/login')} className="w-full btn-secondary">Log in</button>
              <button onClick={() => go('/register')} className="w-full btn-primary">Get started</button>
            </>
          )}
          {user && user.status === 'pending' && (
            <div className="px-3 pt-2">
              <Badge tone="amber">Pending verification</Badge>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}
