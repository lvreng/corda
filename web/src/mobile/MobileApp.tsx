import { release } from '../version';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Award,
  BellRing,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  GitBranch,
  Globe,
  Layers,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  QrCode,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  api,
  clearRemoteDeviceToken,
  getRemoteDeviceToken,
  isRemoteHtmlMode,
  setRemoteDeviceToken,
  type ApiError,
} from '../api';
import { ModelEffort, modelChoices, modelFamily } from '../components/ModelEffort';
import { ClarificationCard } from '../components/ClarificationCard';
import { CordaLogoMark } from '../components/CordaLogo';
import { DeliverableMediaGallery } from '../components/DeliverableMediaGallery';
import { MarkdownView } from '../components/MarkdownView';
import { QrScannerModal } from './QrScannerModal';
import {
  getActiveEndpointMeta,
  getActiveServerBaseUrl,
  getSavedEndpoints,
  isNativeMobileApp,
  openAuthenticatedSse,
  parsePairingQrPayload,
  probeAndSelectBestEndpoint,
  setActiveServerBaseUrl,
  syncNativeStatusBar,
  upsertCustomEndpoint,
  type CordaServerEndpoint,
  type EndpointProbeResult,
} from './nativeRuntime';
import type {
  ActiveRunDetail,
  AppSettings,
  CategoryItem,
  DeliverablePayload,
  MessageItem,
  NeedsYouInbox,
  ProvidersStatus,
  QueuedTurnItem,
  QuotaStatus,
  RemoteSessionInfo,
  ResolveClarificationInput,
  ThreadItem,
} from '../types';
import './mobile.css';

type MobileTab = 'command' | 'tasks' | 'outputs' | 'device';
const ExecutionTimeline = React.lazy(() => import('../components/ExecutionTimeline'));

type TaskFilter = 'all' | 'active' | 'done' | 'history';

interface LiveStreamItem {
  runId: string;
  threadId: string;
  text: string;
  thinking: string;
  toolName: string;
  provider?: string;
  model?: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const MOBILE_THEME_OPTIONS: Array<{
  mode: 'light' | 'dark';
  palette: 'obsidian' | 'warm';
  label: string;
  swatch: string;
}> = [
  { mode: 'light', palette: 'obsidian', label: '晶曜浅色', swatch: 'linear-gradient(135deg, #E8EEF6 48%, #2563EB 100%)' },
  { mode: 'light', palette: 'warm', label: '暖雪花石', swatch: 'linear-gradient(135deg, #EBE6DC 48%, #C25934 100%)' },
  { mode: 'dark', palette: 'obsidian', label: '曜黑深色', swatch: 'linear-gradient(135deg, #0B0B0E 48%, #669DF6 100%)' },
  { mode: 'dark', palette: 'warm', label: '暖炭黑', swatch: 'linear-gradient(135deg, #141413 48%, #D97757 100%)' },
];

const QUICK_PROMPTS = [
  '汇总当前电脑上所有进行中与刚完成的任务状态',
  '整理今天的核心共享记忆并汇报进展',
  '检查当前项目代码状态并列出待办优先级',
];

function applyDomTheme(mode: 'light' | 'dark', palette: 'obsidian' | 'warm') {
  document.documentElement.setAttribute('data-theme', mode);
  document.documentElement.setAttribute('data-palette', palette);
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) colorSchemeMeta.setAttribute('content', mode);
  try {
    localStorage.setItem('prismclaw-mode', mode);
    localStorage.setItem('prismclaw-palette', palette);
  } catch {
    // ignore
  }
}

function formatRelTime(iso?: string): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 0) return '刚刚';
  const sec = Math.floor(diff / 1000);
  if (sec < 45) return '刚刚';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return `${Math.floor(hr / 24)} 天前`;
}

function statusLabel(status: ThreadItem['status']): { text: string; tone: string } {
  switch (status) {
    case 'running':
      return { text: '执行中', tone: 'running' };
    case 'queued':
      return { text: '排队 / 待接力', tone: 'queued' };
    case 'waiting_user':
      return { text: '待你确认', tone: 'warn' };
    case 'done':
      return { text: '已完成', tone: 'done' };
    case 'review':
      return { text: '待审阅', tone: 'warn' };
    default:
      return { text: '待命', tone: 'idle' };
  }
}

function formatCodeInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

export const MobileApp: React.FC = () => {
  const [session, setSession] = useState<RemoteSessionInfo | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [pairDeviceName, setPairDeviceName] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairError, setPairError] = useState('');
  const [autoPairingCode, setAutoPairingCode] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  // Native Android App multi-endpoint state
  const isNativeApp = isNativeMobileApp();
  const [endpoints, setEndpoints] = useState<CordaServerEndpoint[]>(() => getSavedEndpoints());
  const [activeServerUrl, setActiveServerUrl] = useState<string>(() => getActiveServerBaseUrl());
  const [probeResults, setProbeResults] = useState<EndpointProbeResult[]>([]);
  const [probingServer, setProbingServer] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [customServerInput, setCustomServerInput] = useState('');

  const [tab, setTab] = useState<MobileTab>(() => {
    const h = window.location.hash.replace(/^#/, '');
    if (h === 'tasks' || h === 'outputs' || h === 'device') return h;
    return 'command';
  });
  const [workflow, setWorkflow] = useState<string>();
  const [showAllDecisions, setShowAllDecisions] = useState(false);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');

  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ text: string; actionTab?: MobileTab } | null>(null);

  const [threads, setThreads] = useState<ThreadItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [providers, setProviders] = useState<ProvidersStatus | null>(null);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [deliverables, setDeliverables] = useState<DeliverablePayload[]>([]);
  const [needsYou, setNeedsYou] = useState<NeedsYouInbox | null>(null);
  const [activeRuns, setActiveRuns] = useState<ActiveRunDetail[]>([]);
  const [pendingQueues, setPendingQueues] = useState<QueuedTurnItem[]>([]);
  const [mainMessages, setMainMessages] = useState<MessageItem[]>([]);
  const [streams, setStreams] = useState<Record<string, LiveStreamItem>>({});

  // Sub-thread drill-down state
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [subMessages, setSubMessages] = useState<MessageItem[]>([]);
  const [subLoading, setSubLoading] = useState(false);
  const [subComposer, setSubComposer] = useState('');
  const [subSending, setSubSending] = useState(false);

  // Main composer & provider picker
  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState('');
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [selectedModel, setSelectedModel] = useState('');
  const [modelSheetOpen, setModelSheetOpen] = useState(false);

  // Deliverable reader modal
  const [readingDeliverable, setReadingDeliverable] = useState<DeliverablePayload | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const readerDlgRef = useRef<HTMLDialogElement | null>(null);
  const modelDlgRef = useRef<HTMLDialogElement | null>(null);

  // Theme local state
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>(() =>
    document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
  );
  const [themePalette, setThemePalette] = useState<'obsidian' | 'warm'>(() =>
    document.documentElement.getAttribute('data-palette') === 'warm' ? 'warm' : 'obsidian'
  );

  // PWA install prompt (Chromium standard `beforeinstallprompt`) & Voice input
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(() =>
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as unknown as { standalone?: boolean }).standalone)
  );
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mainFeedEndRef = useRef<HTMLDivElement | null>(null);
  const subFeedEndRef = useRef<HTMLDivElement | null>(null);
  const mainFormRef = useRef<HTMLFormElement | null>(null);
  const subFormRef = useRef<HTMLFormElement | null>(null);

  const showToast = useCallback((text: string, actionTab?: MobileTab) => {
    setToast({ text, actionTab });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Capture standard Chromium PWA beforeinstallprompt event
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
      showToast('Corda 已安装到手机主屏幕');
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [showToast]);

  // Sync top-layer native dialogs (<dialog closedby="any"> + Safari fallback)
  useEffect(() => {
    const dlg = readerDlgRef.current;
    if (!dlg) return;
    if (readingDeliverable && !dlg.open) dlg.showModal();
    else if (!readingDeliverable && dlg.open) dlg.close();
  }, [readingDeliverable]);

  useEffect(() => {
    const dlg = modelDlgRef.current;
    if (!dlg) return;
    if (modelSheetOpen && !dlg.open) dlg.showModal();
    else if (!modelSheetOpen && dlg.open) dlg.close();
  }, [modelSheetOpen]);

  const handleAuthError = useCallback((err: unknown) => {
    const e = err as ApiError;
    if (e?.status === 401 || e?.code === 'REMOTE_AUTH_REQUIRED') {
      clearRemoteDeviceToken();
      setSession((prev) =>
        prev
          ? { ...prev, authenticated: false, device: null }
          : {
              is_remote: true,
              authenticated: false,
              remote_enabled: true,
              allow_terminal: false,
              host_name: 'Corda Host',
              device: null,
            }
      );
      return true;
    }
    return false;
  }, []);

  const performPair = useCallback(
    async (code: string, customName = '') => {
      const normalized = formatCodeInput(code);
      if (normalized.replace(/-/g, '').length < 6) {
        setPairError('请输入电脑端显示的 8 位配对码');
        return;
      }
      setPairingBusy(true);
      setPairError('');
      try {
        const res = await api.pairRemoteDevice({
          code: normalized,
          device_name: customName.trim() || undefined,
        });
        setRemoteDeviceToken(res.token);
        setSession({
          is_remote: true,
          authenticated: true,
          remote_enabled: true,
          allow_terminal: false,
          host_name: res.host_name,
          device: res.device,
        });
        setPairCodeInput('');
        setAutoPairingCode(null);
        showToast(`已安全配对电脑：${res.host_name}`);
      } catch (err) {
        setPairError((err as Error).message || '配对失败，请确认配对码未过期');
        setAutoPairingCode(null);
      } finally {
        setPairingBusy(false);
      }
    },
    [showToast]
  );

  // Sync native Android status bar color & hardware back button
  useEffect(() => {
    syncNativeStatusBar(themeMode, themePalette);
  }, [themeMode, themePalette]);

  useEffect(() => {
    if (!isNativeApp) return;
    let removeHandle: (() => void) | null = null;
    import('@capacitor/app')
      .then(({ App: CapApp }) => {
        CapApp.addListener('backButton', ({ canGoBack }) => {
          if (qrOpen) {
            setQrOpen(false);
          } else if (readingDeliverable) {
            setReadingDeliverable(null);
          } else if (modelSheetOpen) {
            setModelSheetOpen(false);
          } else if (selectedSubId) {
            setSelectedSubId(null);
          } else if (tab !== 'command') {
            setTab('command');
          } else if (canGoBack) {
            window.history.back();
          } else {
            CapApp.minimizeApp().catch(() => {});
          }
        }).then((listener) => {
          removeHandle = () => listener.remove();
        });
      })
      .catch(() => {});
    return () => {
      removeHandle?.();
    };
  }, [isNativeApp, qrOpen, readingDeliverable, modelSheetOpen, selectedSubId, tab]);

  const handleProbeServers = useCallback(
    async (preferCurrent = false, silent = false) => {
      if (!isNativeApp) return null;
      setProbingServer(true);
      try {
        const { best, all } = await probeAndSelectBestEndpoint(preferCurrent);
        setProbeResults(all);
        setEndpoints(getSavedEndpoints());
        if (best) {
          setActiveServerUrl(best.endpoint.url);
          if (!silent) {
            showToast(`已切换至最优通道：${best.endpoint.label}（${best.latencyMs}ms）`);
          }
        } else if (!silent) {
          showToast('当前通道暂未响应，请确认电脑端 Corda 已运行');
        }
        return best;
      } finally {
        setProbingServer(false);
      }
    },
    [isNativeApp, showToast]
  );

  const handleQrDetected = useCallback(
    (rawValue: string) => {
      setQrOpen(false);
      const parsed = parsePairingQrPayload(rawValue);
      if (parsed.baseUrl && isNativeApp) {
        const saved = upsertCustomEndpoint(parsed.baseUrl);
        if (saved) {
          setEndpoints(getSavedEndpoints());
          setActiveServerUrl(saved.url);
        }
      }
      if (parsed.code) {
        const formatted = formatCodeInput(parsed.code);
        setPairCodeInput(formatted);
        setPairError('');
        setAutoPairingCode(formatted);
        showToast('已识别二维码，正在安全绑定电脑…');
      } else if (parsed.baseUrl) {
        setPairError('已读取服务器地址，请输入电脑端 8 位配对码完成绑定');
      } else {
        setPairError('未能识别有效的 Corda 二维码，请对准电脑端「手机远程控制」二维码重试');
      }
    },
    [isNativeApp, showToast]
  );

  // Initial session check + QR `?pair=` auto-redemption + Native multi-channel failover
  const checkSession = useCallback(async () => {
    setCheckingSession(true);
    try {
      const params = new URLSearchParams(window.location.search);
      const qrCode = params.get('pair');
      if (qrCode) {
        // Immediately strip one-time code from URL bar & browser history
        params.delete('pair');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
        setPairCodeInput(formatCodeInput(qrCode));
      }

      if (isNativeApp) {
        const { best, all } = await probeAndSelectBestEndpoint(true);
        setProbeResults(all);
        setEndpoints(getSavedEndpoints());
        if (best) {
          setActiveServerUrl(best.endpoint.url);
        }
      }

      const info = await api.getRemoteSession();
      setSession(info);
      setPairError('');

      if (qrCode && !info.authenticated && info.remote_enabled) {
        setAutoPairingCode(formatCodeInput(qrCode));
      }
    } catch (err) {
      const e = err as ApiError;
      setSession({
        is_remote: isRemoteHtmlMode(),
        authenticated: false,
        remote_enabled: e?.code !== 'REMOTE_DISABLED',
        allow_terminal: false,
        host_name: 'Corda Host',
        device: null,
      });
      setPairError(
        e?.message ||
          (isNativeApp
            ? '暂时无法连上电脑端 Corda（请确认电脑已启动 Corda，或点击下方“测试/切换通道”）'
            : '无法连接到电脑端 Corda 服务')
      );
    } finally {
      setCheckingSession(false);
    }
  }, [isNativeApp]);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (autoPairingCode && !pairingBusy) {
      performPair(autoPairingCode);
    }
  }, [autoPairingCode, pairingBusy, performPair]);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const [boot, mainRes, quotaRes] = await Promise.all([
        api.bootstrap(),
        api.listMessages('main', { limit: 45 }),
        api.getQuota(false).catch(() => null),
      ]);
      setThreads(boot.threads || []);
      setCategories(boot.categories || []);
      setSettings(boot.settings || null);
      setProviders(boot.providers || null);
      setDeliverables(boot.deliverables || []);
      if (boot.needs_you) setNeedsYou(boot.needs_you);
      setActiveRuns(boot.active_run_details || []);
      setPendingQueues(Array.isArray(boot.pending_queues) ? boot.pending_queues : []);
      setMainMessages(mainRes.messages || []);
      if (quotaRes) setQuota(quotaRes);

      if (boot.settings?.providers) {
        setSelectedProvider((cur) => cur || boot.settings.providers.defaultMainProvider || 'antigravity');
        setSelectedModel((cur) => cur || boot.settings.providers.defaultMainModel || '');
      }
    } catch (err) {
      if (!handleAuthError(err)) {
        showToast(`刷新失败：${(err as Error).message}`);
      }
    } finally {
      setLoading(false);
    }
  }, [handleAuthError, showToast]);

  const loadSubMessages = useCallback(
    async (threadId: string) => {
      setSubLoading(true);
      try {
        const res = await api.listMessages(threadId, { limit: 60 });
        setSubMessages(res.messages || []);
      } catch (err) {
        if (!handleAuthError(err)) {
          showToast(`读取子对话失败：${(err as Error).message}`);
        }
      } finally {
        setSubLoading(false);
      }
    },
    [handleAuthError, showToast]
  );

  // Load workspace & open real-time SSE once authenticated (Bearer Fetch SSE in Native App, EventSource on Web)
  useEffect(() => {
    if (!session?.authenticated) return;
    loadWorkspace();

    const safeParse = (raw: string) => {
      try {
        return JSON.parse(raw || '{}');
      } catch {
        return {};
      }
    };

    const dispatchEvent = (eventName: string, rawData: string) => {
      if (eventName === 'connected') {
        setConnected(true);
        return;
      }
      const d = safeParse(rawData);

      if (eventName === 'message_created') {
        const msg = d.message as MessageItem | undefined;
        if (!msg) return;
        if (msg.thread_id === 'main') {
          setMainMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-60), msg]));
        }
        setSelectedSubId((curSub) => {
          if (curSub && msg.thread_id === curSub) {
            setSubMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-80), msg]));
          }
          return curSub;
        });
        return;
      }

      if (eventName === 'stream_start') {
        const rid = d.run_id || d.thread_id;
        if (!rid) return;
        setActiveRuns((prev) => {
          if (prev.some((r) => r.run_id === rid)) return prev;
          return [
            ...prev,
            {
              run_id: rid,
              thread_id: d.thread_id || 'main',
              thread_title: d.thread_title || (d.thread_id === 'main' ? '永续主控' : '子对话任务'),
              thread_kind: d.thread_id === 'main' ? 'main' : 'sub',
              category: d.category || 'general',
              prompt_preview: d.prompt_preview || '',
              provider: d.provider || '',
              model: d.model || '',
              started_at: Number(d.started_at || Date.now()),
              stage: 'connecting',
              visible_chars: 0,
              thinking_chars: 0,
              tool_steps: [],
            },
          ];
        });
        setStreams((prev) => ({
          ...prev,
          [rid]: {
            runId: rid,
            threadId: d.thread_id || 'main',
            text: '',
            thinking: '',
            toolName: '',
            provider: d.provider,
            model: d.model,
          },
        }));
        return;
      }

      if (eventName === 'stream_delta') {
        const key = d.run_id || d.thread_id;
        if (!key) return;
        setStreams((prev) => {
          const cur = prev[key] || {
            runId: key,
            threadId: d.thread_id || 'main',
            text: '',
            thinking: '',
            toolName: '',
            provider: d.provider,
            model: d.model,
          };
          return {
            ...prev,
            [key]: { ...cur, text: d.visible_text ?? cur.text + String(d.delta || '') },
          };
        });
        return;
      }

      if (eventName === 'stream_thinking') {
        const key = d.run_id || d.thread_id;
        if (!key) return;
        setStreams((prev) => {
          const cur = prev[key] || {
            runId: key,
            threadId: d.thread_id || 'main',
            text: '',
            thinking: '',
            toolName: '',
          };
          const nextThinking = d.thinking_text ?? cur.thinking + String(d.delta || '');
          return {
            ...prev,
            [key]: { ...cur, thinking: String(nextThinking).slice(-280) },
          };
        });
        return;
      }

      if (eventName === 'stream_tool') {
        const key = d.run_id || d.thread_id;
        if (!key || !d.step?.name) return;
        setStreams((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          return { ...prev, [key]: { ...cur, toolName: String(d.step.name) } };
        });
        return;
      }

      if (eventName === 'stream_end') {
        if (d.run_id) {
          setActiveRuns((prev) => prev.filter((r) => r.run_id !== d.run_id));
          setStreams((prev) => {
            const next = { ...prev };
            delete next[d.run_id];
            return next;
          });
        } else if (d.thread_id) {
          setActiveRuns((prev) => prev.filter((r) => r.thread_id !== d.thread_id));
          setStreams((prev) => {
            const next = { ...prev };
            for (const [k, v] of Object.entries(next)) {
              if (v.threadId === d.thread_id) delete next[k];
            }
            return next;
          });
        }
        api.listThreads(true).then((r) => setThreads(r.threads || [])).catch(() => {});
        api.getQuota(false).then(setQuota).catch(() => {});
        return;
      }

      if (eventName === 'queue_updated') {
        if (Array.isArray(d.pending_queues)) {
          setPendingQueues(d.pending_queues);
        }
        return;
      }

      if (
        eventName === 'thread_created' ||
        eventName === 'thread_updated' ||
        eventName === 'thread_deleted' ||
        eventName === 'thread_folded'
      ) {
        api.listThreads(true).then((r) => setThreads(r.threads || [])).catch(() => {});
        return;
      }

      if (eventName === 'deliverable_ready') {
        const item = d.deliverable as DeliverablePayload | undefined;
        if (item) {
          setDeliverables((prev) => [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 32));
          showToast(`最终产出已送达：${item.title || '新报告'}`, 'outputs');
        } else {
          api.listDeliverables(24).then((r) => setDeliverables(r.deliverables || [])).catch(() => {});
        }
        return;
      }

      if (eventName === 'execution_changed') {
        window.dispatchEvent(new Event('corda:execution'));
        return;
      }
      if (eventName === 'needs_you_changed' || eventName === 'pty_status' || eventName === 'clarification_requested' || eventName === 'clarification_resolved') {
        api.getNeedsYou().then(setNeedsYou).catch(() => {});
        return;
      }

      if (eventName === 'remote_devices_changed') {
        if (d.action === 'revoked_all' || (d.action === 'revoked' && d.device_id && d.device_id === session.device?.id)) {
          clearRemoteDeviceToken();
          setSession((prev) => (prev ? { ...prev, authenticated: false, device: null } : prev));
          setPairError('此手机设备已在电脑端被吊销授权，请重新扫码配对');
        }
      }
    };

    let closeStream: () => void;
    if (isNativeApp) {
      const conn = openAuthenticatedSse({
        getToken: getRemoteDeviceToken,
        onOpen: () => setConnected(true),
        onError: () => setConnected(false),
        onEvent: dispatchEvent,
        onAuthLost: () => {
          clearRemoteDeviceToken();
          setSession((prev) => (prev ? { ...prev, authenticated: false, device: null } : prev));
          setPairError('设备授权已失效，请重新扫码绑定');
        },
        onFailover: (ep) => {
          setActiveServerUrl(ep.url);
          showToast(`网络切换，已自动切至 ${ep.label}`);
          loadWorkspace();
        },
      });
      closeStream = () => conn.close();
    } else {
      const es = new EventSource('/api/events', { withCredentials: true });
      es.onopen = () => setConnected(true);
      es.onerror = () => setConnected(false);
      const tracked = [
        'connected',
        'message_created',
        'stream_start',
        'stream_delta',
        'stream_thinking',
        'stream_tool',
        'stream_end',
        'queue_updated',
        'thread_created',
        'thread_updated',
        'thread_deleted',
        'thread_folded',
        'deliverable_ready',
        'execution_changed',
        'needs_you_changed',
        'pty_status',
        'clarification_requested',
        'clarification_resolved',
        'remote_devices_changed',
      ];
      for (const name of tracked) {
        es.addEventListener(name, (ev) => dispatchEvent(name, (ev as MessageEvent).data || '{}'));
      }
      closeStream = () => es.close();
    }

    // Re-sync cleanly whenever phone wakes from sleep / returns from another app
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadWorkspace();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      closeStream();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isNativeApp, activeServerUrl, session?.authenticated, session?.device?.id, loadWorkspace, showToast]);

  // Auto-scroll main feed when new messages arrive on command tab
  useEffect(() => {
    if (tab === 'command' && !selectedSubId) {
      mainFeedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [mainMessages.length, tab, selectedSubId]);

  useEffect(() => {
    if (selectedSubId) {
      loadSubMessages(selectedSubId);
    }
  }, [selectedSubId, loadSubMessages]);

  useEffect(() => {
    if (selectedSubId) {
      subFeedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [subMessages.length, selectedSubId]);

  const sendMainCommand = async (rawText?: string) => {
    const text = String(rawText ?? composer).trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await api.sendMessage('main', {
        content: text,
        provider: selectedProvider || undefined,
        model: selectedModel || undefined,
        queue_mode: 'parallel',
      });
      if (rawText === undefined) setComposer('');
    } catch (err) {
      if (!handleAuthError(err)) {
        showToast(`发送失败：${(err as Error).message}`);
      }
    } finally {
      setSending(false);
    }
  };

  const sendSubCommand = async () => {
    if (!selectedSubId) return;
    const text = subComposer.trim();
    if (!text || subSending) return;
    setSubSending(true);
    try {
      await api.sendMessage(selectedSubId, { content: text });
      setSubComposer('');
    } catch (err) {
      if (!handleAuthError(err)) {
        showToast(`发送失败：${(err as Error).message}`);
      }
    } finally {
      setSubSending(false);
    }
  };

  const handleResolveClarification = async (payload: ResolveClarificationInput) => {
    try {
      await api.resolveClarification('main', payload);
      showToast('已确认任务目标，电脑正在执行');
      const mainRes = await api.listMessages('main', { limit: 45 });
      setMainMessages(mainRes.messages || []);
    } catch (err) {
      if (!handleAuthError(err)) {
        showToast(`确认失败：${(err as Error).message}`);
      }
    }
  };

  const toggleVoiceDictation = () => {
    const SpeechCtor = (
      window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRecognition;
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
      }
    ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
        }
      ).webkitSpeechRecognition;

    if (!SpeechCtor) {
      showToast('当前浏览器不支持原生语音识别，可直接使用手机输入法语音键');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = 'zh-CN';
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setComposer((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const handleThemePick = (mode: 'light' | 'dark', palette: 'obsidian' | 'warm') => {
    setThemeMode(mode);
    setThemePalette(palette);
    applyDomTheme(mode, palette);
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleLogoutDevice = async () => {
    try {
      await api.logoutRemoteDevice();
    } catch {
      // ignore
    }
    clearRemoteDeviceToken();
    setSession((prev) => (prev ? { ...prev, authenticated: false, device: null } : prev));
    showToast('已解绑并退出当前手机');
  };

  const subThreads = useMemo(() => threads.filter((t) => t.kind === 'sub'), [threads]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.slug, c])), [categories]);
  const filteredSubThreads = useMemo(() => {
    return subThreads.filter((t) => {
      if (taskFilter === 'active') return t.status === 'running' || t.status === 'queued' || t.status === 'waiting_user';
      if (taskFilter === 'done') return t.status === 'done';
      return true;
    });
  }, [subThreads, taskFilter]);

  const selectedSubThread = useMemo(
    () => subThreads.find((t) => t.id === selectedSubId) || null,
    [subThreads, selectedSubId]
  );

  const mainStreams = useMemo(
    () => Object.values(streams).filter((s) => s.threadId === 'main'),
    [streams]
  );
  const subStreams = useMemo(
    () => (selectedSubId ? Object.values(streams).filter((s) => s.threadId === selectedSubId) : []),
    [streams, selectedSubId]
  );
  const mainQueue = useMemo(() => pendingQueues.filter((q) => q.thread_id === 'main'), [pendingQueues]);
  const activeCount = activeRuns.length;

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
    );

  // Extract compact quota percentages from QuotaStatus.channels / agy_quotas / codex_quotas
  const agyQuotaPct = useMemo(() => {
    const ch = quota?.channels?.find((c) => c.provider === 'antigravity');
    if (typeof ch?.five_hour?.pct === 'number') return Math.round(ch.five_hour.pct);
    const list = (quota?.agy_quotas || []).map((q) => q.remaining_pct).filter((v): v is number => typeof v === 'number');
    return list.length > 0 ? Math.round(Math.min(...list)) : null;
  }, [quota]);

  const codexQuotaPct = useMemo(() => {
    const ch = quota?.channels?.find((c) => c.provider === 'codex');
    if (typeof ch?.five_hour?.pct === 'number') return Math.round(ch.five_hour.pct);
    const list = (quota?.codex_quotas || []).map((q) => q.remaining_pct).filter((v): v is number => typeof v === 'number');
    return list.length > 0 ? Math.round(list[0]) : null;
  }, [quota]);

  // ============================================================================
  // 1. Loading / Pairing Lock Screen (Zero-Trust Remote Gate)
  // ============================================================================
  if (checkingSession) {
    return (
      <div className="cm-shell cm-center-screen">
        <div className="cm-lock-card">
          <div className="cm-lock-logo">
            <CordaLogoMark size={30} busy />
          </div>
          <h1>Corda 铭弦</h1>
          <p className="cm-muted">正在验证加密通道与设备登录态…</p>
        </div>
      </div>
    );
  }

  if (session && !session.authenticated) {
    const activeEp = getActiveEndpointMeta();
    return (
      <div className="cm-shell cm-center-screen">
        <div className="cm-lock-card">
          <div className="cm-lock-logo">
            <CordaLogoMark size={30} busy={pairingBusy || probingServer} />
          </div>
          <span className="cm-enc-badge">
            <ShieldCheck size={13} />
            <span>{isNativeApp ? 'Corda 独立客户端 · 零信任加密直连' : '双通道零信任 HTTPS 加密'}</span>
          </span>
          <h1>配对你的电脑</h1>
          <p className="cm-muted">
            目标主机：<strong>{session.host_name}</strong>
          </p>

          {isNativeApp && (
            <div
              style={{
                width: '100%',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--tonal-1, rgba(148,163,184,0.1))',
                border: '1px solid var(--border-2, rgba(148,163,184,0.2))',
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                  <Server size={13} color="var(--primary)" />
                  {activeEp?.label || '自动选择服务器'}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="cm-mini-ghost"
                    disabled={probingServer}
                    onClick={async () => {
                      await handleProbeServers(false);
                      await checkSession();
                    }}
                  >
                    <RefreshCw size={11.5} className={probingServer ? 'spin' : ''} />
                    {probingServer ? '测速中' : '测速切换'}
                  </button>
                  <button
                    type="button"
                    className="cm-mini-ghost"
                    onClick={() => setShowServerConfig((v) => !v)}
                  >
                    {showServerConfig ? '收起' : '线路'}
                  </button>
                </div>
              </div>
              {activeServerUrl && (
                <div style={{ fontSize: 11, opacity: 0.72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activeServerUrl}
                </div>
              )}
              {showServerConfig && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                  {endpoints.map((ep) => {
                    const pr = probeResults.find((x) => x.endpoint.url === ep.url);
                    const isCur = ep.url === activeServerUrl;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        onClick={async () => {
                          setActiveServerBaseUrl(ep.url);
                          setActiveServerUrl(ep.url);
                          await checkSession();
                        }}
                        style={{
                          textAlign: 'left',
                          padding: '7px 10px',
                          borderRadius: 9,
                          border: isCur ? '1px solid var(--primary)' : '1px solid var(--border-1, rgba(148,163,184,0.22))',
                          background: isCur ? 'rgba(59, 130, 246, 0.12)' : 'transparent',
                          color: 'inherit',
                          fontSize: 11.5,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ep.label}</span>
                        <span style={{ fontSize: 10.5, opacity: 0.8, flexShrink: 0 }}>
                          {pr ? (pr.ok ? `${pr.latencyMs}ms` : pr.error || '离线') : isCur ? '当前' : '切换'}
                        </span>
                      </button>
                    );
                  })}
                  <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                    <input
                      type="url"
                      placeholder="添加自定义服务器 https://..."
                      value={customServerInput}
                      onChange={(e) => setCustomServerInput(e.target.value)}
                      className="cm-text-input"
                      style={{ flex: 1, height: 34, fontSize: 12 }}
                    />
                    <button
                      type="button"
                      className="cm-mini-ghost"
                      onClick={async () => {
                        const added = upsertCustomEndpoint(customServerInput);
                        if (added) {
                          setCustomServerInput('');
                          setEndpoints(getSavedEndpoints());
                          setActiveServerUrl(added.url);
                          await checkSession();
                        }
                      }}
                    >
                      保存
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!session.remote_enabled ? (
            <div className="cm-error-box">
              电脑端已暂时关闭手机远程控制。请在电脑 Corda 桌面端「设置 → 手机远程控制」中重新开启。
            </div>
          ) : (
            <form
              className="cm-pair-form"
              onSubmit={(e) => {
                e.preventDefault();
                performPair(pairCodeInput, pairDeviceName);
              }}
            >
              <button
                type="button"
                className="cm-primary-btn"
                style={{ marginBottom: 4 }}
                disabled={pairingBusy}
                onClick={() => setQrOpen(true)}
              >
                <Camera size={16} />
                <span>打开相机 · 扫描电脑二维码一键绑定</span>
              </button>

              <label htmlFor="cm-pair-code" className="cm-field-label">
                或手动输入 8 位一次性配对码
              </label>
              <input
                id="cm-pair-code"
                type="text"
                inputMode="text"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                placeholder="例如：AB12-CD34"
                value={pairCodeInput}
                onChange={(e) => setPairCodeInput(formatCodeInput(e.target.value))}
                className="cm-pair-input"
                disabled={pairingBusy}
                required
              />

              <label htmlFor="cm-device-name" className="cm-field-label">
                设备备注名（可选）
              </label>
              <input
                id="cm-device-name"
                type="text"
                placeholder="例如：OPPO Find X7"
                value={pairDeviceName}
                onChange={(e) => setPairDeviceName(e.target.value)}
                className="cm-text-input"
                disabled={pairingBusy}
              />

              {pairError && (
                <div className="cm-error-box" role="alert">
                  {pairError}
                </div>
              )}

              <button type="submit" className="cm-primary-btn" disabled={pairingBusy || pairCodeInput.length < 7}>
                <Lock size={15} />
                <span>{pairingBusy ? '正在安全验证并绑定…' : '安全绑定并进入移动主控'}</span>
              </button>
            </form>
          )}

          <div className="cm-pair-guide">
            <div className="cm-pair-guide-title">如何完成首次配对？</div>
            <ol>
              <li>在电脑打开 Corda 桌面端，点击右上角手机图标打开「手机远程控制」</li>
              <li>点击上方「扫描电脑二维码」对准屏幕扫码，或手动输入 8 位配对码</li>
              <li>绑定后令牌安全保存在本机 App 内，下次打开自动直连并支持多通道故障切换</li>
            </ol>
          </div>
        </div>

        <QrScannerModal open={qrOpen} onClose={() => setQrOpen(false)} onDetected={handleQrDetected} />
      </div>
    );
  }

  // ============================================================================
  // 2. Authenticated Mobile Workbench (4-Tab Obsidian Prism PWA)
  // ============================================================================
  const availableProviders = (providers?.providers || []).filter((p) => p.authenticated || p.id === 'simulator');

  return (
    <div className="cm-shell">
      {/* Top Frosted Glass Status Bar */}
      <header className="cm-topbar">
        <div className="cm-topbar-left">
          {selectedSubThread ? (
            <button
              type="button"
              className="cm-icon-btn"
              onClick={() => setSelectedSubId(null)}
              aria-label="返回任务列表"
            >
              <ArrowLeft size={19} />
            </button>
          ) : (
            <div className="cm-brand-badge">
              <CordaLogoMark size={18} busy={activeCount > 0} />
            </div>
          )}
          <div className="cm-topbar-title-box">
            <div className="cm-topbar-title">
              {selectedSubThread ? selectedSubThread.title : 'Corda 移动主控'}
            </div>
            <div className="cm-topbar-sub">
              <span className={`cm-conn-dot ${connected ? 'is-ok' : 'is-off'}`} aria-hidden="true" />
              <span>
                {connected
                  ? session?.is_remote
                    ? `${session.host_name} · 加密在线`
                    : `${session?.host_name || '本机'} · 实时在线`
                  : '正在重连电脑…'}
              </span>
            </div>
          </div>
        </div>

        <div className="cm-topbar-right">
          {activeCount > 0 && (
            <button
              type="button"
              className="cm-live-pill"
              onClick={() => {
                setSelectedSubId(null);
                setTab('command');
              }}
              aria-label={`当前有 ${activeCount} 个任务执行中`}
            >
              <Zap size={12} />
              <span>{activeCount} 运行</span>
            </button>
          )}
          {agyQuotaPct !== null && !selectedSubThread && (
            <button
              type="button"
              className="cm-quota-chip"
              onClick={() => setTab('device')}
              aria-label={`Antigravity 额度余量 ${agyQuotaPct}%`}
            >
              AGY {agyQuotaPct}%
            </button>
          )}
          <button
            type="button"
            className="cm-icon-btn"
            onClick={() => handleThemePick(themeMode === 'dark' ? 'light' : 'dark', themePalette)}
            aria-label={themeMode === 'dark' ? '切换浅色主题' : '切换深色主题'}
          >
            {themeMode === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>

      {/* Live Toast Pill */}
      {toast && (
        <div
          className="cm-toast"
          role="status"
          onClick={() => {
            if (toast.actionTab) {
              setSelectedSubId(null);
              setTab(toast.actionTab);
            }
            setToast(null);
          }}
        >
          <Sparkles size={14} />
          <span>{toast.text}</span>
          {toast.actionTab && <ChevronRight size={14} />}
        </div>
      )}

      {/* Main Content Area */}
      <main className="cm-main">
        {/* ======================== SUB-THREAD DRILL-DOWN VIEW ======================== */}
        {selectedSubThread ? (
          <div className="cm-chat-wrap">
            <div className="cm-sub-meta-bar">
              <span className={`cm-status-chip is-${statusLabel(selectedSubThread.status).tone}`}>
                {statusLabel(selectedSubThread.status).text}
              </span>
              {selectedSubThread.worktree_branch && (
                <span className="cm-branch-chip">
                  <GitBranch size={11} />
                  {selectedSubThread.worktree_branch}
                </span>
              )}
              <div className="cm-sub-actions">
                {selectedSubThread.status === 'running' && (
                  <button
                    type="button"
                    className="cm-mini-danger"
                    onClick={() => api.stopThread(selectedSubThread.id).then(() => showToast('已发送中止指令'))}
                  >
                    <Square size={11} fill="currentColor" />
                    中止
                  </button>
                )}
                <button
                  type="button"
                  className="cm-mini-ghost"
                  onClick={async () => {
                    try {
                      await api.foldThread(selectedSubThread.id);
                      showToast('已将子对话成果折叠回主控');
                    } catch (err) {
                      showToast(`折叠失败：${(err as Error).message}`);
                    }
                  }}
                >
                  折叠汇报
                </button>
              </div>
            </div>

            <div className="cm-feed">
              {subLoading && subMessages.length === 0 ? (
                <div className="cm-empty-card">正在读取子对话记录…</div>
              ) : (
                subMessages.map((msg) => (
                  <article key={msg.id} className={`cm-msg is-${msg.role}`}>
                    <div className="cm-msg-head">
                      <span>{msg.role === 'user' ? '你' : msg.role === 'assistant' ? 'Corda 子代理' : msg.role}</span>
                      <time>{formatRelTime(msg.created_at)}</time>
                    </div>
                    <div className="cm-msg-body">
                      <MarkdownView content={msg.content || '(无文本输出)'} />
                      {msg.meta?.media && msg.meta.media.length > 0 && (
                        <DeliverableMediaGallery media={msg.meta.media} compact maxGridItems={4} />
                      )}
                    </div>
                  </article>
                ))
              )}

              {subStreams.map((st) => (
                <article key={st.runId} className="cm-msg is-assistant is-streaming">
                  <div className="cm-msg-head">
                    <span className="cm-stream-tag">
                      <Sparkles size={12} /> 电脑执行中 {st.toolName ? `· ${st.toolName}` : ''}
                    </span>
                  </div>
                  <div className="cm-msg-body">
                    {st.text ? <MarkdownView content={st.text} /> : <p className="cm-muted">正在推演与调用本地工具…</p>}
                  </div>
                </article>
              ))}
              <div ref={subFeedEndRef} />
            </div>

            <form
              ref={subFormRef}
              className="cm-composer-dock"
              onSubmit={(e) => {
                e.preventDefault();
                sendSubCommand();
              }}
            >
              <label htmlFor="cm-sub-input" className="cm-sr-only">
                向该子对话追加指令
              </label>
              <textarea
                id="cm-sub-input"
                className="cm-textarea"
                placeholder="向此子对话追加指令…"
                value={subComposer}
                onChange={(e) => setSubComposer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    e.preventDefault();
                    subFormRef.current?.requestSubmit();
                  }
                }}
              />
              <button type="submit" className="cm-send-btn" disabled={subSending || !subComposer.trim()} aria-label="发送给子对话">
                <Send size={18} />
              </button>
            </form>
          </div>
        ) : (
          <>
            {/* ======================== TAB 1: COMMAND (永续主控) ======================== */}
            {tab === 'command' && (
              <div className="cm-chat-wrap">
                {/* Corda 2.0 Pinned "Needs You" Priority Decision Inbox Banner */}
                {needsYou && needsYou.total > 0 && (
                  <div
                    role="region"
                    aria-label="待你拍板优先收件箱"
                    style={{
                      maxHeight: '36dvh',
                      overflowY: 'auto',
                      flexShrink: 0,
                      margin: '8px 12px 0',
                      padding: '9px 11px',
                      borderRadius: 12,
                      border: '1px solid rgba(245, 158, 11, 0.45)',
                      background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.14), rgba(92, 141, 255, 0.08))',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: '#f59e0b' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <BellRing size={13} />
                        待你拍板 ({needsYou.total})
                      </span>
                      <span style={{ fontSize: 10.5, opacity: 0.8 }}>Corda {release}</span>
                    </div>
                    {needsYou.total > 3 && (
                      <button className="cm-mini-ghost" onClick={() => setShowAllDecisions(v => !v)}>
                        {showAllDecisions ? '收起' : '查看全部待办'}
                      </button>
                    )}
                    {needsYou.items.slice(0, showAllDecisions ? undefined : 3).map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: 12,
                          paddingTop: 5,
                          borderTop: '1px dashed rgba(245, 158, 11, 0.25)',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.title}
                          </div>
                          <div style={{ fontSize: 11, opacity: 0.78, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.subtitle}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="cm-mini-ghost"
                          style={{ flexShrink: 0, borderColor: 'rgba(245,158,11,0.5)', color: '#f59e0b' }}
                          onClick={async () => {
                            try {
                              if (item.kind === 'task_review' && item.workflow_id) {
                                setSelectedSubId(null);
                                setWorkflow(item.workflow_id);
                                setTaskFilter('history');
                                setTab('tasks');
                              } else if (item.kind === 'worktree_merge' && item.thread_id) {
                                if (!window.confirm(`${item.title}\n${item.subtitle}\n确认合并此工作树？`)) return;
                                const result = await api.mergeWorktree(item.thread_id, true);
                                showToast(result.warning || '已合并 Worktree 分支');
                              } else if (item.kind === 'skill_draft' && item.draft_id) {
                                await api.approveSkillDraft(item.draft_id);
                                showToast('已批准收录新技能');
                              } else if (item.kind === 'pty_input' && item.pty_id) {
                                if (!session?.allow_terminal) {
                                  showToast('请在电脑端打开终端处理此提示');
                                  return;
                                }
                                const { session: terminal } = await api.getPtySession(item.pty_id);
                                if (terminal.status !== 'needs_input' || terminal.updated_at !== item.created_at) {
                                  showToast('终端提示已变化，请刷新后核对');
                                } else if (/password|passphrase|密码|口令/i.test(terminal.last_prompt_line)) {
                                  showToast('请在电脑端终端输入凭据');
                                } else {
                                  const answer = window.prompt(`${terminal.title}\n${terminal.last_prompt_line}\n回复将发送到终端，留空表示回车。`);
                                  if (answer !== null) {
                                    await api.writePtyInput(item.pty_id, answer + '\n', terminal.updated_at);
                                    showToast('已发送终端回复');
                                  }
                                }
                              } else if (item.kind === 'review_annotations' && item.thread_id) {
                                await api.dispatchAnnotations({ thread_id: item.thread_id });
                                showToast('已打包批注发回返工');
                              } else if (item.thread_id && item.thread_id !== 'main') {
                                setSelectedSubId(item.thread_id);
                              }
                              setNeedsYou(await api.getNeedsYou());
                            } catch (err) {
                              showToast(`处理失败：${(err as Error).message}`);
                            }
                          }}
                        >
                          {item.kind === 'worktree_merge'
                            ? '合并'
                            : item.kind === 'skill_draft'
                              ? '批准'
                              : item.kind === 'pty_input'
                                ? '核对提示'
                                : item.kind === 'review_annotations'
                                  ? '发回'
                                  : '查看'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Live Active Runs & Queue Control Strip */}
                {(activeRuns.length > 0 || mainQueue.length > 0) && (
                  <div className="cm-active-strip" role="region" aria-label="电脑实时运行队列">
                    {activeRuns.map((run) => {
                      const live = streams[run.run_id];
                      return (
                        <div key={run.run_id} className="cm-run-pill">
                          <span className="cm-run-dot" aria-hidden="true" />
                          <div className="cm-run-meta">
                            <strong>{run.thread_title || '永续主控'}</strong>
                            <span>{live?.toolName ? `工具：${live.toolName}` : run.prompt_preview || '正在执行…'}</span>
                          </div>
                          <button
                            type="button"
                            className="cm-run-stop"
                            onClick={() => api.stopThread(run.thread_id, { run_id: run.run_id }).then(() => showToast('已请求中止该路任务'))}
                            aria-label={`中止 ${run.thread_title || '任务'}`}
                          >
                            <Square size={11} fill="currentColor" />
                          </button>
                        </div>
                      );
                    })}
                    {mainQueue.map((q) => (
                      <div key={q.queue_id} className="cm-run-pill is-queued">
                        <div className="cm-run-meta">
                          <strong>排队 #{q.position}</strong>
                          <span>{q.prompt_preview}</span>
                        </div>
                        <button
                          type="button"
                          className="cm-run-act"
                          onClick={() => api.promoteQueueItem(q.queue_id).then(() => showToast('已置顶优先执行'))}
                          aria-label="插队优先执行"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          className="cm-run-act"
                          onClick={() => api.cancelQueueItem(q.queue_id).then(() => showToast('已取消排队指令'))}
                          aria-label="取消排队"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Main Conversation Stream */}
                <div className="cm-feed">
                  {mainMessages.length === 0 && !loading && (
                    <div className="cm-hero-empty">
                      <div className="cm-hero-orb">
                        <CordaLogoMark size={26} />
                      </div>
                      <h2>随时随地指挥你的电脑</h2>
                      <p>下发自然语言任务，Corda 会自动拆分子对话在电脑端并行执行，完成后推送最终成果。</p>
                      <div className="cm-quick-chips">
                        {QUICK_PROMPTS.map((qp) => (
                          <button key={qp} type="button" className="cm-quick-chip" onClick={() => sendMainCommand(qp)}>
                            <Sparkles size={13} />
                            <span>{qp}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {mainMessages.map((msg) => {
                    const brief = msg.meta?.yolo_brief || msg.content;
                    const clarification = msg.meta?.clarification;
                    const isFold = msg.role === 'fold';
                    return (
                      <article key={msg.id} className={`cm-msg is-${msg.role}`}>
                        <div className="cm-msg-head">
                          <span>
                            {msg.role === 'user'
                              ? '手机指令'
                              : isFold
                                ? `成果汇报 · ${msg.meta?.from_thread_title || '子对话'}`
                                : 'Corda 永续主控'}
                          </span>
                          <time>{formatRelTime(msg.created_at)}</time>
                        </div>
                        <div className="cm-msg-body">
                          {brief && <MarkdownView content={brief} />}
                          {clarification && (
                            <div className="cm-clarify-wrap">
                              <ClarificationCard
                                messageId={msg.id}
                                clarification={clarification}
                                variant="compact"
                                onResolve={handleResolveClarification}
                                onSelectThread={(tid) => {
                                  setSelectedSubId(tid);
                                  setTab('tasks');
                                }}
                              />
                            </div>
                          )}
                          {msg.meta?.media && msg.meta.media.length > 0 && (
                            <DeliverableMediaGallery media={msg.meta.media} compact maxGridItems={4} />
                          )}
                          {msg.meta?.from_thread_id && (
                            <button
                              type="button"
                              className="cm-jump-thread-btn"
                              onClick={() => {
                                setSelectedSubId(msg.meta.from_thread_id || null);
                                setTab('tasks');
                              }}
                            >
                              <span>查看子对话完整过程</span>
                              <ChevronRight size={14} />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}

                  {mainStreams.map((st) => (
                    <article key={st.runId} className="cm-msg is-assistant is-streaming">
                      <div className="cm-msg-head">
                        <span className="cm-stream-tag">
                          <Sparkles size={12} /> 电脑主控推演中 {st.toolName ? `· ${st.toolName}` : ''}
                        </span>
                      </div>
                      <div className="cm-msg-body">
                        {st.text ? (
                          <MarkdownView content={st.text} />
                        ) : (
                          <p className="cm-muted">{st.thinking || '正在调度本机智能体与共享记忆…'}</p>
                        )}
                      </div>
                    </article>
                  ))}

                  <div ref={mainFeedEndRef} />
                </div>

                {/* Sticky Bottom Mobile Composer */}
                <div className="cm-composer-shell">
                  <div className="cm-composer-toolbar">
                    <button
                      type="button"
                      className="cm-model-pill"
                      onClick={() => setModelSheetOpen(true)}
                    >
                      <Cpu size={13} />
                      <span>
                        {selectedProvider === 'antigravity'
                          ? 'AGY'
                          : selectedProvider === 'codex'
                            ? 'Codex'
                            : selectedProvider === 'openai_compat'
                              ? 'API'
                              : selectedProvider}
                        {selectedModel ? ` · ${modelFamily(selectedModel)}` : ''}
                      </span>
                    </button>
                    {mainMessages.length > 0 && (
                      <button
                        type="button"
                        className="cm-mini-ghost"
                        onClick={() => sendMainCommand(QUICK_PROMPTS[0])}
                      >
                        汇报进展
                      </button>
                    )}
                  </div>

                  <form
                    ref={mainFormRef}
                    className="cm-composer-dock"
                    onSubmit={(e) => {
                      e.preventDefault();
                      sendMainCommand();
                    }}
                  >
                    <label htmlFor="cm-main-input" className="cm-sr-only">
                      向电脑永续主控下发指令
                    </label>
                    {speechSupported && (
                      <button
                        type="button"
                        className={`cm-voice-btn ${listening ? 'is-live' : ''}`}
                        onClick={toggleVoiceDictation}
                        aria-label={listening ? '停止语音输入' : '语音输入指令'}
                      >
                        {listening ? <MicOff size={18} /> : <Mic size={18} />}
                      </button>
                    )}
                    <textarea
                      id="cm-main-input"
                      className="cm-textarea"
                      placeholder="给电脑下达任务，支持多路并发无阻塞…"
                      value={composer}
                      onChange={(e) => setComposer(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          e.preventDefault();
                          mainFormRef.current?.requestSubmit();
                        }
                      }}
                    />
                    <button
                      type="submit"
                      className="cm-send-btn"
                      disabled={sending || !composer.trim()}
                      aria-label="发送指令到电脑"
                    >
                      <Send size={18} />
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* ======================== TAB 2: TASKS (子对话任务) ======================== */}
            {tab === 'tasks' && (
              <div className="cm-page-scroll">
                <div className="cm-filter-bar" role="tablist" aria-label="筛选子对话状态">
                  {(
                    [
                      ['all', `全部 (${subThreads.length})`],
                      ['history', '执行记录'],
                      ['active', `进行中 (${subThreads.filter((t) => ['running', 'queued', 'waiting_user'].includes(t.status)).length})`],
                      ['done', `已完成 (${subThreads.filter((t) => t.status === 'done').length})`],
                    ] as Array<[TaskFilter, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={taskFilter === id}
                      className={`cm-filter-pill ${taskFilter === id ? 'is-active' : ''}`}
                      onClick={() => { setWorkflow(undefined); setTaskFilter(id); }}
                    >
                      {label}
                    </button>
                  ))}
                  {taskFilter !== 'history' && (
                    <button
                      type="button"
                      className="cm-icon-btn is-sm"
                      onClick={() => loadWorkspace()}
                      aria-label="刷新任务列表"
                    >
                      <RefreshCw size={15} />
                    </button>
                  )}
                </div>

                {taskFilter === 'history' ? (
                  <React.Suspense fallback={<p>正在加载执行记录…</p>}>
                    <ExecutionTimeline key={workflow || 'all'} initialWorkflow={workflow}
                      onOpen={id => {
                        setSelectedSubId(id === 'main' ? null : id);
                        setTab(id === 'main' ? 'command' : 'tasks');
                      }} onNotify={showToast} />
                  </React.Suspense>
                ) : filteredSubThreads.length === 0 ? (
                  <div className="cm-empty-card">
                    <Layers size={24} />
                    <p>当前筛选下暂无子对话任务，可在「主控」直接下达任务自动拆分。</p>
                  </div>
                ) : (
                  <div className="cm-card-list">
                    {filteredSubThreads.map((t) => {
                      const cat = categoryMap.get(t.category);
                      const st = statusLabel(t.status);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          className="cm-task-card"
                          onClick={() => setSelectedSubId(t.id)}
                        >
                          <div className="cm-task-top">
                            <span className="cm-cat-chip">
                              <i style={{ background: cat?.color || '#669DF6' }} aria-hidden="true" />
                              {cat?.name || t.category}
                            </span>
                            <span className={`cm-status-chip is-${st.tone}`}>{st.text}</span>
                          </div>
                          <h3 className="cm-task-title">{t.title}</h3>
                          {t.fold_summary && <p className="cm-task-summary">{t.fold_summary}</p>}
                          <div className="cm-task-foot">
                            <span>{t.message_count} 条消息</span>
                            {t.worktree_branch && (
                              <span className="cm-branch-inline">
                                <GitBranch size={11} /> {t.worktree_branch}
                              </span>
                            )}
                            <span className="cm-task-time">{formatRelTime(t.last_activity_at || t.updated_at)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ======================== TAB 3: OUTPUTS (最终产出) ======================== */}
            {tab === 'outputs' && (
              <div className="cm-page-scroll">
                <div className="cm-section-bar">
                  <h2>最终产出结果舱</h2>
                  <button
                    type="button"
                    className="cm-icon-btn is-sm"
                    onClick={() => api.listDeliverables(24).then((r) => setDeliverables(r.deliverables || []))}
                    aria-label="刷新最终产出"
                  >
                    <RefreshCw size={15} />
                  </button>
                </div>

                {deliverables.length === 0 ? (
                  <div className="cm-empty-card">
                    <Award size={24} />
                    <p>电脑完成任务并通过交付质检后，最终报告、图表与动图会自动送达这里。</p>
                  </div>
                ) : (
                  <div className="cm-card-list">
                    {deliverables.map((d) => (
                      <article key={d.id} className="cm-deliv-card">
                        <div className="cm-deliv-head">
                          <span className="cm-deliv-badge">
                            <Award size={12} /> 最终产出
                          </span>
                          {d.quality_gate && (
                            <span className="cm-gate-chip">
                              <CheckCircle2 size={11} /> 质检 {d.quality_gate.score}%
                            </span>
                          )}
                          <span className="cm-task-time">{formatRelTime(d.created_at)}</span>
                        </div>
                        <h3 className="cm-task-title">{d.title}</h3>
                        {d.summary && <p className="cm-task-summary">{d.summary}</p>}
                        {d.media && d.media.length > 0 && (
                          <div className="cm-deliv-media">
                            <DeliverableMediaGallery media={d.media} compact maxGridItems={4} />
                          </div>
                        )}
                        <div className="cm-deliv-actions">
                          <button
                            type="button"
                            className="cm-primary-btn is-sm"
                            onClick={() => setReadingDeliverable(d)}
                          >
                            阅读完整报告
                          </button>
                          <button
                            type="button"
                            className="cm-mini-ghost"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(d.content || d.summary || '');
                                setCopiedId(d.id);
                                window.setTimeout(() => setCopiedId(null), 1600);
                              } catch {
                                showToast('复制失败');
                              }
                            }}
                          >
                            {copiedId === d.id ? <Check size={13} /> : <Copy size={13} />}
                            <span>{copiedId === d.id ? '已复制' : '复制'}</span>
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ======================== TAB 4: DEVICE (电脑与设备) ======================== */}
            {tab === 'device' && (
              <div className="cm-page-scroll">
                <div className="cm-info-card">
                  <div className="cm-info-head">
                    <div className="cm-info-icon">
                      {connected ? <Wifi size={18} /> : <WifiOff size={18} />}
                    </div>
                    <div>
                      <h3>{session?.host_name || 'Corda 电脑端'}</h3>
                      <p>
                        {session?.is_remote
                          ? 'Tailscale 零信任 HTTPS 加密直连'
                          : '本机调试预览模式（手机外网扫码后自动启用设备令牌鉴权）'}
                      </p>
                    </div>
                  </div>
                  <div className="cm-stat-grid">
                    <div className="cm-stat-box">
                      <strong>{activeCount}</strong>
                      <span>运行中任务</span>
                    </div>
                    <div className="cm-stat-box">
                      <strong>{subThreads.length}</strong>
                      <span>子对话总数</span>
                    </div>
                    <div className="cm-stat-box">
                      <strong>{deliverables.length}</strong>
                      <span>最终产出</span>
                    </div>
                  </div>
                </div>

                {/* Live Model Quotas */}
                <div className="cm-info-card">
                  <div className="cm-card-row-head">
                    <h3>订阅额度观测</h3>
                    <button
                      type="button"
                      className="cm-mini-ghost"
                      onClick={() => api.getQuota(true).then(setQuota).then(() => showToast('额度已刷新'))}
                    >
                      <RefreshCw size={12} /> 刷新
                    </button>
                  </div>
                  <div className="cm-quota-bars">
                    <div className="cm-qbar-row">
                      <span>Antigravity</span>
                      <strong>{agyQuotaPct !== null ? `${agyQuotaPct}%` : '检测中'}</strong>
                    </div>
                    <div className="cm-qbar-track">
                      <span style={{ width: `${agyQuotaPct ?? 0}%`, background: '#3b82f6' }} />
                    </div>
                    <div className="cm-qbar-row">
                      <span>Codex (GPT)</span>
                      <strong>{codexQuotaPct !== null ? `${codexQuotaPct}%` : '未登录 / 无数据'}</strong>
                    </div>
                    <div className="cm-qbar-track">
                      <span style={{ width: `${codexQuotaPct ?? 0}%`, background: '#10b981' }} />
                    </div>
                  </div>
                </div>

                {/* Native App Multi-Channel Failover Manager OR Web PWA Install Guide */}
                {isNativeApp ? (
                  <div className="cm-info-card">
                    <div className="cm-card-row-head">
                      <h3>
                        <Globe size={15} /> 双通道加密线路（自动容灾）
                      </h3>
                      <button
                        type="button"
                        className="cm-mini-ghost"
                        disabled={probingServer}
                        onClick={async () => {
                          await handleProbeServers(false);
                          await loadWorkspace();
                        }}
                      >
                        <RefreshCw size={12} className={probingServer ? 'spin' : ''} />
                        {probingServer ? '测速中' : '测速优选'}
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 4 }}>
                      {endpoints.map((ep) => {
                        const isCur = ep.url === activeServerUrl;
                        const pr = probeResults.find((x) => x.endpoint.url === ep.url);
                        return (
                          <button
                            key={ep.id}
                            type="button"
                            onClick={async () => {
                              setActiveServerBaseUrl(ep.url);
                              setActiveServerUrl(ep.url);
                              showToast(`已切换至 ${ep.label}`);
                              await loadWorkspace();
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '9px 11px',
                              borderRadius: 11,
                              border: isCur ? '1px solid var(--primary)' : '1px solid var(--border-2)',
                              background: isCur ? 'rgba(59, 130, 246, 0.1)' : 'transparent',
                              color: 'inherit',
                              textAlign: 'left',
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 12.5, fontWeight: 650 }}>{ep.label}</div>
                              <div style={{ fontSize: 11, opacity: 0.72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {ep.url}
                              </div>
                            </div>
                            <span className="cm-gate-chip" style={{ flexShrink: 0 }}>
                              {pr ? (pr.ok ? `${pr.latencyMs}ms` : pr.error || '离线') : isCur ? '使用中' : '切换'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="cm-info-card">
                    <div className="cm-card-row-head">
                      <h3>
                        <Smartphone size={15} /> 安装为独立手机 App
                      </h3>
                      {isStandalone && <span className="cm-gate-chip">已全屏安装</span>}
                    </div>
                    {installPrompt ? (
                      <button type="button" className="cm-primary-btn" onClick={handleInstallPwa}>
                        <Download size={16} />
                        <span>一键安装 Corda 到手机主屏幕</span>
                      </button>
                    ) : (
                      <p className="cm-muted-sm">
                        {isStandalone
                          ? '当前已以独立全屏 PWA App 模式运行。'
                          : '你也可以在电脑端「手机远程控制」直接下载安装原生 Android 独立 App (.apk)，免浏览器直接运行。'}
                      </p>
                    )}
                  </div>
                )}

                {/* 4-Theme Obsidian Prism Picker */}
                <div className="cm-info-card">
                  <h3>黑曜石棱镜外观</h3>
                  <div className="cm-theme-grid">
                    {MOBILE_THEME_OPTIONS.map((t) => {
                      const active = themeMode === t.mode && themePalette === t.palette;
                      return (
                        <button
                          key={`${t.mode}-${t.palette}`}
                          type="button"
                          className={`cm-theme-btn ${active ? 'is-active' : ''}`}
                          onClick={() => handleThemePick(t.mode, t.palette)}
                        >
                          <span className="cm-theme-dot" style={{ background: t.swatch }} aria-hidden="true" />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Device Security & Logout */}
                <div className="cm-info-card">
                  <h3>当前设备授权</h3>
                  {session?.device ? (
                    <>
                      <p className="cm-muted-sm">
                        设备名：{session.device.name} · 令牌前缀 <code>{session.device.token_prefix}…</code>
                        {session.device.tailscale_user ? ` · Tailscale 账号 ${session.device.tailscale_user}` : ''}
                      </p>
                      <button type="button" className="cm-danger-btn" onClick={handleLogoutDevice}>
                        <LogOut size={15} />
                        <span>解绑并退出当前手机</span>
                      </button>
                    </>
                  ) : (
                    <div className="cm-local-tip">
                      <p className="cm-muted-sm">当前正在本机预览手机端界面。</p>
                      <a href="/" className="cm-mini-ghost">
                        返回桌面完整工作台
                      </a>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Bottom Ergonomic 4-Tab Navigation Bar */}
      {!selectedSubThread && (
        <nav className="cm-tabbar" role="tablist" aria-label="Corda 移动端主导航">
          {(
            [
              { id: 'command', label: '主控', icon: <MessageSquare size={20} />, badge: activeCount },
              { id: 'tasks', label: '任务', icon: <Layers size={20} />, badge: 0 },
              { id: 'outputs', label: '产出', icon: <Award size={20} />, badge: deliverables.length > 0 ? deliverables.length : 0 },
              { id: 'device', label: '设备', icon: <Smartphone size={20} />, badge: 0 },
            ] as Array<{ id: MobileTab; label: string; icon: React.ReactNode; badge: number }>
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`cm-tab-btn ${active ? 'is-active' : ''}`}
                onClick={() => {
                  setTab(item.id);
                  window.history.replaceState({}, '', isNativeApp ? `#${item.id}` : `/mobile#${item.id}`);
                }}
              >
                <span className="cm-tab-icon">
                  {item.icon}
                  {item.badge > 0 && item.id === 'command' && <i className="cm-tab-badge">{item.badge}</i>}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Full-Screen Native Light-Dismiss Deliverable Reader */}
      <dialog
        ref={readerDlgRef}
        className="cm-dialog"
        aria-labelledby="cm-reader-title"
        onClose={() => setReadingDeliverable(null)}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        {readingDeliverable && (
          <div className="cm-dialog-inner">
            <div className="cm-dialog-head">
              <h2 id="cm-reader-title">{readingDeliverable.title}</h2>
              <button
                type="button"
                className="cm-icon-btn"
                onClick={() => setReadingDeliverable(null)}
                aria-label="关闭阅读器"
              >
                <X size={18} />
              </button>
            </div>
            <div className="cm-dialog-body">
              {readingDeliverable.media && readingDeliverable.media.length > 0 && (
                <DeliverableMediaGallery media={readingDeliverable.media} />
              )}
              <MarkdownView content={readingDeliverable.content || readingDeliverable.summary || ''} />
            </div>
          </div>
        )}
      </dialog>

      {/* Provider / Model Picker Sheet */}
      <dialog
        ref={modelDlgRef}
        className="cm-dialog cm-sheet-dialog"
        aria-labelledby="cm-model-title"
        onClose={() => setModelSheetOpen(false)}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="cm-dialog-inner">
          <div className="cm-dialog-head">
            <h2 id="cm-model-title">选择电脑端执行通道</h2>
            <button
              type="button"
              className="cm-icon-btn"
              onClick={() => setModelSheetOpen(false)}
              aria-label="关闭模型选择"
            >
              <X size={18} />
            </button>
          </div>
          <div className="cm-dialog-body">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <button type="button" className="prism-btn" disabled={refreshingModels} onClick={async () => {
                setRefreshingModels(true);
                try {
                  setProviders(await api.refreshProviders());
                } catch (err) {
                  showToast(`刷新失败 ${(err as Error).message}`);
                } finally {
                  setRefreshingModels(false);
                }
              }}><RefreshCw size={14} />{refreshingModels ? '正在刷新…' : '刷新模型'}</button>
              <button type="button" className="prism-btn" onClick={() => setModelSheetOpen(false)}>完成</button>
            </div>
            {availableProviders.map((prov) => (
              <div key={prov.id} className="cm-prov-group">
                <div className="cm-prov-head">
                  <strong>{prov.name}</strong>
                  <span>{prov.catalog_source === 'cache' ? '上次目录' : prov.catalog_source === 'builtin'
                    ? '内置目录' : prov.authenticated ? '已就绪' : '演示'}</span>
                </div>
                {selectedProvider === prov.id && (
                  <ModelEffort provider={prov} model={selectedModel} mode={themeMode} onChange={setSelectedModel}
                    title="主对话推理强度" />
                )}
                <div className="cm-model-list">
                  {modelChoices(prov.models.length ? prov : { ...prov, models: [prov.default_model] },
                    selectedProvider === prov.id ? selectedModel : '').map(({ model: m, label, count }) => {
                    const active = selectedProvider === prov.id && selectedModel === m;
                    return (
                      <button
                        key={`${prov.id}:${m}`}
                        type="button"
                        className={`cm-model-opt ${active ? 'is-active' : ''}`}
                        onClick={() => {
                          setSelectedProvider(prov.id);
                          setSelectedModel(m);
                          if (count === 1) setModelSheetOpen(false);
                        }}
                      >
                        <span>{label}</span>
                        {active && <Check size={15} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </dialog>
    </div>
  );
};
