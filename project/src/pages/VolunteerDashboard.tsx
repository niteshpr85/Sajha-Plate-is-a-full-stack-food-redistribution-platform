import { useCallback, useEffect, useState } from 'react';
import { apiFetch, useApp } from '@/lib/context';
import type { PickupRequest } from '@/lib/types';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import PickupTimeline from '@/components/PickupTimeline';
import { CheckCircle2, HandHeart, MapPin, PackageCheck, ShieldCheck } from 'lucide-react';

export default function VolunteerDashboard() {
  const { user, refreshMe } = useApp();
  const [tasks, setTasks] = useState<PickupRequest[]>([]);
  const [available, setAvailable] = useState(true);
  const [codeByTask, setCodeByTask] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadTasks = useCallback(async () => {
    try {
      setLoading(true);
      const response = await apiFetch('/api/volunteer/tasks');
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load pickup tasks.');
      setTasks(data.tasks || []);
      setAvailable(Boolean(data.available));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load pickup tasks.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.role === 'volunteer') loadTasks();
  }, [user?.id, user?.role, loadTasks]);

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
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not confirm collection.');
    } finally {
      setBusy(null);
    }
  };

  if (!user) return null;
  const verified = user.status === 'verified';

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-forest-900">Volunteer dashboard</h1>
          <p className="text-sm text-forest-500">Coordinate pickups and confirm collection with the donor's code.</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={verified ? 'green' : 'amber'}>
            <ShieldCheck size={12} /> {verified ? 'Verified volunteer' : 'Pending verification'}
          </Badge>
          {verified && (
            <button disabled={busy === 'availability'} onClick={setAvailability} className="btn-secondary text-sm">
              {available ? 'Available' : 'Unavailable'}
            </button>
          )}
        </div>
      </div>

      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!verified ? (
        <div className="card p-6 text-sm text-forest-700">
          Your account is waiting for admin verification. Pickup tasks become available after approval.
        </div>
      ) : (
        <section>
          <h2 className="font-serif text-lg font-semibold text-forest-900 mb-3">Pickup tasks</h2>
          {!loading && tasks.length === 0 ? (
            <EmptyState
              icon={<HandHeart size={26} />}
              title="No pickup tasks available"
              message={available ? 'Approved pickups will appear here when donors confirm food is ready.' : 'Turn availability on to see pickup tasks.'}
            />
          ) : (
            <div className="space-y-3">
              {tasks.map((task) => (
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
      )}
    </div>
  );
}
