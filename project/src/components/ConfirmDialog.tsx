import { useApp } from '@/lib/context';
import { loadDB, saveDB } from '@/lib/store';
import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ConfirmProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
  onCancel,
}: ConfirmProps) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-forest-950/40 backdrop-blur-sm p-4">
      <div className="card w-full max-w-sm p-5">
        <div className="flex gap-3">
          {tone === 'danger' && (
            <div className="shrink-0 w-10 h-10 rounded-full bg-red-50 text-red-600 flex items-center justify-center">
              <AlertTriangle size={20} />
            </div>
          )}
          <div>
            <h3 className="font-serif text-lg font-semibold text-forest-900">{title}</h3>
            <p className="text-sm text-forest-600 mt-1">{message}</p>
          </div>
        </div>
        <div className="flex gap-2 justify-end mt-5">
          <button className="btn-secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button className={tone === 'danger' ? 'btn-danger' : 'btn-primary'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// helper hook to keep single confirm state
export function useConfirm() {
  const { setDB } = useApp();
  return {
    commit: (next: ReturnType<typeof loadDB>) => {
      saveDB(next);
      setDB(next);
    },
  };
}
