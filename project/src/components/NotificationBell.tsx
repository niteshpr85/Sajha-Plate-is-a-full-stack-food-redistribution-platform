import { useEffect, useState } from 'react';
import { Bell, Clock, CheckCircle2, Info, AlertCircle, X } from 'lucide-react';
import { apiFetch, useApp } from '@/lib/context';
import Modal from './Modal';
import type { Notification } from '@/lib/types';
import { useI18n } from '@/lib/i18n';

export default function NotificationBell() {
  const { user } = useApp();
  const { t } = useI18n();
  const userId = user?.id;
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<Notification[]>([]);
  const [requestError, setRequestError] = useState('');

  useEffect(() => {
    if (!userId) {
      setMine([]);
      return;
    }
    let active = true;
    apiFetch('/api/notifications')
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load notifications.');
        if (active) {
          setMine(data.notifications || []);
          setRequestError('');
        }
      })
      .catch((cause: unknown) => {
        if (active) setRequestError(cause instanceof Error ? cause.message : 'Could not load notifications.');
      });
    return () => {
      active = false;
    };
  }, [userId, open]);
  const unread = mine.filter((n) => !n.read).length;
  const formatAge = (timestamp: number) => {
    const elapsed = Date.now() - timestamp;
    if (elapsed < 60_000) return t('notifications.time.justNow');
    if (elapsed < 3_600_000) return t('notifications.time.minutesAgo', { count: Math.floor(elapsed / 60_000) });
    if (elapsed < 86_400_000) return t('notifications.time.hoursAgo', { count: Math.floor(elapsed / 3_600_000) });
    return t('notifications.time.daysAgo', { count: Math.floor(elapsed / 86_400_000) });
  };

  const markAllRead = async () => {
    try {
      const response = await apiFetch('/api/notifications/read', { method: 'PATCH' });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not update notifications.');
      setMine((current) => current.map((notification) => ({ ...notification, read: true })));
      setRequestError('');
    } catch (cause) {
      setRequestError(cause instanceof Error ? cause.message : 'Could not update notifications.');
    }
  };

  const clearOne = async (id: string) => {
    try {
      const response = await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not dismiss notification.');
      setMine((current) => current.filter((notification) => notification.id !== id));
      setRequestError('');
    } catch (cause) {
      setRequestError(cause instanceof Error ? cause.message : 'Could not dismiss notification.');
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="relative p-2 rounded-lg text-forest-700 hover:bg-cream-100 transition-colors"
        aria-label={`${t('notifications.button')}${unread ? `, ${t('notifications.unread', { count: unread })}` : ''}`}
      >
        <Bell size={20} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unread}
          </span>
        )}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('notifications.title')}>
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs text-forest-500 flex items-center gap-1.5">
            <Info size={13} /> {t('notifications.updates')}
          </p>
          {unread > 0 && (
            <button className="text-xs font-semibold text-forest-700 hover:underline" onClick={markAllRead}>
              {t('notifications.markRead')}
            </button>
          )}
        </div>
        {requestError && <p role="alert" className="mb-3 text-xs text-red-600">{requestError}</p>}
        <div className="space-y-2">
          {mine.length === 0 ? (
            <div className="text-center py-10 text-forest-500">
              <Bell size={28} className="mx-auto mb-2 opacity-40" />
              <p className="text-sm">{t('notifications.empty')}</p>
            </div>
          ) : (
            mine.map((n) => {
              const Icon = n.kind === 'success' ? CheckCircle2 : n.kind === 'warning' ? AlertCircle : Info;
              const color = n.kind === 'success' ? 'text-forest-600' : n.kind === 'warning' ? 'text-amber-600' : 'text-forest-500';
              return (
                <div
                  key={n.id}
                  className={`flex gap-3 p-3 rounded-lg border ${n.read ? 'border-cream-200 bg-white' : 'border-forest-200 bg-forest-50'}`}
                >
                  <Icon size={18} className={`shrink-0 mt-0.5 ${color}`} />
                  <div className="flex-1">
                    <p className="text-sm text-forest-800">{n.messageKey ? t(n.messageKey, n.messageParams || {}) : n.text}</p>
                    <p className="text-xs text-forest-500 mt-1 flex items-center gap-1">
                      <Clock size={11} /> {formatAge(n.createdAt)}
                    </p>
                  </div>
                  <button
                    onClick={() => clearOne(n.id)}
                    className="text-forest-400 hover:text-forest-700 p-1"
                    aria-label={t('notifications.dismiss')}
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </>
  );
}
