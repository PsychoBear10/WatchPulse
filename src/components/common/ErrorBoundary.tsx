import React from 'react';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { desktopBridge } from '../../services/bridge';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    desktopBridge.writeDiagnosticLog({
      level: 'ERROR',
      source: 'ui',
      event: 'React ErrorBoundary caught crash',
      details: {
        message: error?.message,
        stack: error?.stack,
        componentStack: errorInfo?.componentStack,
      },
    });
  }

  private handleExport = async () => {
    try {
      await desktopBridge.exportDiagnosticLog();
    } catch {
      // ignore
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg w-full rounded-2xl bg-slate-900/90 border border-rose-500/40 p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center text-rose-300 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">
                WatchPulse Hit an Unexpected Interface Error
              </h1>
              <p className="text-xs text-slate-400">
                Your data is safe. Export the 2-hour diagnostic log to share the exact trace, then reload.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-black/50 border border-white/10 text-xs font-mono text-rose-200 break-words">
            {this.state.errorMessage}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {desktopBridge.isElectron() && (
              <button
                type="button"
                onClick={() => void this.handleExport()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Export 2h Diagnostic Log
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/15 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reload Studio
            </button>
          </div>
        </div>
      </div>
    );
  }
}
