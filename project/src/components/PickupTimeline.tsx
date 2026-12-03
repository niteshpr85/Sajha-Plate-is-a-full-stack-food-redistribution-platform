import { useEffect, useState } from 'react';
import { Clock, LoaderCircle } from 'lucide-react';
import { apiFetch } from '@/lib/context';

interface TimelineEvent {
  id: string;
  status: string;
  note: string;
  actorName: string;
  createdAt: number;
}

export default function PickupTimeline({ requestId }: { requestId: string }) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    apiFetch(`/api/requests/${requestId}/events`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load timeline.');
        if (active) setEvents(data.events || []);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load timeline.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, requestId]);

  return (
    <div className="mt-3">
      <button className="btn-ghost text-xs" onClick={() => setOpen((value) => !value)}>
        <Clock size={13} /> {open ? 'Hide pickup timeline' : 'View pickup timeline'}
      </button>
      {open && (
        <div className="mt-2 border-l-2 border-forest-200 pl-3 space-y-3">
          {loading && <LoaderCircle size={16} className="animate-spin text-forest-500" />}
          {error && <p className="text-xs text-red-600">{error}</p>}
          {!loading && !error && events.length === 0 && (
            <p className="text-xs text-forest-500">No status updates recorded.</p>
          )}
          {events.map((event) => (
            <div key={event.id}>
              <p className="text-xs font-semibold text-forest-800 capitalize">{event.status.replace(/_/g, ' ')}</p>
              <p className="text-xs text-forest-600">{event.note}{event.actorName ? ` · ${event.actorName}` : ''}</p>
              <p className="text-[11px] text-forest-400">
                {event.createdAt ? new Date(event.createdAt).toLocaleString() : ''}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
