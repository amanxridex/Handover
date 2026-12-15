import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/app.css';
import { checkAndApplyAppUpdate } from './utils/appUpdater';
import { initNativeShell, isNativePlatform } from './utils/nativeBridge';

initNativeShell();

// Guarantee unmistakable instant visual press feedback on every tap (even ultra-fast taps)
if (typeof document !== 'undefined') {
  document.addEventListener('touchstart', () => {}, { passive: true });
  const PRESS_SELECTOR =
    'button:not(:disabled), [role="button"], .nav-item, .rooms-row, .deal-card, .chat-row, a[href]';
  document.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target?.closest?.(PRESS_SELECTOR);
      if (!target) return;
      target.classList.add('is-pressed');
      let cleared = false;
      const clear = () => {
        if (cleared) return;
        cleared = true;
        target.classList.remove('is-pressed');
      };
      const minTimer = setTimeout(clear, 130);
      const release = () => {
        clearTimeout(minTimer);
        setTimeout(clear, 85);
      };
      window.addEventListener('pointerup', release, { once: true, passive: true });
      window.addEventListener('pointercancel', clear, { once: true, passive: true });
    },
    { passive: true }
  );
}

if (
  import.meta.env.PROD &&
  isNativePlatform() &&
  typeof window !== 'undefined' &&
  window.location?.protocol === 'https:'
) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkAndApplyAppUpdate().catch(() => {});
    }
  });
  setInterval(() => {
    checkAndApplyAppUpdate().catch(() => {});
  }, 5 * 60 * 1000);
}

if ('serviceWorker' in navigator && import.meta.env.PROD && !isNativePlatform()) {
  window.addEventListener('load', () => {
    let refreshing = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        if (reg.waiting) {
          reg.waiting.postMessage('SKIP_WAITING');
        }
        reg.addEventListener('updatefound', () => {
          const nextWorker = reg.installing;
          if (!nextWorker) return;
          nextWorker.addEventListener('statechange', () => {
            if (
              nextWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              nextWorker.postMessage('SKIP_WAITING');
            }
          });
        });

        reg.update().catch(() => {});

        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkAndApplyAppUpdate().catch(() => {});
          }
        });

        setInterval(() => {
          checkAndApplyAppUpdate().catch(() => {});
        }, 5 * 60 * 1000);
      })
      .catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
