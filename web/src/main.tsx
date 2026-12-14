import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { isNativeMobileApp } from './mobile/nativeRuntime';
import './styles/obsidian-prism.css';

const MobileApp = React.lazy(() =>
  import('./mobile/MobileApp').then((m) => ({ default: m.MobileApp }))
);

function shouldLaunchMobileApp(): boolean {
  if (typeof window === 'undefined') return false;
  // Standalone Native Android / Capacitor App always boots directly into MobileApp
  if (isNativeMobileApp()) return true;
  // Any non-local remote access (Tailscale Funnel / Serve / VPS HTTPS) always lands in MobileApp zero-trust gate
  if (document.querySelector('meta[name="corda-remote-mode"]')?.getAttribute('content') === '1') {
    return true;
  }
  const pathname = window.location.pathname || '/';
  if (pathname === '/mobile' || pathname.startsWith('/mobile/')) return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get('mode') === 'mobile' || params.has('pair')) return true;
  return false;
}

// Register lightweight PWA Service Worker for browser/mobile web sessions (skip inside Electron shell & Native Android APK)
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  !isNativeMobileApp() &&
  !(window as unknown as { prismDesktop?: { isDesktop?: boolean } }).prismDesktop?.isDesktop &&
  (window.location.protocol === 'https:' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Service worker registration is progressive enhancement
    });
  });
}

const isMobileRoute = shouldLaunchMobileApp();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isMobileRoute ? (
      <Suspense
        fallback={
          <div
            style={{
              minHeight: '100dvh',
              display: 'grid',
              placeItems: 'center',
              background: 'var(--bg-canvas, #0B0D14)',
              color: 'var(--fg-1, #EEF3FC)',
              fontSize: 14,
            }}
          >
            正在加载 Corda 移动主控…
          </div>
        }
      >
        <MobileApp />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
