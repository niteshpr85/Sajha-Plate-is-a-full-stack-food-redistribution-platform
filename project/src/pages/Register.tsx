import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AREAS } from '@/lib/store';
import { API_BASE } from '@/lib/context';
import { User, Building2, Mail, Phone, MapPin, Lock, ShieldCheck, ArrowRight } from 'lucide-react';
import type { Role } from '@/lib/types';

export default function Register() {
  const [role, setRole] = useState<Role>('donor');
  const [form, setForm] = useState({
    name: '',
    organization: '',
    email: '',
    phone: '',
    area: AREAS[0].name,
    password: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const orgLabel = role === 'donor'
    ? 'Restaurant / Catering / Organization'
    : role === 'ngo' ? 'NGO name' : 'Organization / community group (optional)';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');

    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = 'Name is required';
    if (role !== 'volunteer' && !form.organization.trim()) errs.organization = orgLabel + ' is required';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email)) errs.email = 'Enter a valid email';
    if (form.phone.trim().length < 6) errs.phone = 'Enter a valid phone number';
    if (form.password.length < 8) errs.password = 'Password must be at least 8 characters';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    try {
      setSubmitting(true);
      const response = await fetch(`${API_BASE}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          role,
          name: form.name.trim(),
          organization: form.organization.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          area: form.area,
          password: form.password,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.ok) {
        setServerError(data.message || 'Registration failed. Please try again.');
        return;
      }

      setDone(true);
    } catch {
      setServerError('Could not connect to backend server. Make sure python app.py is running.');
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="card p-8 text-center">
          <div className="w-14 h-14 rounded-2xl bg-amber-400/15 text-amber-600 flex items-center justify-center mx-auto mb-4">
            <ShieldCheck size={28} />
          </div>
          <h1 className="font-serif text-2xl font-semibold text-forest-900">Account created — pending verification</h1>
          <p className="text-forest-600 mt-2 text-sm">
            Your registration has been saved with status <strong>Pending verification</strong>. After admin approval,
            you can use the dashboard features for your selected role.
          </p>
          <div className="flex gap-2 justify-center mt-6">
            <Link to="/login" className="btn-primary">Go to login <ArrowRight size={15} /></Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <div className="card p-6 sm:p-8">
        <h1 className="font-serif text-2xl font-semibold text-forest-900 mb-1">Create your account</h1>
        <p className="text-sm text-forest-500 mb-5">Choose your role to get started.</p>

        <div className="grid grid-cols-3 gap-2 mb-5">
          {(['donor', 'ngo', 'volunteer'] as Role[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={`px-4 py-3 rounded-xl border text-sm font-semibold transition-all ${role === r ? 'border-forest-600 bg-forest-50 text-forest-800 ring-1 ring-forest-500' : 'border-cream-200 text-forest-600 hover:bg-cream-50'}`}
            >
              {r === 'donor' ? 'I am a donor' : r === 'ngo' ? 'I am an NGO' : 'I volunteer'}
              <span className="block text-[10px] font-normal text-forest-500 mt-0.5">
                {r === 'donor' ? 'Restaurant / Caterer' : r === 'ngo' ? 'Nonprofit / Shelter' : 'Pickup coordination'}
              </span>
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field icon={<User size={15} />} label="Full name" error={errors.name}>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ramesh Tamang" />
          </Field>
          <Field icon={<Building2 size={15} />} label={orgLabel} error={errors.organization}>
            <input className="input" value={form.organization} onChange={(e) => setForm({ ...form, organization: e.target.value })} placeholder={role === 'donor' ? 'Himalayan Kitchen' : role === 'ngo' ? 'Community Care Nepal' : 'Optional'} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field icon={<Mail size={15} />} label="Email" error={errors.email}>
              <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@example.com" />
            </Field>
            <Field icon={<Phone size={15} />} label="Phone" error={errors.phone}>
              <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91-98XXXXXXXX" />
            </Field>
          </div>
          <Field icon={<MapPin size={15} />} label="Area">
            <select className="input" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })}>
              {AREAS.map((a) => <option key={a.name}>{a.name}</option>)}
            </select>
          </Field>
          <Field icon={<Lock size={15} />} label="Password" error={errors.password}>
            <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="At least 8 characters" />
          </Field>

          {serverError && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {serverError}
            </p>
          )}

          <button type="submit" disabled={submitting} className="btn-primary w-full mt-2">
            {submitting ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <p className="text-xs text-forest-500 mt-4 text-center">
          Already have an account? <Link to="/login" className="font-semibold text-forest-700 underline underline-offset-2">Log in</Link>
        </p>
      </div>
    </div>
  );
}

function Field({ icon, label, error, children }: { icon: React.ReactNode; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label flex items-center gap-1.5 text-forest-700">
        <span className="text-forest-500">{icon}</span> {label}
      </label>
      {children}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
}