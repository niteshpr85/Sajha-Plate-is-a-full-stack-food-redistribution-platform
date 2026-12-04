import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, useApp } from '@/lib/context';
import type { PickupRequest } from '@/lib/types';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import PickupTimeline from '@/components/PickupTimeline';
import DashboardLayout from '@/components/DashboardLayout';
import DashboardStat from '@/components/DashboardStat';
import { CheckCircle2, Clock3, HandHeart, MapPin, PackageCheck, ShieldCheck, Users } from 'lucide-react';

export default function VolunteerDashboard() {
  const { user, refreshMe } = useApp();
  const [tasks, setTasks] = useState<PickupRequest[]>([]);
  const [history, setHistory] = useState<PickupRequest[]>([]);
  const [available, setAvailable] = useState(true);
  const [codeByTask, setCodeByTask] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const dismissToast = useCallback(() => setToast(''), []);

  const loadTasks = useCallback(async () => {
    try {
      setLoading(true);
      const [response, historyResponse] = await Promise.all([
        apiFetch('/api/volunteer/tasks'),
        apiFetch('/api/requests'),
      ]);
      const data = await response.json();
      const historyData = await historyResponse.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load pickup tasks.');
      if (!historyResponse.ok || !historyData.ok) throw new Error(historyData.message || 'Could not load pickup history.');
      setTasks(data.tasks || []);
      setHistory(historyData.requests || []);
      setAvailable(Boolean(data.available));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load pickup tasks.');
    } finally {
      setLoading(false);
    }
  }, []);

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
      setToast(next ? 'You are now available for pickup tasks.' : 'You are now unavailable for pickup tasks.');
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
      setToast('Pickup task assigned to you.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not accept this task.');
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
      setToast('Pickup collection confirmed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not confirm collection.');
    } finally {
      setBusy(null);
    }
  };

  const verified = user?.status === 'verified';
  const availableTasks = useMemo(() => tasks.filter((task) => !task.assignedToMe), [tasks]);
  const assignedTasks = useMemo(
    () => tasks.filter((task) => task.assignedToMe && !['picked_up', 'completed'].includes(task.status)),
    [tasks]
  );
  const completedTasks = useMemo(
    () => history.filter((task) => ['picked_up', 'completed'].includes(task.status)),
    [history]
  );
  if (!user) return null;

  return (
    <DashboardLayout
      title="Volunteer dashboard"
      subtitle="Coordinate neighborhood pickups and keep every handover moving."
      roleLabel="Volunteer"
      status={<Badge tone={verified ? 'green' : 'amber'}><ShieldCheck size={12} /> {verified ? 'Verified volunteer' : 'Pending verification'}</Badge>}
      actions={verified && (
        <button type="button" aria-pressed={available} disabled={busy === 'availability'} onClick={setAvailability} className={`btn ${available ? 'bg-forest-600 text-white hover:bg-forest-700' : 'btn-secondary'}`}>
          <span className={`h-2 w-2 rounded-full ${available ? 'bg-green-300' : 'bg-forest-300'}`} />
          {busy === 'availability' ? 'Updating...' : available ? 'Available' : 'Unavailable'}
        </button>
      )}
      navItems={[
        { label: 'Overview', href: '#volunteer-overview' },
        { label: 'Available tasks', href: '#volunteer-available' },
        { label: 'Assigned pickups', href: '#volunteer-assigned' },
        { label: 'Pickup history', href: '#volunteer-history' },
      ]}
      toast={toast}
      onToastDismiss={dismissToast}
    >

      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!verified ? (
        <div className="card p-6 text-sm text-forest-700">
          Your account is waiting for admin verification. Pickup tasks become available after approval.
        </div>
      ) : (
        <>
          <section id="volunteer-overview" className="mb-7 scroll-mt-24">
            <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <DashboardStat label="Available pickup tasks" value={availableTasks.length} detail="Ready to be accepted" icon={HandHeart} loading={loading} />
              <DashboardStat label="Assigned pickups" value={assignedTasks.length} detail="Tasks you're coordinating" icon={MapPin} tone="orange" loading={loading} />
              <DashboardStat label="Completed collections" value={completedTasks.length} detail="Confirmed with pickup code" icon={PackageCheck} tone="blue" loading={loading} />
              <DashboardStat label="Availability" value={available ? 'On' : 'Off'} detail={available ? 'Eligible for new tasks' : 'New tasks are paused'} icon={Users} tone="orange" loading={loading} />
            </div>
            <div className="rounded-2xl border border-cream-200 bg-white p-5 shadow-soft">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div><h2 className="font-serif text-lg font-semibold text-forest-900">Pickup progress</h2><p className="text-xs text-forest-500">Your current tasks from assignment through handover.</p></div>
                <Clock3 size={18} className="text-forest-500" />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  { label: 'Available', count: availableTasks.length },
                  { label: 'In progress', count: assignedTasks.length },
                  { label: 'Collected', count: completedTasks.length },
                ].map((step) => (
                  <div key={step.label} className="rounded-xl bg-cream-50 p-3">
                    <p className="text-xs text-forest-500">{step.label}</p><p className="mt-1 font-serif text-2xl font-semibold text-forest-900">{loading ? '—' : step.count}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section id="volunteer-available" className="mb-7 scroll-mt-24">
            <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">Available pickup tasks</h2>
            {loading ? (
              <div className="space-y-3">{[1, 2].map((item) => <div key={item} className="h-28 animate-pulse rounded-2xl bg-white" />)}</div>
            ) : availableTasks.length === 0 ? (
              <EmptyState icon={<HandHeart size={26} />} title="No pickup tasks available" message={available ? 'Approved pickups appear here when donors confirm food is ready.' : 'Turn availability on to see pickup tasks.'} />
            ) : (
              <div className="space-y-3">
              {availableTasks.map((task) => (
                <article key={task.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-forest-900">{task.offerTitle || 'Food pickup'}</h3>
                      <p className="text-sm text-forest-700">{task.ngoOrg || task.ngoName}</p>
                      <p className="mt-1 flex items-center gap-1 text-xs text-forest-500">
                        <MapPin size={12} /> {task.offerArea || 'Pickup area unavailable'}
                        {task.pickupDeadline ? ` · Pickup by ${new Date(task.pickupDeadline).toLocaleString()}` : ''}
                      </p>
                      {task.assignedToMe && task.offerAddress && (
                        <div className="mt-2 text-xs text-forest-700">
                          <p><strong>Pickup address:</strong> {task.offerAddress}</p>
                          {task.donorPhone && <p><strong>Donor phone:</strong> {task.donorPhone}</p>}
                          {task.offerLat != null && task.offerLng != null && (
                            <a
                              className="mt-1 inline-block text-forest-700 underline"
                              href={`https://www.google.com/maps/dir/?api=1&destination=${task.offerLat},${task.offerLng}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open directions
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                    <Badge tone={task.status === 'picked_up' ? 'green' : 'blue'}>
                      {task.status.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                  {task.assignedToMe ? (
                    <>
                      {task.status === 'ready_for_pickup' && (
                        <div className="mt-3 flex flex-wrap items-end gap-2">
                          <label className="text-xs text-forest-700">
                            Pickup verification code
                            <input
                              className="input mt-1"
                              value={codeByTask[task.id] || ''}
                              onChange={(event) => setCodeByTask((current) => ({ ...current, [task.id]: event.target.value.toUpperCase() }))}
                              autoComplete="off"
                            />
                          </label>
                          <button disabled={busy === task.id} onClick={() => confirmPickup(task)} className="btn-primary text-sm">
                            <PackageCheck size={14} /> Confirm collection
                          </button>
                        </div>
                      )}
                      {task.status === 'volunteer_assigned' && (
                        <p className="mt-3 text-sm text-amber-700">Waiting for the donor to mark the food ready.</p>
                      )}
                      {task.status === 'picked_up' && (
                        <p className="mt-3 flex items-center gap-1 text-sm text-forest-700">
                          <CheckCircle2 size={15} /> Collection recorded; the NGO can submit handover details.
                        </p>
                      )}
                    </>
                  ) : (
                    <button disabled={!available || busy === task.id} onClick={() => acceptTask(task)} className="btn-primary mt-3 text-sm">
                      {busy === task.id ? 'Accepting...' : 'Accept pickup task'}
                    </button>
                  )}
                  {task.assignedToMe && <PickupTimeline requestId={task.id} />}
                </article>
              ))}
              </div>
            )}
          </section>

          <section id="volunteer-assigned" className="mb-7 scroll-mt-24">
            <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">Assigned pickups</h2>
            {assignedTasks.length === 0 ? (
              <EmptyState icon={<MapPin size={26} />} title="No pickups assigned" message="Accept an available pickup task to see its coordination details here." />
            ) : (
              <div className="space-y-3">{assignedTasks.map((task) => (
                <article key={task.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><h3 className="font-semibold text-forest-900">{task.offerTitle || 'Food pickup'}</h3><p className="text-sm text-forest-700">{task.ngoOrg || task.ngoName}</p><p className="mt-1 flex items-center gap-1 text-xs text-forest-500"><MapPin size={12} /> {task.offerArea || 'Pickup area unavailable'}{task.pickupDeadline ? ` · Pickup by ${new Date(task.pickupDeadline).toLocaleString()}` : ''}</p>
                      {task.offerAddress && <p className="mt-2 text-xs text-forest-700"><strong>Pickup address:</strong> {task.offerAddress}</p>}
                      {task.donorPhone && <p className="text-xs text-forest-700"><strong>Donor phone:</strong> {task.donorPhone}</p>}
                    </div>
                    <Badge tone={task.status === 'ready_for_pickup' ? 'green' : 'blue'} className="capitalize">{task.status.replace(/_/g, ' ')}</Badge>
                  </div>
                  {task.offerLat != null && task.offerLng != null && <a className="mt-2 inline-block text-xs font-medium text-forest-700 underline" href={`https://www.google.com/maps/dir/?api=1&destination=${task.offerLat},${task.offerLng}`} target="_blank" rel="noreferrer">Open directions</a>}
                  {task.status === 'ready_for_pickup' ? (
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <label className="text-xs text-forest-700">Pickup verification code<input className="input mt-1" value={codeByTask[task.id] || ''} onChange={(event) => setCodeByTask((current) => ({ ...current, [task.id]: event.target.value.toUpperCase() }))} autoComplete="off" /></label>
                      <button disabled={busy === task.id} onClick={() => confirmPickup(task)} className="btn-primary text-sm"><PackageCheck size={14} /> Confirm collection</button>
                    </div>
                  ) : <p className="mt-3 text-sm text-amber-700">Waiting for the donor to mark the food ready.</p>}
                  <PickupTimeline requestId={task.id} />
                </article>
              ))}</div>
            )}
          </section>

          <section id="volunteer-history" className="scroll-mt-24">
            <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">Pickup history</h2>
            {completedTasks.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={26} />} title="No completed pickups yet" message="Confirmed collections will appear in your history." />
            ) : (
              <div className="space-y-3">{completedTasks.map((task) => <article key={task.id} className="card p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold text-forest-900">{task.offerTitle || 'Food pickup'}</h3><p className="text-xs text-forest-500">{task.ngoOrg || task.ngoName} · {task.offerArea || 'Area unavailable'}</p><p className="mt-1 text-[11px] text-forest-400">{task.completedAt ? new Date(task.completedAt).toLocaleString() : 'Collection confirmed'}</p></div><Badge tone="green"><CheckCircle2 size={12} /> {task.status === 'completed' ? 'Completed' : 'Collected'}</Badge></div><PickupTimeline requestId={task.id} /></article>)}</div>
            )}
          </section>
        </>
      )}
    </DashboardLayout>
  );
}
