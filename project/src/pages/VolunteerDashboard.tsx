import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, useApp } from '@/lib/context';
import type { PickupRequest } from '@/lib/types';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import PickupTimeline from '@/components/PickupTimeline';
import DashboardLayout from '@/components/DashboardLayout';
import DashboardStat from '@/components/DashboardStat';
import { useI18n } from '@/lib/i18n';
import { CheckCircle2, Clock3, HandHeart, MapPin, PackageCheck, ShieldCheck, Users, X } from 'lucide-react';

interface VolunteerProfile {
  name: string;
  email: string;
  phone: string;
  area: string;
  preferredDays: string[];
  timeSlots: string[];
  photoData: string;
  available: boolean;
}

interface VolunteerActivity {
  id: string;
  requestId: string;
  status: string;
  reason: string;
  offerTitle: string;
  ngoOrganization: string;
  assignedAt: number | null;
  cancelledAt: number | null;
  completedAt: number | null;
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SLOTS = ['morning', 'afternoon', 'evening'];

export default function VolunteerDashboard() {
  const { user, refreshMe } = useApp();
  const { language, t } = useI18n();
  const [tasks, setTasks] = useState<PickupRequest[]>([]);
  const [history, setHistory] = useState<PickupRequest[]>([]);
  const [available, setAvailable] = useState(true);
  const [codeByTask, setCodeByTask] = useState<Record<string, string>>({});
  const [deliveryByTask, setDeliveryByTask] = useState<Record<string, { code: string; quantity: string; unit: string }>>({});
  const [profile, setProfile] = useState<VolunteerProfile | null>(null);
  const [stats, setStats] = useState({ totalDeliveries: 0, totalServings: 0 });
  const [activity, setActivity] = useState<VolunteerActivity[]>([]);
  const [profilePhoto, setProfilePhoto] = useState('');
  const [filters, setFilters] = useState({ category: '', urgency: '', maxDistance: '' });
  const [categoryOptions, setCategoryOptions] = useState<string[]>([]);
  const [cancelTask, setCancelTask] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [proofBusy, setProofBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const dismissToast = useCallback(() => setToast(''), []);

  const loadTasks = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (filters.category) params.set('category', filters.category);
      if (filters.urgency) params.set('urgency', filters.urgency);
      if (filters.maxDistance) params.set('maxDistance', filters.maxDistance);
      const query = params.toString();
      const [response, historyResponse, dashboardResponse, profileResponse] = await Promise.all([
        apiFetch(`/api/volunteer/tasks${query ? `?${query}` : ''}`),
        apiFetch('/api/requests'),
        apiFetch('/api/volunteer/dashboard'),
        apiFetch('/api/volunteer/profile'),
      ]);
      const data = await response.json();
      const historyData = await historyResponse.json();
      const dashboardData = await dashboardResponse.json();
      const profileData = await profileResponse.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load pickup tasks.');
      if (!historyResponse.ok || !historyData.ok) throw new Error(historyData.message || 'Could not load pickup history.');
      if (!dashboardResponse.ok || !dashboardData.ok) throw new Error(dashboardData.message || 'Could not load volunteer statistics.');
      if (!profileResponse.ok || !profileData.ok) throw new Error(profileData.message || 'Could not load volunteer profile.');
      const loadedTasks: PickupRequest[] = data.tasks || [];
      setTasks(loadedTasks);
      if (!filters.category) {
        const categories = [...new Set(loadedTasks.flatMap((task) => task.category ? [task.category] : []))];
        setCategoryOptions((current) => current.length ? current : categories);
      }
      setHistory(historyData.requests || []);
      setAvailable(Boolean(data.available));
      setStats({
        totalDeliveries: dashboardData.totalDeliveries || 0,
        totalServings: dashboardData.totalServings || 0,
      });
      setActivity(dashboardData.activity || []);
      setProfile(profileData.profile);
      setProfilePhoto(profileData.profile?.photoData || '');
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load pickup tasks.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    if (user?.role === 'volunteer' && user.status === 'verified') loadTasks();
  }, [user?.id, user?.role, user?.status, loadTasks]);

  const setAvailability = async () => {
    const next = !available;
    setBusy('availability');
    setError('');
    try {
      const response = await apiFetch('/api/volunteer/availability', {
        method: 'PATCH',
        body: JSON.stringify({ available: next }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not update availability.');
      setAvailable(next);
      await refreshMe();
      setToast(next ? t('volunteer.availabilityOn') : t('volunteer.availabilityOff'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update availability.');
    } finally {
      setBusy(null);
    }
  };

  const acceptTask = async (task: PickupRequest) => {
    setBusy(task.id);
    setError('');
    try {
      const response = await apiFetch(`/api/requests/${task.id}/assign-volunteer`, { method: 'PATCH' });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not accept this task.');
      await loadTasks();
      setToast(t('volunteer.taskAccepted'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not accept this task.');
    } finally {
      setBusy(null);
    }
  };

  const declineTask = async (task: PickupRequest) => {
    setBusy(task.id);
    setError('');
    try {
      const response = await apiFetch(`/api/requests/${task.id}/decline-volunteer`, {
        method: 'PATCH',
        body: JSON.stringify({}),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not decline this task.');
      await loadTasks();
      setToast(t('volunteer.declinedNotice'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not decline this task.');
    } finally {
      setBusy(null);
    }
  };

  const reportStatus = async (task: PickupRequest, status: string) => {
    setBusy(task.id);
    setError('');
    try {
      const response = await apiFetch(`/api/requests/${task.id}/volunteer-status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not update pickup status.');
      await loadTasks();
      setToast(t('volunteer.statusUpdated'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update pickup status.');
    } finally {
      setBusy(null);
    }
  };

  const cancelAssignment = async (taskId: string) => {
    if (cancelReason.trim().length < 3) {
      setError(t('volunteer.cancelReasonRequired'));
      return;
    }
    setBusy(taskId);
    setError('');
    try {
      const response = await apiFetch(`/api/requests/${taskId}/volunteer-cancel`, {
        method: 'PATCH',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not cancel this assignment.');
      setCancelTask(null);
      setCancelReason('');
      await loadTasks();
      setToast(t('volunteer.reassignNotice'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not cancel this assignment.');
    } finally {
      setBusy(null);
    }
  };

  const confirmPickup = async (task: PickupRequest) => {
    setBusy(task.id);
    setError('');
    try {
      const response = await apiFetch(`/api/requests/${task.id}/volunteer-pickup`, {
        method: 'PATCH',
        body: JSON.stringify({ code: codeByTask[task.id] || '' }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not confirm collection.');
      setCodeByTask((current) => ({ ...current, [task.id]: '' }));
      await loadTasks();
      setToast(t('volunteer.pickupConfirmed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not confirm collection.');
    } finally {
      setBusy(null);
    }
  };

  const confirmDelivery = async (task: PickupRequest) => {
    const form = deliveryByTask[task.id] || { code: '', quantity: String(task.quantity || 0), unit: task.unit || 'kg' };
    setBusy(task.id);
    setError('');
    try {
      const response = await apiFetch(`/api/requests/${task.id}/volunteer-delivery`, {
        method: 'PATCH',
        body: JSON.stringify({ code: form.code, qty: Number(form.quantity), unit: form.unit }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not confirm delivery.');
      await loadTasks();
      setToast(t('volunteer.deliveryConfirmed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not confirm delivery.');
    } finally {
      setBusy(null);
    }
  };

  const uploadProof = async (task: PickupRequest, kind: 'pickup' | 'delivery', file?: File) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError(t('volunteer.photoError'));
      return;
    }
    setProofBusy(`${task.id}-${kind}`);
    setError('');
    try {
      const photo = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read the selected photo.'));
        reader.onerror = () => reject(new Error('Could not read the selected photo.'));
        reader.readAsDataURL(file);
      });
      const response = await apiFetch(`/api/requests/${task.id}/proofs`, {
        method: 'POST',
        body: JSON.stringify({ kind, photo }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not upload the proof photo.');
      setToast(t('volunteer.photoUploaded'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not upload the proof photo.');
    } finally {
      setProofBusy(null);
    }
  };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profile) return;
    setBusy('profile');
    setError('');
    try {
      const response = await apiFetch('/api/volunteer/profile', {
        method: 'PUT',
        body: JSON.stringify({ ...profile, photoData: profilePhoto || undefined }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not save volunteer profile.');
      await loadTasks();
      await refreshMe();
      setToast(t('volunteer.profileSaved'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save volunteer profile.');
    } finally {
      setBusy(null);
    }
  };

  const statusLabel = (status: string) => {
    const key = status.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    return t(`dashboard.${key}`);
  };

  const verified = user?.status === 'verified';
  const availableTasks = useMemo(() => tasks.filter((task) => !task.assignedToMe), [tasks]);
  const assignedTasks = useMemo(
    () => tasks.filter((task) => task.assignedToMe && task.status !== 'completed'),
    [tasks]
  );
  const completedTasks = useMemo(
    () => history.filter((task) => task.status === 'completed'),
    [history]
  );
  if (!user) return null;

  return (
    <DashboardLayout
      title={t('dashboard.volunteerDashboard')}
      subtitle={t('dashboard.volunteerSubtitle')}
      roleLabel={t('dashboard.volunteer')}
      status={<Badge tone={verified ? 'green' : 'amber'}><ShieldCheck size={12} /> {verified ? t('dashboard.verifiedVolunteer') : t('dashboard.pendingVerificationShort')}</Badge>}
      actions={verified && (
        <button type="button" aria-pressed={available} disabled={busy === 'availability'} onClick={setAvailability} className={`btn ${available ? 'bg-forest-600 text-white hover:bg-forest-700' : 'btn-secondary'}`}>
          <span className={`h-2 w-2 rounded-full ${available ? 'bg-green-300' : 'bg-forest-300'}`} aria-hidden="true" />
          {busy === 'availability' ? t('dashboard.update') : available ? t('dashboard.available') : t('dashboard.unavailable')}
        </button>
      )}
      navItems={[
        { label: t('dashboard.overview'), href: '#volunteer-overview' },
        { label: t('volunteer.volunteerProfile'), href: '#volunteer-profile' },
        { label: t('dashboard.availableTasks'), href: '#volunteer-available' },
        { label: t('dashboard.assignedPickups'), href: '#volunteer-assigned' },
        { label: t('dashboard.pickupHistory'), href: '#volunteer-history' },
      ]}
      toast={toast}
      onToastDismiss={dismissToast}
    >

      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!verified ? (
        <div className="card p-6 text-sm text-forest-700">
          {t('dashboard.pendingVerification')}
        </div>
      ) : (
        <>
          <section id="volunteer-overview" className="mb-7 scroll-mt-24">
            <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <DashboardStat label={t('dashboard.availableTasks')} value={availableTasks.length} detail={t('dashboard.availableTasksDetail')} icon={HandHeart} loading={loading} />
              <DashboardStat label={t('dashboard.assignedPickups')} value={assignedTasks.length} detail={t('dashboard.assignedDetail')} icon={MapPin} tone="orange" loading={loading} />
              <DashboardStat label={t('volunteer.totalDeliveries')} value={stats.totalDeliveries} detail={t('dashboard.completedDetail')} icon={PackageCheck} tone="blue" loading={loading} />
              <DashboardStat label={t('dashboard.availability')} value={available ? t('dashboard.available') : t('dashboard.unavailable')} detail={available ? t('dashboard.eligibleTasks') : t('dashboard.pausedTasks')} icon={Users} tone="orange" loading={loading} />
            </div>
            <div className="mb-5 grid gap-3 sm:grid-cols-2">
              <DashboardStat label={t('volunteer.servingsDelivered')} value={stats.totalServings} detail={t('dashboard.completedDetail')} icon={PackageCheck} tone="blue" loading={loading} />
              <div className="rounded-2xl border border-cream-200 bg-white p-4 shadow-soft">
                <h2 className="font-semibold text-forest-900">{t('volunteer.volunteerProfile')}</h2>
                <p className="mt-1 text-sm text-forest-600">{profile?.name} · {profile?.area}</p>
                <p className="text-xs text-forest-500">{profile?.email} · {profile?.phone}</p>
              </div>
            </div>
            <div className="rounded-2xl border border-cream-200 bg-white p-5 shadow-soft">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div><h2 className="font-serif text-lg font-semibold text-forest-900">{t('dashboard.pickupProgress')}</h2><p className="text-xs text-forest-500">{t('dashboard.requestReview')}</p></div>
                <Clock3 size={18} className="text-forest-500" />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  { label: t('dashboard.available'), count: availableTasks.length },
                  { label: t('dashboard.inProgress'), count: assignedTasks.length },
                  { label: t('dashboard.collected'), count: completedTasks.length },
                ].map((step) => (
                  <div key={step.label} className="rounded-xl bg-cream-50 p-3">
                    <p className="text-xs text-forest-500">{step.label}</p><p className="mt-1 font-serif text-2xl font-semibold text-forest-900">{loading ? '—' : step.count}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {profile && (
            <section id="volunteer-profile" className="mb-7 scroll-mt-24 rounded-2xl border border-cream-200 bg-white p-5 shadow-soft" aria-labelledby="volunteer-profile-title">
              <h2 id="volunteer-profile-title" className="mb-4 font-serif text-lg font-semibold text-forest-900">{t('volunteer.editProfile')}</h2>
              <form className="space-y-4" onSubmit={saveProfile}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm text-forest-700">{t('auth.fullName')}<input className="input mt-1" required maxLength={120} value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></label>
                  <label className="text-sm text-forest-700">{t('auth.phone')}<input className="input mt-1" required maxLength={32} value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} /></label>
                  <label className="text-sm text-forest-700">{t('auth.email')}<input className="input mt-1" type="email" required maxLength={254} value={profile.email} onChange={(event) => setProfile({ ...profile, email: event.target.value })} /></label>
                  <label className="text-sm text-forest-700">{t('auth.area')}<input className="input mt-1" required maxLength={100} value={profile.area} onChange={(event) => setProfile({ ...profile, area: event.target.value })} /></label>
                </div>
                <fieldset>
                  <legend className="label">{t('volunteer.preferredDays')}</legend>
                  <div className="flex flex-wrap gap-3">
                    {DAYS.map((day) => (
                      <label key={day} className="flex items-center gap-2 text-sm text-forest-700">
                        <input type="checkbox" checked={profile.preferredDays.includes(day)} onChange={(event) => setProfile({
                          ...profile,
                          preferredDays: event.target.checked ? [...profile.preferredDays, day] : profile.preferredDays.filter((value) => value !== day),
                        })} />
                        {t(`volunteer.days.${day.toLowerCase()}`)}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="label">{t('volunteer.timeSlots')}</legend>
                  <div className="flex flex-wrap gap-3">
                    {SLOTS.map((slot) => (
                      <label key={slot} className="flex items-center gap-2 text-sm text-forest-700">
                        <input type="checkbox" checked={profile.timeSlots.includes(slot)} onChange={(event) => setProfile({
                          ...profile,
                          timeSlots: event.target.checked ? [...profile.timeSlots, slot] : profile.timeSlots.filter((value) => value !== slot),
                        })} />
                        {t(`volunteer.slots.${slot}`)}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="block text-sm text-forest-700">{t('volunteer.profilePhoto')}
                  <input className="input mt-1" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
                      setError(t('volunteer.photoError'));
                      event.target.value = '';
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => setProfilePhoto(typeof reader.result === 'string' ? reader.result : '');
                    reader.onerror = () => setError(t('volunteer.photoError'));
                    reader.readAsDataURL(file);
                  }} />
                </label>
                <button type="submit" className="btn-primary text-sm" disabled={busy === 'profile'}>{busy === 'profile' ? t('dashboard.update') : t('volunteer.saveProfile')}</button>
              </form>
            </section>
          )}

          <section id="volunteer-available" className="mb-7 scroll-mt-24">
            <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">{t('dashboard.availableTasks')}</h2>
            <div className="mb-4 grid gap-3 rounded-xl border border-cream-200 bg-white p-3 sm:grid-cols-3">
              <label className="text-xs text-forest-700">{t('volunteer.categoryFilter')}
                <select className="input mt-1" value={filters.category} onChange={(event) => setFilters({ ...filters, category: event.target.value })}>
                  <option value="">{t('volunteer.allCategories')}</option>
                  {categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              <label className="text-xs text-forest-700">{t('volunteer.urgency')}
                <select className="input mt-1" value={filters.urgency} onChange={(event) => setFilters({ ...filters, urgency: event.target.value })}>
                  <option value="">{t('volunteer.allUrgency')}</option>
                  <option value="urgent">{t('volunteer.urgentOnly')}</option>
                  <option value="not_urgent">{t('volunteer.notUrgent')}</option>
                </select>
              </label>
              <label className="text-xs text-forest-700">{t('volunteer.distanceKm')}
                <input className="input mt-1" type="number" min="0.1" step="0.1" value={filters.maxDistance} onChange={(event) => setFilters({ ...filters, maxDistance: event.target.value })} placeholder={t('volunteer.allDistances')} />
              </label>
            </div>
            {loading ? (
              <div className="space-y-3">{[1, 2].map((item) => <div key={item} className="h-28 animate-pulse rounded-2xl bg-white" />)}</div>
            ) : availableTasks.length === 0 ? (
              <EmptyState icon={<HandHeart size={26} />} title={t('dashboard.noTasks')} message={available ? t('dashboard.noPickupTasks') : t('dashboard.pausedTasks')} />
            ) : (
              <div className="space-y-3">
              {availableTasks.map((task) => (
                <article key={task.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-forest-900">{task.offerTitle || t('volunteer.foodPickup')}</h3>
                      <p className="text-sm text-forest-700">{task.ngoOrg || task.ngoName}</p>
                      <p className="mt-1 flex items-center gap-1 text-xs text-forest-500">
                        <MapPin size={12} /> {task.offerArea || t('volunteer.pickupAreaUnavailable')}
                        {task.pickupDeadline ? ` · ${t('dashboard.pickupBy')} ${new Date(task.pickupDeadline).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN')}` : ''}
                      </p>
                      <p className="mt-1 text-xs text-forest-600">
                        {task.quantity ?? '—'} {task.unit} · {task.servings ?? '—'} {t('volunteer.servings')}
                        {task.category ? ` · ${task.category}` : ''}
                      </p>
                      <p className="text-xs text-forest-500">{t('volunteer.ngoDestination')}: {task.ngoArea || task.ngoOrg || task.ngoName}</p>
                      <p className="text-xs text-forest-500">{task.distanceKm == null ? t('volunteer.distanceUnavailable') : `${t('volunteer.distanceKm')}: ${task.distanceKm} km`}</p>
                    </div>
                    <Badge tone="blue">{statusLabel(task.status)}</Badge>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={!available || busy === task.id} onClick={() => acceptTask(task)} className="btn-primary text-sm">
                      {busy === task.id ? t('dashboard.accepting') : t('dashboard.acceptTask')}
                    </button>
                    <button type="button" disabled={busy === task.id} onClick={() => declineTask(task)} className="btn-secondary text-sm">
                      <X size={14} aria-hidden="true" /> {t('volunteer.declineTask')}
                    </button>
                  </div>
                </article>
              ))}
              </div>
            )}
          </section>

          <section id="volunteer-assigned" className="mb-7 scroll-mt-24">
            <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">{t('dashboard.assignedPickups')}</h2>
            {assignedTasks.length === 0 ? (
              <EmptyState icon={<MapPin size={26} />} title={t('dashboard.noAssigned')} message={t('dashboard.acceptTask')} />
            ) : (
              <div className="space-y-3">{assignedTasks.map((task) => (
                <article key={task.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-forest-900">{task.offerTitle || t('volunteer.foodPickup')}</h3>
                      <p className="text-sm text-forest-700">{task.quantity ?? '—'} {task.unit} · {task.servings ?? '—'} {t('volunteer.servings')} · {task.category}</p>
                      <p className="mt-1 flex items-center gap-1 text-xs text-forest-500"><MapPin size={12} /> {task.offerArea || t('volunteer.pickupAreaUnavailable')}{task.pickupDeadline ? ` · ${t('dashboard.pickupBy')} ${new Date(task.pickupDeadline).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN')}` : ''}</p>
                      <p className="text-xs text-forest-500">{t('volunteer.ngoDestination')}: {task.ngoArea || task.ngoOrg || task.ngoName}</p>
                      {task.offerAddress && <p className="mt-2 text-xs text-forest-700"><strong>{t('dashboard.address')}:</strong> {task.offerAddress}</p>}
                      {task.donorPhone && <p className="text-xs text-forest-700"><strong>{t('dashboard.donorPhone')}:</strong> {task.donorPhone}</p>}
                    </div>
                    <Badge tone={task.status === 'completed' ? 'green' : 'blue'}>{statusLabel(task.status)}</Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    {task.offerLat != null && task.offerLng != null && (
                      <a className="font-medium text-forest-700 underline" href={`https://www.google.com/maps/dir/?api=1&destination=${task.offerLat},${task.offerLng}`} target="_blank" rel="noreferrer">{t('volunteer.navigateToPickup')}</a>
                    )}
                    {task.ngoLat != null && task.ngoLng != null && (
                      <a className="font-medium text-forest-700 underline" href={`https://www.google.com/maps/dir/?api=1&destination=${task.ngoLat},${task.ngoLng}`} target="_blank" rel="noreferrer">{t('volunteer.navigateToNgo')}</a>
                    )}
                  </div>
                  {['approved', 'volunteer_assigned', 'ready_for_pickup'].includes(task.status) && (
                    <button type="button" disabled={busy === task.id} onClick={() => reportStatus(task, 'heading_to_pickup')} className="btn-primary mt-3 text-sm">
                      {t('volunteer.reportHeading')}
                    </button>
                  )}
                  {task.status === 'heading_to_pickup' && (
                    <button type="button" disabled={busy === task.id} onClick={() => reportStatus(task, 'arrived_at_donor')} className="btn-primary mt-3 text-sm">
                      {t('volunteer.reportArrivedAtDonor')}
                    </button>
                  )}
                  {task.status === 'arrived_at_donor' && (
                    task.donorReadyAt ? (
                      <div className="mt-3 flex flex-wrap items-end gap-2">
                        <label className="text-xs text-forest-700">{t('dashboard.pickupCode')}
                          <input aria-label={t('dashboard.pickupCode')} className="input mt-1" value={codeByTask[task.id] || ''} onChange={(event) => setCodeByTask((current) => ({ ...current, [task.id]: event.target.value.toUpperCase() }))} autoComplete="off" />
                        </label>
                        <button type="button" disabled={busy === task.id} onClick={() => confirmPickup(task)} className="btn-primary text-sm"><PackageCheck size={14} /> {t('dashboard.confirmCollection')}</button>
                      </div>
                    ) : <p className="mt-3 text-sm text-amber-800">{t('dashboard.waitingDonor')}</p>
                  )}
                  {task.status === 'picked_up' && (
                    <button type="button" disabled={busy === task.id} onClick={() => reportStatus(task, 'in_transit')} className="btn-primary mt-3 text-sm">{t('volunteer.reportInTransit')}</button>
                  )}
                  {task.status === 'in_transit' && (
                    <button type="button" disabled={busy === task.id} onClick={() => reportStatus(task, 'arrived_at_ngo')} className="btn-primary mt-3 text-sm">{t('volunteer.reportArrivedAtNgo')}</button>
                  )}
                  {task.status === 'arrived_at_ngo' && (
                    <div className="mt-3 grid gap-2 rounded-xl bg-cream-50 p-3 sm:grid-cols-2">
                      <label className="text-xs text-forest-700">{t('volunteer.deliveryCode')}
                        <input className="input mt-1" autoComplete="off" value={deliveryByTask[task.id]?.code || ''} onChange={(event) => setDeliveryByTask((current) => ({
                          ...current,
                          [task.id]: { code: event.target.value.toUpperCase(), quantity: current[task.id]?.quantity || String(task.quantity || 0), unit: current[task.id]?.unit || task.unit || 'kg' },
                        }))} />
                      </label>
                      <label className="text-xs text-forest-700">{t('volunteer.deliveryQuantity')}
                        <input className="input mt-1" type="number" min="0.01" step="0.01" value={deliveryByTask[task.id]?.quantity || String(task.quantity || 0)} onChange={(event) => setDeliveryByTask((current) => ({
                          ...current,
                          [task.id]: { code: current[task.id]?.code || '', quantity: event.target.value, unit: current[task.id]?.unit || task.unit || 'kg' },
                        }))} />
                      </label>
                      <button type="button" disabled={busy === task.id} onClick={() => confirmDelivery(task)} className="btn-primary text-sm sm:col-span-2">{t('volunteer.confirmDelivery')}</button>
                    </div>
                  )}
                  {['volunteer_assigned', 'ready_for_pickup', 'heading_to_pickup', 'arrived_at_donor'].includes(task.status) && (
                    <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs text-forest-700">
                      <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={proofBusy === `${task.id}-pickup`} onChange={(event) => {
                        void uploadProof(task, 'pickup', event.target.files?.[0]);
                        event.target.value = '';
                      }} />
                      <span className="btn-secondary text-xs">{proofBusy === `${task.id}-pickup` ? t('dashboard.update') : t('volunteer.uploadPickupProof')}</span>
                    </label>
                  )}
                  {['picked_up', 'in_transit', 'arrived_at_ngo'].includes(task.status) && (
                    <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs text-forest-700">
                      <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={proofBusy === `${task.id}-delivery`} onChange={(event) => {
                        void uploadProof(task, 'delivery', event.target.files?.[0]);
                        event.target.value = '';
                      }} />
                      <span className="btn-secondary text-xs">{proofBusy === `${task.id}-delivery` ? t('dashboard.update') : t('volunteer.uploadDeliveryProof')}</span>
                    </label>
                  )}
                  {!['picked_up', 'in_transit', 'arrived_at_ngo', 'handover', 'completed'].includes(task.status) && (
                    <div className="mt-3">
                      {cancelTask === task.id ? (
                        <div className="flex flex-wrap items-end gap-2">
                          <label className="min-w-52 flex-1 text-xs text-forest-700">{t('volunteer.cancellationReason')}
                            <input className="input mt-1" maxLength={500} required value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} />
                          </label>
                          <button type="button" disabled={busy === task.id} onClick={() => cancelAssignment(task.id)} className="btn-danger text-sm">{t('volunteer.confirmCancelAssignment')}</button>
                          <button type="button" onClick={() => { setCancelTask(null); setCancelReason(''); }} className="btn-secondary text-sm">{t('dashboard.cancel')}</button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => setCancelTask(task.id)} className="btn-secondary text-sm">{t('volunteer.cancelAssignment')}</button>
                      )}
                    </div>
                  )}
                  <PickupTimeline requestId={task.id} />
                </article>
              ))}</div>
            )}
          </section>

          <section id="volunteer-history" className="scroll-mt-24">
            <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">{t('dashboard.pickupHistory')}</h2>
            {completedTasks.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={26} />} title={t('dashboard.noCompleted')} message={t('dashboard.collectionRecorded')} />
            ) : (
              <div className="space-y-3">{completedTasks.map((task) => <article key={task.id} className="card p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div>              <h3 className="font-semibold text-forest-900">{task.offerTitle || t('volunteer.foodPickup')}</h3><p className="text-xs text-forest-500">{task.ngoOrg || task.ngoName} · {task.offerArea || t('volunteer.pickupAreaUnavailable')}</p><p className="mt-1 text-[11px] text-forest-400">{task.completedAt ? new Date(task.completedAt).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN') : t('dashboard.collectionRecorded')}</p></div><Badge tone="green"><CheckCircle2 size={12} /> {t('dashboard.completed')}</Badge></div><PickupTimeline requestId={task.id} /></article>)}</div>
            )}
          </section>
          <section className="mt-7 scroll-mt-24" aria-labelledby="volunteer-activity-title">
            <h2 id="volunteer-activity-title" className="mb-3 font-serif text-lg font-semibold text-forest-900">{t('volunteer.activityHistory')}</h2>
            {activity.length === 0 ? (
              <EmptyState icon={<Clock3 size={24} />} title={t('volunteer.noActivity')} message={t('volunteer.activityHistory')} />
            ) : (
              <div className="space-y-2">
                {activity.map((item) => {
                  const timestamp = item.completedAt || item.cancelledAt || item.assignedAt;
                  return (
                    <article key={item.id} className="card flex flex-wrap items-center justify-between gap-3 p-3">
                      <div>
                        <p className="text-sm font-semibold text-forest-900">{item.offerTitle} · {item.ngoOrganization}</p>
                        {item.reason && <p className="text-xs text-forest-600">{item.reason}</p>}
                      </div>
                      <div className="text-right">
                        <Badge tone={item.status === 'completed' ? 'green' : item.status === 'active' ? 'blue' : 'amber'}>
                          {item.status === 'active' ? t('dashboard.inProgress') : t(`dashboard.${item.status}`)}
                        </Badge>
                        <p className="mt-1 text-[11px] text-forest-500">{timestamp ? new Date(timestamp).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN') : '—'}</p>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </DashboardLayout>
  );
}
