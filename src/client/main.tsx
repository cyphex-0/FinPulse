import './zod-config';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { installPreloadErrorGuard } from './preload-guard';
import { swUpdateStore } from './pwa/sw-update-store';
import './index.css';

installPreloadErrorGuard({
  target: window,
  storage: window.sessionStorage,
  isOnline: () => navigator.onLine,
  reload: () => {
    window.location.reload();
  },
});

const updateServiceWorker = registerSW({
  immediate: true,
  onNeedRefresh() {
    swUpdateStore.markNeedRefresh();
  },
  onOfflineReady() {
    swUpdateStore.markOfflineReady();
  },
});
swUpdateStore.setUpdateHandler((reloadPage) => updateServiceWorker(reloadPage));

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
