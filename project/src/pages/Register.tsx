import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AREAS } from '@/lib/store';
import { API_BASE } from '@/lib/context';
import { User, Building2, Mail, Phone, MapPin, Lock, ShieldCheck, ArrowRight } from 'lucide-react';
import type { Role } from '@/lib/types';
import { useI18n } from '@/lib/i18n';

export default function Register() {
  const { t } = useI18n();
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
  const [preferredDays, setPreferredDays] = useState<string[]>([]);
  const [timeSlots, setTimeSlots] = useState<string[]>([]);
  const [photoData, setPhotoData] = useState('');
  const [coordinates, setCoordinates] = useState<{ lat: number; lng: number } | null>(null);
  const [volunteerError, setVolunteerError] = useState('');
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const slots = ['morning', 'afternoon', 'evening'];

  const orgLabel = role === 'donor'
    ? t('auth.organization')
    : role === 'ngo' ? t('auth.ngoName') : t('auth.optionalOrg');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');

    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = t('auth.nameRequired');
    if (role !== 'volunteer' && !form.organization.trim()) errs.organization = t('auth.organizationRequired', { name: orgLabel });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email)) errs.email = t('auth.validEmail');
    if (form.phone.trim().length < 6) errs.phone = t('auth.validPhone');
    if (form.password.length < 8) errs.password = t('auth.passwordLength');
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
          preferredDays: role === 'volunteer' ? preferredDays : undefined,
          timeSlots: role === 'volunteer' ? timeSlots : undefined,
          photoData: role === 'volunteer' ? photoData : undefined,
          lat: coordinates?.lat,
          lng: coordinates?.lng,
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
          <h1 className="font-serif text-2xl font-semibold text-forest-900">{t('auth.accountCreated')}</h1>
          <p className="text-forest-600 mt-2 text-sm">
            {t('auth.pendingMessage')}
          </p>
          <div className="flex gap-2 justify-center mt-6">
            <Link to="/login" className="btn-primary">{t('auth.goLogin')} <ArrowRight size={15} /></Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <div className="card p-6 sm:p-8">
        <h1 className="font-serif text-2xl font-semibold text-forest-900 mb-1">{t('auth.createTitle')}</h1>
        <p className="text-sm text-forest-500 mb-5">{t('auth.chooseRole')}</p>

        <div className="grid grid-cols-3 gap-2 mb-5">
          {(['donor', 'ngo', 'volunteer'] as Role[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={`px-4 py-3 rounded-xl border text-sm font-semibold transition-all ${role === r ? 'border-forest-600 bg-forest-50 text-forest-800 ring-1 ring-forest-500' : 'border-cream-200 text-forest-600 hover:bg-cream-50'}`}
            >
              {r === 'donor' ? t('auth.donor') : r === 'ngo' ? t('auth.ngo') : t('auth.volunteer')}
              <span className="block text-[10px] font-normal text-forest-500 mt-0.5">
                {r === 'donor' ? t('auth.restaurant') : r === 'ngo' ? t('auth.nonprofit') : t('auth.pickup')}
              </span>
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field icon={<User size={15} />} label={t('auth.fullName')} htmlFor="register-name" error={errors.name}>
            <input id="register-name" autoComplete="name" required className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ramesh Tamang" />
          </Field>
          <Field icon={<Building2 size={15} />} label={orgLabel} htmlFor="register-organization" error={errors.organization}>
            <input id="register-organization" autoComplete="organization" className="input" value={form.organization} onChange={(e) => setForm({ ...form, organization: e.target.value })} placeholder={role === 'donor' ? 'Himalayan Kitchen' : role === 'ngo' ? 'Community Care Nepal' : t('auth.optionalOrg')} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field icon={<Mail size={15} />} label={t('auth.email')} htmlFor="register-email" error={errors.email}>
              <input id="register-email" autoComplete="email" required className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@example.com" />
            </Field>
            <Field icon={<Phone size={15} />} label={t('auth.phone')} htmlFor="register-phone" error={errors.phone}>
              <input id="register-phone" autoComplete="tel" required className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91-98XXXXXXXX" />
            </Field>
          </div>
          <Field icon={<MapPin size={15} />} label={t('auth.area')} htmlFor="register-area">
            <select id="register-area" className="input" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })}>
              {AREAS.map((a) => <option key={a.name}>{a.name}</option>)}
            </select>
          </Field>
          <Field icon={<Lock size={15} />} label={t('auth.password')} htmlFor="register-password" error={errors.password}>
            <input id="register-password" autoComplete="new-password" required className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="At least 8 characters" />
          </Field>

          {role === 'volunteer' && (
            <section className="space-y-4 rounded-xl border border-cream-200 bg-cream-50 p-4" aria-labelledby="volunteer-preferences-title">
              <h2 id="volunteer-preferences-title" className="font-semibold text-forest-900">{t('volunteer.profilePreferences')}</h2>
              <fieldset>
                <legend className="label">{t('volunteer.preferredDays')}</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {days.map((day) => (
                    <label key={day} className="flex items-center gap-2 text-sm text-forest-700">
                      <input
                        type="checkbox"
                        checked={preferredDays.includes(day)}
                        onChange={(event) => setPreferredDays((current) => event.target.checked ? [...current, day] : current.filter((value) => value !== day))}
                      />
                      {t(`volunteer.days.${day.toLowerCase()}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="label">{t('volunteer.timeSlots')}</legend>
                <div className="flex flex-wrap gap-3">
                  {slots.map((slot) => (
                    <label key={slot} className="flex items-center gap-2 text-sm text-forest-700">
                      <input
                        type="checkbox"
                        checked={timeSlots.includes(slot)}
                        onChange={(event) => setTimeSlots((current) => event.target.checked ? [...current, slot] : current.filter((value) => value !== slot))}
                      />
                      {t(`volunteer.slots.${slot}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Field icon={<User size={15} />} label={t('volunteer.profilePhoto')} htmlFor="volunteer-photo">
                <input
                  id="volunteer-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="input"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    setVolunteerError('');
                    if (!file) return;
                    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
                      setVolunteerError(t('volunteer.photoError'));
                      event.target.value = '';
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => setPhotoData(typeof reader.result === 'string' ? reader.result : '');
                    reader.onerror = () => setVolunteerError(t('volunteer.photoError'));
                    reader.readAsDataURL(file);
                  }}
                />
              </Field>
              <div>
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  onClick={() => {
                    if (!navigator.geolocation) {
                      setVolunteerError(t('volunteer.locationUnavailable'));
                      return;
                    }
                    navigator.geolocation.getCurrentPosition(
                      (position) => {
                        setCoordinates({ lat: position.coords.latitude, lng: position.coords.longitude });
                        setVolunteerError('');
                      },
                      () => setVolunteerError(t('volunteer.locationDenied')),
                      { enableHighAccuracy: false, timeout: 10000 }
                    );
                  }}
                >
                  {t('volunteer.saveApproximateLocation')}
                </button>
                <p className="mt-1 text-xs text-forest-500">{coordinates ? t('volunteer.locationSaved') : t('volunteer.locationHelp')}</p>
              </div>
              {volunteerError && <p role="alert" className="text-sm text-red-700">{volunteerError}</p>}
            </section>
          )}

          {serverError && (
            <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-300 rounded-lg px-3 py-2">
              {serverError}
            </p>
          )}

          <button type="submit" disabled={submitting} className="btn-primary w-full mt-2">
            {submitting ? t('auth.creating') : t('auth.create')}
          </button>
        </form>

        <p className="text-xs text-forest-500 mt-4 text-center">
          {t('auth.haveAccount')} <Link to="/login" className="font-semibold text-forest-700 underline underline-offset-2">{t('auth.login')}</Link>
        </p>
      </div>
    </div>
  );
}

function Field({ icon, label, htmlFor, error, children }: { icon: React.ReactNode; label: string; htmlFor: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="label flex items-center gap-1.5 text-forest-700">
        <span className="text-forest-500">{icon}</span> {label}
      </label>
      {children}
      {error && <p className="text-xs text-red-700 mt-1" role="alert">{error}</p>}
    </div>
  );
}