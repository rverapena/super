import { AlertTriangle, X } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'danger',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useDialogA11y(onCancel);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl">
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle
              className={`w-5 h-5 shrink-0 ${
                tone === 'danger' ? 'text-red-600 dark:text-red-400' : 'text-[#1B6B4A] dark:text-[#4CD49A]'
              }`}
              aria-hidden="true"
            />
            <h2 id="confirm-dialog-title" className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100 truncate">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <p id="confirm-dialog-desc" className="text-sm text-stone-600 dark:text-zinc-300 leading-relaxed">
            {description}
          </p>

          <div className="flex items-center gap-3 pb-safe">
            <button
              type="button"
              onClick={onCancel}
              className="h-12 px-5 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-sm font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30]"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className={`flex-1 h-12 px-5 rounded-xl text-white text-sm font-semibold transition-colors ${
                tone === 'danger'
                  ? 'bg-red-700 hover:bg-red-800 dark:bg-red-600 dark:hover:bg-red-700'
                  : 'bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A]'
              }`}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
