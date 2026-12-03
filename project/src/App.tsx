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
import AdminDashboard from '@/pages/AdminDashboard';
import VolunteerDashboard from '@/pages/VolunteerDashboard';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import ConfirmDialog from '@/components/ConfirmDialog';
import ChatWidget from '@/components/ChatWidget';

function Shell() {
  const { user, reset } = useApp();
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
      <Header />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/how-it-works" element={<HowItWorks />} />
          <Route path="/impact" element={<Impact />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/donor" element={protectedRoute('/donor', <DonorDashboard />, 'donor')} />
          <Route path="/ngo" element={protectedRoute('/ngo', <NgoDashboard />, 'ngo')} />
          <Route path="/admin" element={protectedRoute('/admin', <AdminDashboard />, 'admin')} />
          <Route path="/volunteer" element={protectedRoute('/volunteer', <VolunteerDashboard />, 'volunteer')} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />

      {!isAuthPage && (
        <button
          onClick={() => setShowReset(true)}
          className="fixed bottom-4 right-4 z-30 btn-secondary text-xs shadow-card bg-white/90 backdrop-blur"
          aria-label="Reset demo data"
        >
          <RotateCcw size={14} /> Reset demo data
        </button>
      )}

      <ConfirmDialog
        open={showReset}
        title="Reset demo data?"
        message="This restores all demo accounts, offers, and records to their original state. Your changes will be lost."
        tone="danger"
        confirmLabel="Reset"
        onConfirm={() => { reset(); setShowReset(false); nav('/'); }}
        onCancel={() => setShowReset(false)}
      />
      <ChatWidget />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </AppProvider>
  );
}
