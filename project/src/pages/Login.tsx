import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { apiFetch, mapApiUser, saveAuthToken, useApp } from '@/lib/context';
import { Mail, Lock } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

export default function Login() {
  const { t } = useI18n();
  const { setSessionUser } = useApp();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');

    if (!email.trim() || !password) {
      setErr(t('auth.bothRequired'));
      return;
    }

    try {
      setLoading(true);
      const res = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.ok) {
        setErr(data.message || t('auth.invalidCredentials'));
        return;
      }

      saveAuthToken(data.token || null);
      const loggedUser = mapApiUser(data.user);
      setSessionUser(loggedUser);
      nav(`/${loggedUser.role}`);
    } catch {
      setErr(t('auth.connectionError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <div className="card p-6 sm:p-8">
        <h1 className="font-serif text-2xl font-semibold text-forest-900 mb-1">{t('auth.welcome')}</h1>
        <p className="text-sm text-forest-500 mb-5">{t('auth.loginIntro')}</p>

        <form onSubmit={submit} className="space-y-4" noValidate>
          <div>
            <label className="label flex items-center gap-1.5" htmlFor="login-email"><Mail size={15} aria-hidden="true" /> {t('auth.email')}</label>
            <input id="login-email" autoComplete="email" required className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </div>
          <div>
            <label className="label flex items-center gap-1.5" htmlFor="login-password"><Lock size={15} aria-hidden="true" /> {t('auth.password')}</label>
            <input id="login-password" autoComplete="current-password" required className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
          </div>
          {err && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-300 rounded-lg px-3 py-2">{err}</p>}
          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? t('auth.loggingIn') : t('auth.login')}
          </button>
        </form>

        <p className="text-xs text-forest-500 mt-5 text-center">
          {t('auth.newHere')} <Link to="/register" className="font-semibold text-forest-700 underline underline-offset-2">{t('auth.createAccount')}</Link>
        </p>
      </div>
    </div>
  );
}
