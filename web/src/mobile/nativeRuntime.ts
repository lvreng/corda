/**
 * Corda Native Mobile Runtime (Android Standalone App / Capacitor + Multi-Channel Auto-Failover).
 * - Automatically detects standalone native APK environment (`window.Capacitor` or `VITE_CORDA_NATIVE=1`).
 * - Stores multiple remote HTTPS endpoints (Own VPS Direct + Tailscale Funnel + Custom) and probes/fails over automatically.
 * - Provides Bearer-authenticated Fetch SSE streaming so native apps never depend on cross-origin cookies.
 */

export interface CordaServerEndpoint {
  id: string;
  label: string;
  url: string;
  kind: 'vps' | 'tailscale' | 'custom';
}

const STORAGE_ENDPOINTS_KEY = 'corda-native-endpoints-v1';
const STORAGE_ACTIVE_URL_KEY = 'corda-native-active-url-v1';

const DEFAULT_NATIVE_ENDPOINTS: CordaServerEndpoint[] = [
  {
    id: 'vps',
    label: '自有 VPS 加密直连（国内免梯子）',
    url: (import.meta.env.VITE_CORDA_VPS_URL as string) || '',
    kind: 'vps',
  },
  {
    id: 'tailscale',
    label: 'Tailscale Funnel 免 VPN 备线',
    url: (import.meta.env.VITE_CORDA_TS_URL as string) || '',
    kind: 'tailscale',
  },
];

export function normalizeBaseUrl(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    const u = new URL(withProto);
    return `${u.protocol}//${u.host}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isNativeMobileApp(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  if (cap?.isNativePlatform?.()) return true;
  if (cap?.getPlatform && cap.getPlatform() !== 'web') return true;
  if (import.meta.env.VITE_CORDA_NATIVE === '1') return true;
  return false;
}

export function getSavedEndpoints(): CordaServerEndpoint[] {
  if (!isNativeMobileApp()) return [];
  try {
    const raw = localStorage.getItem(STORAGE_ENDPOINTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .map((item) => ({
            id: String(item.id || item.url || Math.random()),
            label: String(item.label || item.url || 'Corda 服务器'),
            url: normalizeBaseUrl(item.url),
            kind: (item.kind === 'vps' || item.kind === 'tailscale' ? item.kind : 'custom') as CordaServerEndpoint['kind'],
          }))
          .filter((x) => Boolean(x.url));
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_NATIVE_ENDPOINTS.filter((x) => Boolean(normalizeBaseUrl(x.url)));
}

export function saveEndpoints(list: CordaServerEndpoint[]): void {
  try {
    localStorage.setItem(STORAGE_ENDPOINTS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function upsertCustomEndpoint(rawUrl: string, label?: string): CordaServerEndpoint | null {
  const clean = normalizeBaseUrl(rawUrl);
  if (!clean) return null;
  const list = getSavedEndpoints();
  const existing = list.find((item) => item.url === clean);
  if (existing) {
    setActiveServerBaseUrl(clean);
    return existing;
  }
  const kind: CordaServerEndpoint['kind'] = clean.includes('.ts.net')
    ? 'tailscale'
    : clean.includes('sslip.io')
      ? 'vps'
      : 'custom';
  const entry: CordaServerEndpoint = {
    id: `${kind}_${Date.now()}`,
    label: label || (kind === 'tailscale' ? 'Tailscale 通道' : kind === 'vps' ? 'VPS 加密直连' : new URL(clean).host),
    url: clean,
    kind,
  };
  const next = [entry, ...list];
  saveEndpoints(next);
  setActiveServerBaseUrl(clean);
  return entry;
}

export function getActiveServerBaseUrl(): string {
  if (!isNativeMobileApp()) return '';
  try {
    const stored = normalizeBaseUrl(localStorage.getItem(STORAGE_ACTIVE_URL_KEY) || '');
    if (stored) return stored;
  } catch {
    // ignore
  }
  const eps = getSavedEndpoints();
  return eps[0]?.url || '';
}

export function setActiveServerBaseUrl(rawUrl: string): void {
  const clean = normalizeBaseUrl(rawUrl);
  if (!clean) return;
  try {
    localStorage.setItem(STORAGE_ACTIVE_URL_KEY, clean);
  } catch {
    // ignore
  }
}

export function getActiveEndpointMeta(): CordaServerEndpoint | null {
  const active = getActiveServerBaseUrl();
  if (!active) return null;
  const eps = getSavedEndpoints();
  return (
    eps.find((e) => e.url === active) || {
      id: 'active',
      label: active.replace(/^https?:\/\//, ''),
      url: active,
      kind: active.includes('.ts.net') ? 'tailscale' : active.includes('sslip.io') ? 'vps' : 'custom',
    }
  );
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getActiveServerBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Resolves `<img src>` / `<video src>` / `<a href>` media URLs inside native Android App
 * by prefixing the active remote HTTPS endpoint and attaching the paired device token
 * (read-only media endpoints only).
 */
export function resolveMediaUrl(rawUrl: string, deviceToken?: string): string {
  const u = String(rawUrl || '').trim();
  if (!u || /^data:|^blob:/i.test(u)) return u;
  const base = getActiveServerBaseUrl();
  if (!base) return u;
  const full = /^https?:\/\//i.test(u) ? u : `${base}${u.startsWith('/') ? u : `/${u}`}`;
  if (!deviceToken) return full;
  try {
    const parsed = new URL(full);
    if (
      (parsed.pathname === '/api/local-media' || parsed.pathname.startsWith('/api/local-media-dir/')) &&
      !parsed.searchParams.has('device_token')
    ) {
      parsed.searchParams.set('device_token', deviceToken);
      return parsed.toString();
    }
  } catch {
    // ignore
  }
  return full;
}

export interface EndpointProbeResult {
  endpoint: CordaServerEndpoint;
  ok: boolean;
  latencyMs: number;
  error?: string;
}

export async function probeEndpoint(ep: CordaServerEndpoint, timeoutMs = 4500): Promise<EndpointProbeResult> {
  const start = performance.now();
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${ep.url}/api/remote/session`, {
      method: 'GET',
      headers: { 'X-Corda-Client': 'android-native' },
      signal: ctrl.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return { endpoint: ep, ok: false, latencyMs, error: `HTTP ${res.status}` };
    }
    const json = await res.json().catch(() => null);
    if (!json || typeof json.is_remote !== 'boolean') {
      return { endpoint: ep, ok: false, latencyMs, error: 'Invalid response' };
    }
    return { endpoint: ep, ok: true, latencyMs };
  } catch (err) {
    return {
      endpoint: ep,
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      error: (err as Error)?.name === 'AbortError' ? '连接超时' : (err as Error)?.message || '网络不可达',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Probes all configured endpoints in parallel and switches to the fastest reachable server
 * if the currently active endpoint is down.
 */
export async function probeAndSelectBestEndpoint(preferCurrent = true): Promise<{
  best: EndpointProbeResult | null;
  all: EndpointProbeResult[];
}> {
  const endpoints = getSavedEndpoints();
  if (endpoints.length === 0) return { best: null, all: [] };
  const activeUrl = getActiveServerBaseUrl();

  const results = await Promise.all(endpoints.map((ep) => probeEndpoint(ep, 4500)));
  const healthy = results.filter((r) => r.ok).sort((a, b) => a.latencyMs - b.latencyMs);

  if (healthy.length === 0) {
    return { best: null, all: results };
  }

  if (preferCurrent && activeUrl) {
    const curHit = healthy.find((r) => r.endpoint.url === activeUrl);
    if (curHit) {
      setActiveServerBaseUrl(curHit.endpoint.url);
      return { best: curHit, all: results };
    }
  }

  const chosen = healthy[0];
  setActiveServerBaseUrl(chosen.endpoint.url);
  return { best: chosen, all: results };
}

/**
 * Parses a scanned Corda QR payload (`https://host/mobile?pair=XXXX-XXXX` or raw `XXXX-XXXX`).
 */
export function parsePairingQrPayload(raw: string): { baseUrl?: string; code?: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return {};
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const u = new URL(trimmed);
      const baseUrl = `${u.protocol}//${u.host}`;
      const pair = u.searchParams.get('pair') || '';
      return { baseUrl, code: pair.trim() || undefined };
    }
  } catch {
    // fall through
  }
  const codeMatch = trimmed.toUpperCase().match(/[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}/);
  if (codeMatch) {
    return { code: codeMatch[0] };
  }
  return {};
}

export interface NativeSseConnection {
  close: () => void;
}

/**
 * Bearer-authenticated SSE stream over `fetch()` ReadableStream for Native Android App,
 * with automatic exponential reconnect and endpoint failover when a channel drops.
 */
export function openAuthenticatedSse(options: {
  getToken: () => string;
  onOpen: () => void;
  onError: () => void;
  onEvent: (eventName: string, data: string) => void;
  onAuthLost?: () => void;
  onFailover?: (endpoint: CordaServerEndpoint) => void;
}): NativeSseConnection {
  let closed = false;
  let ctrl: AbortController | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;

  const scheduleReconnect = () => {
    if (closed) return;
    options.onError();
    attempt += 1;
    const delay = Math.min(12000, 1200 * Math.pow(1.5, Math.min(attempt - 1, 5)));
    retryTimer = window.setTimeout(async () => {
      if (closed) return;
      // On repeated disconnect, silently probe backup channel and fail over automatically
      if (attempt >= 2 && isNativeMobileApp()) {
        const prevUrl = getActiveServerBaseUrl();
        const { best } = await probeAndSelectBestEndpoint(false);
        if (best && best.endpoint.url !== prevUrl) {
          options.onFailover?.(best.endpoint);
        }
      }
      connect();
    }, delay);
  };

  const connect = async () => {
    if (closed) return;
    ctrl = new AbortController();
    const token = options.getToken();
    const url = resolveApiUrl('/api/events');
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache',
          'X-Corda-Client': 'android-native',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: ctrl.signal,
      });

      if (res.status === 401) {
        options.onError();
        options.onAuthLost?.();
        return;
      }

      if (!res.ok || !res.body) {
        scheduleReconnect();
        return;
      }

      attempt = 0;
      options.onOpen();

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, '\n');

        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const rawBlock = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          splitIdx = buffer.indexOf('\n\n');

          if (!rawBlock.trim()) continue;
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of rawBlock.split('\n')) {
            if (line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim() || 'message';
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (dataLines.length > 0) {
            options.onEvent(eventName, dataLines.join('\n'));
          }
        }
      }

      if (!closed) {
        scheduleReconnect();
      }
    } catch {
      if (!closed) {
        scheduleReconnect();
      }
    }
  };

  connect();

  return {
    close() {
      closed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      try {
        ctrl?.abort();
      } catch {
        // ignore
      }
    },
  };
}

/**
 * Syncs native Android status bar color & icon contrast with Corda's active Obsidian theme.
 */
export async function syncNativeStatusBar(mode: 'light' | 'dark', palette: 'obsidian' | 'warm'): Promise<void> {
  if (!isNativeMobileApp()) return;
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    const bg =
      mode === 'dark'
        ? palette === 'warm'
          ? '#141413'
          : '#0B0D14'
        : palette === 'warm'
          ? '#F3EFE8'
          : '#F4F7FB';
    await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
    await StatusBar.setBackgroundColor({ color: bg }).catch(() => {});
    await StatusBar.setStyle({ style: mode === 'dark' ? Style.Dark : Style.Light }).catch(() => {});
  } catch {
    // ignore outside native runtime
  }
}
