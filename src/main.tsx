import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { desktopBridge } from './services/bridge';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    desktopBridge.writeDiagnosticLog({
      level: 'ERROR',
      source: 'ui',
      event: 'Uncaught window error',
      details: {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        stack: event.error instanceof Error ? event.error.stack : undefined,
      },
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    desktopBridge.writeDiagnosticLog({
      level: 'ERROR',
      source: 'ui',
      event: 'Unhandled Promise rejection',
      details:
        reason instanceof Error
          ? { message: reason.message, stack: reason.stack }
          : String(reason),
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
