import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { apiFetch, mapApiUser, saveAuthToken, useApp } from '@/lib/context';
import { Mail, Lock, ShieldCheck } from 'lucide-react';

export default function Login() {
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
      setErr('Please enter both email and password.');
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
        setErr(data.message || 'Invalid email or password.');
        return;
      }

      saveAuthToken(data.token || null);
      const loggedUser = mapApiUser(data.user);
      setSessionUser(loggedUser);
      nav(`/${loggedUser.role}`);
    } catch {
      setErr('Could not connect to backend server. Make sure python app.py is running.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <div className="card p-6 sm:p-8">
        <h1 className="font-serif text-2xl font-semibold text-forest-900 mb-1">Welcome back</h1>
        <p className="text-sm text-forest-500 mb-5">Log in to your Sajha Plate account.</p>

        <form onSubmit={submit} className="space-y-4" noValidate>
          <div>
            <label className="label flex items-center gap-1.5"><Mail size={15} className="text-forest-500" /> Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </div>
          <div>
            <label className="label flex items-center gap-1.5"><Lock size={15} className="text-forest-500" /> Password</label>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
          </div>
          {err && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</p>}
          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? 'Logging in...' : 'Log in'}
          </button>
        </form>

        <div className="mt-6 rounded-xl border border-cream-200 bg-cream-50/70 p-3 text-xs text-forest-600 flex items-start gap-2">
          <ShieldCheck size={16} className="text-forest-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-forest-800">Admin verification login</p>
            <p>Admin email: <code className="font-mono">admin@sajhaplate.org</code> · Password: <code className="font-mono">admin12345</code></p>
          </div>
        </div>

        <p className="text-xs text-forest-500 mt-5 text-center">
          New here? <Link to="/register" className="font-semibold text-forest-700 underline underline-offset-2">Create an account</Link>
        </p>
      </div>
    </div>
  );
}