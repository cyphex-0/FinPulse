import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { installPreloadErrorGuard } from './preload-guard';
import './index.css';

installPreloadErrorGuard({
  target: window,
  storage: window.sessionStorage,
  isOnline: () => navigator.onLine,
  reload: () => {
    window.location.reload();
  },
});
registerSW({ immediate: true });

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
