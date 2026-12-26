import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { EnterpriseProvider } from './contexts/EnterpriseContext.tsx';
import './index.css';

// Ensure the app runs purely as a standalone native/local bundle without web Service Worker interference
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations()
    .then((registrations) => {
      for (const registration of registrations) {
        registration.unregister();
      }
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <EnterpriseProvider>
        <App />
      </EnterpriseProvider>
    </ErrorBoundary>
  </StrictMode>,
);
