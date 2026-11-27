import type { ReactNode } from 'react';

export default function EmptyState({ icon, title, message, action }: { icon: ReactNode; title: string; message?: string; action?: ReactNode }) {
  return (
    <div className="card p-8 text-center">
      <div className="w-14 h-14 rounded-2xl bg-cream-100 text-forest-400 flex items-center justify-center mx-auto mb-3">
        {icon}
      </div>
      <h3 className="font-serif font-semibold text-forest-900 text-lg">{title}</h3>
      {message && <p className="text-sm text-forest-500 mt-1 max-w-sm mx-auto">{message}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
