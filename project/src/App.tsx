import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AppProvider, useApp } from '@/lib/context';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Home from '@/pages/Home';
import HowItWorks from '@/pages/HowItWorks';
import Impact from '@/pages/Impact';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import DonorDashboard from '@/pages/DonorDashboard';
import NgoDashboard from '@/pages/NgoDashboard';
import VolunteerDashboard from '@/pages/VolunteerDashboard';
import { RotateCcw } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import ConfirmDialog from '@/components/ConfirmDialog';
import ChatWidget from '@/components/ChatWidget';
import { TranslationProvider, useI18n } from '@/lib/i18n';

const AdminDashboard = lazy(() => import('@/pages/AdminDashboard'));

function Shell() {
  const { user, reset } = useApp();
  const { t } = useI18n();
  const loc = useLocation();
  const nav = useNavigate();
  const [showReset, setShowReset] = useState(false);

  const protectedRoute = (path: string, el: React.ReactNode, role: string) => {
    if (!user) return <Navigate to="/login" replace state={{ from: path }} />;
    if (user.role !== role) return <Navigate to={`/${user.role}`} replace />;
    return el;
  };

  const isAuthPage = loc.pathname === '/login' || loc.pathname === '/register';

  return (
    <div className="min-h-screen flex flex-col bg-cream-50">
      <a className="skip-link" href="#main-content">{t('accessibility.skip')}</a>
      <Header />
      <main id="main-content" className="flex-1" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/how-it-works" element={<HowItWorks />} />
          <Route path="/impact" element={<Impact />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/donor" element={protectedRoute('/donor', <DonorDashboard />, 'donor')} />
          <Route path="/ngo" element={protectedRoute('/ngo', <NgoDashboard />, 'ngo')} />
          <Route
            path="/admin"
            element={protectedRoute(
              '/admin',
              <Suspense fallback={<div className="mx-auto max-w-7xl px-6 py-10"><div className="h-8 w-64 animate-pulse rounded-lg bg-cream-200" /><div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">{[1, 2, 3, 4].map((item) => <div key={item} className="h-32 animate-pulse rounded-2xl bg-white" />)}</div></div>}>
                <AdminDashboard />
              </Suspense>,
              'admin'
            )}
          />
          <Route path="/volunteer" element={protectedRoute('/volunteer', <VolunteerDashboard />, 'volunteer')} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />

      {!isAuthPage && (
        <button
          onClick={() => setShowReset(true)}
          className="fixed bottom-4 right-4 z-30 btn-secondary text-xs shadow-card bg-white/90 backdrop-blur"
          aria-label={t('app.reset')}
        >
          <RotateCcw size={14} /> {t('app.reset')}
        </button>
      )}

      <ConfirmDialog
        open={showReset}
        title={t('app.resetTitle')}
        message={t('app.resetMessage')}
        tone="danger"
        confirmLabel={t('app.resetConfirm')}
        onConfirm={() => { reset(); setShowReset(false); nav('/'); }}
        onCancel={() => setShowReset(false)}
      />
      <ChatWidget />
    </div>
  );
}

export default function App() {
  return (
    <TranslationProvider>
      <AppProvider>
        <BrowserRouter>
          <Shell />
        </BrowserRouter>
      </AppProvider>
    </TranslationProvider>
  );
}
