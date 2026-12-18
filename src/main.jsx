import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/app.css';
import { checkAndApplyAppUpdate } from './utils/appUpdater';
import { initNativeShell, isNativePlatform } from './utils/nativeBridge';

const AdminDashboard = React.lazy(() => import('./components/AdminDashboard'));
const RajTagPanel = React.lazy(() => import('./components/RajTagPanel'));
const isAdminRoute =
  typeof window !== 'undefined' && /^\/adminyash(?:\/|$)/i.test(window.location.pathname || '');
const isRajPanelRoute =
  typeof window !== 'undefined' && /^\/rajpanel(?:\/|$)/i.test(window.location.pathname || '');

if (!isAdminRoute && !isRajPanelRoute) {
  initNativeShell();
}

// Guarantee unmistakable instant visual press feedback on every tap (even ultra-fast taps)
if (typeof document !== 'undefined') {
  const pausedByVisibility = new WeakSet();
  const syncVisibilityPause = () => {
    const hidden = document.visibilityState === 'hidden';
    document.documentElement.classList.toggle('is-app-hidden', hidden);
    const videos = document.querySelectorAll('video');
    videos.forEach((v) => {
      try {
        if (hidden) {
          if (!v.paused && !v.ended) {
            pausedByVisibility.add(v);
            v.pause();
          }
        } else if (pausedByVisibility.has(v)) {
          pausedByVisibility.delete(v);
          v.play().catch(() => {});
        }
      } catch {
        // Ignore media state errors
      }
    });
  };
  document.addEventListener('visibilitychange', syncVisibilityPause);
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
  !isAdminRoute &&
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

if (!isAdminRoute && 'serviceWorker' in navigator && import.meta.env.PROD && !isNativePlatform()) {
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
      {isRajPanelRoute ? (
        <Suspense
          fallback={
            <div style={{ minHeight: '100%', background: '#070a12', color: '#e2e8f0', padding: 24, fontFamily: 'sans-serif' }}>
              Loading RajPanel...
            </div>
          }
        >
          <RajTagPanel />
        </Suspense>
      ) : isAdminRoute ? (
        <Suspense
          fallback={
            <div style={{ minHeight: '100%', background: '#070a12', color: '#e2e8f0', padding: 24, fontFamily: 'sans-serif' }}>
              Loading Admin Console...
            </div>
          }
        >
          <AdminDashboard />
        </Suspense>
      ) : (
        <App />
      )}
    </ErrorBoundary>
  </React.StrictMode>
);
