import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[UI ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#16171A] text-stone-900 dark:text-zinc-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200 dark:border-[#32363E] p-6 text-center space-y-4">
            <h1 className="font-display text-xl font-bold">Ocurrió un error inesperado</h1>
            <p className="text-sm text-stone-600 dark:text-zinc-400">
              Recarga la página para continuar. Tus datos guardados localmente no se han perdido.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] text-white text-sm font-semibold"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
