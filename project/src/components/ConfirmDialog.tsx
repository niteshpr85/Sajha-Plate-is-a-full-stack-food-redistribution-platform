import { useApp } from '@/lib/context';
import { loadDB, saveDB } from '@/lib/store';
import type { ReactNode } from 'react';
import { useEffect, useId, useRef } from 'react';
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
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const messageId = useId();
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const cancelButton = dialogRef.current?.querySelector<HTMLButtonElement>('button');
    cancelButton?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancelRef.current();
      if (event.key === 'Tab' && event.shiftKey && document.activeElement === cancelButton) {
        event.preventDefault();
        dialogRef.current?.querySelector<HTMLButtonElement>('button:last-of-type')?.focus();
      } else if (event.key === 'Tab' && !event.shiftKey && document.activeElement === dialogRef.current?.querySelector('button:last-of-type')) {
        event.preventDefault();
        cancelButton?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previousFocus?.focus();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-forest-950/40 backdrop-blur-sm p-4">
      <div ref={dialogRef} className="card w-full max-w-sm p-5" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId} tabIndex={-1}>
        <div className="flex gap-3">
          {tone === 'danger' && (
            <div className="shrink-0 w-10 h-10 rounded-full bg-red-50 text-red-600 flex items-center justify-center">
              <AlertTriangle size={20} />
            </div>
          )}
          <div>
            <h3 id={titleId} className="font-serif text-lg font-semibold text-forest-900">{title}</h3>
            <p id={messageId} className="text-sm text-forest-600 mt-1">{message}</p>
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
