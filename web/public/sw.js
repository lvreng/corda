/**
 * Corda Mobile PWA Service Worker.
 * - Caches static shell assets only (network-first for navigation so new deployments load immediately).
 * - NEVER intercepts or caches `/api/*` REST calls, SSE streams, or local media endpoints.
 */

const CACHE_NAME = 'corda-mobile-shell-v1';
const SHELL_ASSETS = [
  '/manifest.webmanifest',
  '/icons/corda-192.png',
  '/icons/corda-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests: network-first, graceful offline card fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() =>
        new Response(
          `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Corda 离线</title><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#0b0d14;color:#eef3fc;font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:24px;text-align:center}.card{max-width:340px;padding:24px;border-radius:20px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12)}button{margin-top:16px;padding:12px 22px;border-radius:12px;border:none;background:#2563eb;color:#fff;font-weight:600;font-size:15px}</style></head><body><div class="card"><h2>暂未连接到你的电脑</h2><p style="opacity:.78;font-size:14px;line-height:1.6">请确认手机已开启 Tailscale，且电脑端 Corda 桌面程序正在后台运行。</p><button onclick="location.reload()">重新连接</button></div></body></html>`,
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        )
      )
    );
    return;
  }

  // Static JS/CSS/icons: stale-while-revalidate
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const fetched = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || fetched;
      })
    );
  }
});
