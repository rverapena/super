import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export interface BannerState {
  id: number;
  type: 'success' | 'error';
  message: string;
}

interface OperationBannerProps {
  banner: BannerState;
  onDismiss: () => void;
}

export function OperationBanner({ banner, onDismiss }: OperationBannerProps) {
  useEffect(() => {
    if (banner.type !== 'success') return;
    const timer = setTimeout(() => {
      onDismiss();
    }, 3000);
    return () => clearTimeout(timer);
  }, [banner.id, banner.type, onDismiss]);

  const isSuccess = banner.type === 'success';

  return (
    <div
      role={isSuccess ? 'status' : 'alert'}
      aria-live={isSuccess ? 'polite' : 'assertive'}
      className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-2rem)] max-w-lg pointer-events-auto"
    >
      <div
        className={`rounded-2xl border px-4 py-3.5 shadow-xl backdrop-blur-md flex items-start gap-3 transition-all ${
          isSuccess
            ? 'bg-[#EBF5F0]/95 dark:bg-[#162C22]/95 border-[#1B6B4A]/35 dark:border-[#4CD49A]/40 text-[#145338] dark:text-[#A7F3D0]'
            : 'bg-red-50/95 dark:bg-[#2A1416]/95 border-red-300 dark:border-red-800/80 text-red-900 dark:text-red-200'
        }`}
      >
        {isSuccess ? (
          <CheckCircle2
            className="w-5 h-5 text-[#1B6B4A] dark:text-[#4CD49A] shrink-0 mt-0.5"
            aria-hidden="true"
          />
        ) : (
          <AlertCircle
            className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
        )}

        <div className="flex-1 min-w-0 text-sm font-medium leading-snug">
          {banner.message}
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Cerrar notificación"
          className={`min-h-[32px] min-w-[32px] -mr-1 -mt-1 flex items-center justify-center rounded-lg transition-colors shrink-0 ${
            isSuccess
              ? 'text-[#1B6B4A] dark:text-[#6EE7B7] hover:bg-[#1B6B4A]/10 dark:hover:bg-[#4CD49A]/15'
              : 'text-red-700 dark:text-red-300 hover:bg-red-200/60 dark:hover:bg-red-900/50'
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
