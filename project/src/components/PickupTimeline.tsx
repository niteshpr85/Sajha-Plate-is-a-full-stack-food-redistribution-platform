import { useEffect, useState } from 'react';
import { Clock, LoaderCircle } from 'lucide-react';
import { apiFetch } from '@/lib/context';
import { useI18n } from '@/lib/i18n';

interface TimelineEvent {
  id: string;
  status: string;
  note: string;
  actorName: string;
  createdAt: number;
}

interface HandoverProof {
  id: string;
  kind: 'pickup' | 'delivery';
  photoData: string;
  createdAt: number;
}

export default function PickupTimeline({ requestId }: { requestId: string }) {
  const { language, t } = useI18n();
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [proofs, setProofs] = useState<HandoverProof[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch(`/api/requests/${requestId}/events`),
      apiFetch(`/api/requests/${requestId}/proofs`),
    ])
      .then(async ([eventResponse, proofResponse]) => {
        const [eventData, proofData] = await Promise.all([eventResponse.json(), proofResponse.json()]);
        if (!eventResponse.ok || !eventData.ok) throw new Error(eventData.message || 'Could not load timeline.');
        if (!proofResponse.ok || !proofData.ok) throw new Error(proofData.message || 'Could not load handover proofs.');
        if (active) {
          setEvents(eventData.events || []);
          setProofs(proofData.proofs || []);
        }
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
      <button className="btn-ghost text-xs" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Clock size={13} aria-hidden="true" /> {open ? t('timeline.hide') : t('timeline.show')}
      </button>
      {open && (
        <div className="mt-2 border-l-2 border-forest-200 pl-3 space-y-3">
          {loading && <LoaderCircle size={16} className="animate-spin text-forest-500" aria-label={t('dashboard.loading')} role="status" />}
          {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
          {!loading && !error && events.length === 0 && (
            <p className="text-xs text-forest-600">{t('timeline.none')}</p>
          )}
          {events.map((event) => (
            <div key={event.id}>
              <p className="text-xs font-semibold text-forest-800">{t(`dashboard.${event.status.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase())}`)}</p>
              <p className="text-xs text-forest-600">{event.note}{event.actorName ? ` · ${event.actorName}` : ''}</p>
              <p className="text-[11px] text-forest-400">
                {event.createdAt ? new Date(event.createdAt).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN') : ''}
              </p>
            </div>
          ))}
          {proofs.length > 0 && (
            <section aria-label={t('volunteer.handoverProofs')} className="space-y-2 pt-2">
              <h3 className="text-xs font-semibold text-forest-800">{t('volunteer.handoverProofs')}</h3>
              {proofs.map((proof) => (
                <figure key={proof.id} className="flex items-start gap-2">
                  <img src={proof.photoData} alt={t(`volunteer.${proof.kind}Proof`)} className="h-20 w-20 rounded-lg border border-cream-200 object-cover" />
                  <figcaption className="text-xs text-forest-600">
                    {t(`volunteer.${proof.kind}Proof`)}
                    <time className="block text-[11px] text-forest-400">
                      {proof.createdAt ? new Date(proof.createdAt).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN') : ''}
                    </time>
                  </figcaption>
                </figure>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
