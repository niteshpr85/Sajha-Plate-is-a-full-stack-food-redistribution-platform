import { useMemo, useState } from 'react';
import { Bell, Clock, CheckCircle2, Info, AlertCircle, X } from 'lucide-react';
import { useApp } from '@/lib/context';
import Modal from './Modal';
import type { Notification } from '@/lib/types';

const fmt = (ts: number) => {
  const d = Date.now() - ts;
  if (d < 60_000) return 'just now';
  if (d < 3600_000) return `${Math.floor(d / 60000)}m ago`;
  if (d < 86400_000) return `${Math.floor(d / 3600000)}h ago`;
  return `${Math.floor(d / 86400000)}d ago`;
};

export default function NotificationBell() {
  const { db, user, setDB } = useApp();
  const [open, setOpen] = useState(false);
  const mine = useMemo<Notification[]>(
    () => db.notifications.filter((n) => n.userId === user?.id),
    [db.notifications, user?.id],
  );
  const unread = mine.filter((n) => !n.read).length;

  const markAllRead = () => {
    const next = { ...db };
    next.notifications = next.notifications.map((n) =>
      n.userId === user?.id ? { ...n, read: true } : n,
    );
    setDB(next);
  };

  const clearOne = (id: string) => {
    setDB({ ...db, notifications: db.notifications.filter((n) => n.id !== id) });
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="relative p-2 rounded-lg text-forest-700 hover:bg-cream-100 transition-colors"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
      >
        <Bell size={20} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unread}
          </span>
        )}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Demo notifications">
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs text-forest-500 flex items-center gap-1.5">
            <Info size={13} /> Simulated in-app notifications — not real messages.
          </p>
          {unread > 0 && (
            <button className="text-xs font-semibold text-forest-700 hover:underline" onClick={markAllRead}>
              Mark all read
            </button>
          )}
        </div>
        <div className="space-y-2">
          {mine.length === 0 ? (
            <div className="text-center py-10 text-forest-500">
              <Bell size={28} className="mx-auto mb-2 opacity-40" />
              <p className="text-sm">No notifications yet.</p>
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
                    <p className="text-sm text-forest-800">{n.text}</p>
                    <p className="text-xs text-forest-500 mt-1 flex items-center gap-1">
                      <Clock size={11} /> {fmt(n.createdAt)}
                    </p>
                  </div>
                  <button
                    onClick={() => clearOne(n.id)}
                    className="text-forest-400 hover:text-forest-700 p-1"
                    aria-label="Dismiss"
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
