import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Laptop,
  Link2,
  Lock,
  Power,
  QrCode,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { AppSettings, RemoteAdminStatus } from '../types';

interface RemoteMobileModalProps {
  open: boolean;
  settings: AppSettings;
  refreshSignal: number;
  onClose: () => void;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onNotify: (text: string) => void;
}

function formatCountdown(expiresAt?: string): string {
  if (!expiresAt) return '00:00';
  const sec = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export const RemoteMobileModal: React.FC<RemoteMobileModalProps> = ({
  open,
  settings,
  refreshSignal,
  onClose,
  onSaveSettings,
  onNotify,
}) => {
  const dlgRef = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<RemoteAdminStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [apkQrDataUrl, setApkQrDataUrl] = useState('');
  const [qrMode, setQrMode] = useState<'pair' | 'apk'>('pair');
  const [countdown, setCountdown] = useState('05:00');
  const [tsBusy, setTsBusy] = useState(false);
  const [vpsBusy, setVpsBusy] = useState(false);
  const [tsFeedback, setTsFeedback] = useState<{ ok: boolean; text: string; cmd?: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<'vps' | 'tailscale'>('vps');

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  // Safari fallback for closedby="any"
  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    let downOutside = false;
    const isOut = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      downOutside = isOut(e);
    };
    const onUp = (e: PointerEvent) => {
      if (downOutside && isOut(e)) dlg.close();
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, []);

  const resolveChannelBaseUrl = useCallback(
    (data: RemoteAdminStatus | null, channel: 'vps' | 'tailscale') => {
      if (!data) return undefined;
      if (channel === 'vps' && data.vps?.url) return data.vps.url;
      if (channel === 'tailscale') {
        return data.tailscale.serve_url || data.tailscale.https_url || data.tailscale.recommended_base_url || undefined;
      }
      return data.preferred_base_url || data.tailscale.recommended_base_url || undefined;
    },
    []
  );

  const refreshStatus = useCallback(async (ensureCode = false) => {
    setLoading(true);
    try {
      let data = await api.getRemoteStatus();
      const autoChannel: 'vps' | 'tailscale' = data.vps?.active
        ? 'vps'
        : data.tailscale.funnel_active || data.tailscale.serve_active
          ? 'tailscale'
          : data.vps?.configured
            ? 'vps'
            : 'tailscale';
      setSelectedChannel(autoChannel);
      const preferredUrl = resolveChannelBaseUrl(data, autoChannel) || data.preferred_base_url;
      const baseMismatch =
        Boolean(preferredUrl) &&
        Boolean(data.active_pairing?.base_url) &&
        data.active_pairing?.base_url !== preferredUrl;
      if (ensureCode && (!data.active_pairing || data.active_pairing.remaining_seconds < 45 || baseMismatch)) {
        const res = await api.createRemotePairingCode(preferredUrl || undefined);
        data = { ...data, active_pairing: res.pairing, tailscale: res.tailscale, vps: res.vps ?? data.vps };
      }
      setStatus(data);
    } catch (err) {
      onNotify(`获取远程状态失败：${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, [onNotify, resolveChannelBaseUrl]);

  useEffect(() => {
    if (open) {
      refreshStatus(true);
    }
  }, [open, refreshSignal, refreshStatus]);

  // Render crisp offline QR code whenever active_pairing.pair_url changes
  useEffect(() => {
    const url = status?.active_pairing?.pair_url;
    if (!url) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(url, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B0D14', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [status?.active_pairing?.pair_url]);

  // Render crisp APK download QR code when standalone Android APK is available
  const apkBaseUrl =
    status?.active_pairing?.base_url ||
    status?.preferred_base_url ||
    status?.vps?.url ||
    status?.tailscale?.serve_url ||
    '';
  const apkDownloadUrl =
    status?.apk?.available && apkBaseUrl
      ? `${apkBaseUrl.replace(/\/+$/, '')}${status.apk.download_path}`
      : status?.apk?.available
        ? status.apk.download_path
        : '';

  useEffect(() => {
    if (!apkDownloadUrl) {
      setApkQrDataUrl('');
      return;
    }
    QRCode.toDataURL(apkDownloadUrl, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B0D14', light: '#FFFFFF' },
    })
      .then(setApkQrDataUrl)
      .catch(() => setApkQrDataUrl(''));
  }, [apkDownloadUrl]);

  // Live 1-second countdown for active pairing code
  useEffect(() => {
    const exp = status?.active_pairing?.expires_at;
    if (!open || !exp) return;
    setCountdown(formatCountdown(exp));
    const timer = window.setInterval(() => {
      setCountdown(formatCountdown(exp));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, status?.active_pairing?.expires_at]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      onNotify('复制失败');
    }
  };

  const handleMintNewCode = async (overrideChannel?: 'vps' | 'tailscale', overrideBaseUrl?: string) => {
    try {
      const targetChannel = overrideChannel || selectedChannel;
      const baseUrl = overrideBaseUrl || resolveChannelBaseUrl(status, targetChannel);
      const res = await api.createRemotePairingCode(baseUrl);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              active_pairing: res.pairing,
              tailscale: res.tailscale,
              vps: res.vps ?? prev.vps,
            }
          : prev
      );
      if (overrideChannel) setSelectedChannel(overrideChannel);
      onNotify(`已刷新一次性手机配对二维码（${targetChannel === 'vps' ? '自有 VPS 直连' : 'Tailscale HTTPS'} · 5 分钟有效）`);
    } catch (err) {
      onNotify(`刷新配对码失败：${(err as Error).message}`);
    }
  };

  const handleSetTailscaleMode = async (mode: 'funnel' | 'serve' | 'off') => {
    setTsBusy(true);
    setTsFeedback(null);
    try {
      const res =
        mode === 'funnel'
          ? await api.enableTailscaleFunnel()
          : mode === 'serve'
            ? await api.enableTailscaleServe()
            : await api.disableTailscaleServe();
      setStatus((prev) => (prev ? { ...prev, tailscale: res.status } : prev));
      if (res.ok) {
        setTsFeedback({
          ok: true,
          text:
            res.message ||
            (mode === 'funnel'
              ? '已开启 Tailscale Funnel 免 VPN HTTPS 通道'
              : mode === 'serve'
                ? '已切换为 Tailscale 仅私网 HTTPS 映射'
                : '已关闭 Tailscale HTTPS 映射'),
        });
        if (mode !== 'off' && res.status.serve_url) {
          setSelectedChannel('tailscale');
          const fresh = await api.createRemotePairingCode(res.status.serve_url);
          setStatus((prev) => (prev ? { ...prev, active_pairing: fresh.pairing, tailscale: fresh.tailscale, vps: fresh.vps ?? prev.vps } : prev));
        }
      } else {
        setTsFeedback({
          ok: false,
          text: res.error || '操作未完成',
          cmd: res.needs_operator ? res.operator_cmd : undefined,
        });
      }
    } catch (err) {
      setTsFeedback({
        ok: false,
        text: (err as Error).message,
        cmd: status?.tailscale.operator_cmd,
      });
    } finally {
      setTsBusy(false);
    }
  };

  const handleToggleVpsTunnel = async (enable: boolean) => {
    setVpsBusy(true);
    setTsFeedback(null);
    try {
      const res = enable ? await api.enableVpsTunnel() : await api.disableVpsTunnel();
      setStatus((prev) => (prev ? { ...prev, vps: res.status } : prev));
      if (res.ok) {
        setTsFeedback({
          ok: true,
          text: res.message || (enable ? '已启动自有 VPS 加密直连隧道' : '已停止自有 VPS 加密直连隧道'),
        });
        if (enable && res.status.url) {
          setSelectedChannel('vps');
          const fresh = await api.createRemotePairingCode(res.status.url);
          setStatus((prev) => (prev ? { ...prev, active_pairing: fresh.pairing, tailscale: fresh.tailscale, vps: fresh.vps ?? prev.vps } : prev));
        }
      } else {
        setTsFeedback({
          ok: false,
          text: res.error || 'VPS 隧道操作失败',
        });
      }
    } catch (err) {
      setTsFeedback({
        ok: false,
        text: (err as Error).message,
      });
    } finally {
      setVpsBusy(false);
    }
  };

  const remoteEnabled = settings.remote?.enabled !== false;
  const allowTerminal = Boolean(settings.remote?.allowTerminalExec);
  const ts = status?.tailscale;
  const vps = status?.vps;
  const pairing = status?.active_pairing;
  const devices = status?.devices || [];
  const tsMode = ts?.access_mode || (ts?.funnel_active ? 'funnel' : ts?.serve_active ? 'serve' : 'off');
  const activeChannelIsVps = Boolean(vps?.url && pairing?.base_url === vps.url);

  return (
    <dialog
      ref={dlgRef}
      className="prism-dialog"
      style={{ width: 'min(780px, 94vw)' }}
      aria-labelledby="remote-mobile-title"
      onClose={() => {
        if (dlgRef.current) dlgRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-head">
        <h1 id="remote-mobile-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Smartphone size={16} color="var(--primary)" />
          手机端 PWA 远程控制 · 双通道零信任加密直连
        </h1>
        <button type="button" className="prism-btn is-icon is-ghost" onClick={onClose} aria-label="关闭手机远程面板">
          <X size={16} />
        </button>
      </div>

      <div className="dialog-body prism-scroll" style={{ gap: 12 }}>
        {/* 1A. Own VPS Encrypted Direct HTTPS Tunnel Card */}
        {vps?.configured && (
          <section
            style={{
              padding: '12px 14px',
              borderRadius: 13,
              border: vps.active ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid var(--border-2)',
              background: vps.active ? 'rgba(16, 185, 129, 0.08)' : 'var(--tonal-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <Server size={16} color={vps.active ? '#10b981' : 'var(--primary)'} />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span>通道 1 · 自有 VPS 加密直连 HTTPS</span>
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: vps.active ? 'rgba(16, 185, 129, 0.16)' : 'var(--tonal-2)',
                        color: vps.active ? '#10b981' : 'var(--fg-muted)',
                      }}
                    >
                      {vps.active ? '国内 4G/5G 免梯子可直连' : vps.service_state}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', marginTop: 2 }}>
                    {vps.status_text}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {vps.active && (
                  <button
                    type="button"
                    className={`prism-btn ${activeChannelIsVps ? 'is-primary' : ''}`}
                    style={{ height: 29, fontSize: 11.5 }}
                    onClick={() => handleMintNewCode('vps', vps.url)}
                  >
                    <QrCode size={12} />
                    {activeChannelIsVps ? '当前二维码' : '切换二维码'}
                  </button>
                )}
                <button
                  type="button"
                  className={`prism-btn ${vps.active ? '' : 'is-primary'}`}
                  style={{ height: 29, fontSize: 11.5 }}
                  disabled={vpsBusy}
                  onClick={() => handleToggleVpsTunnel(!vps.active)}
                >
                  <Power size={12} />
                  {vpsBusy ? '处理中…' : vps.active ? '停止隧道' : '启动隧道'}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--fg-muted)' }}>
              <span className="mono">HTTPS: {vps.url}/mobile</span>
              <span className="mono">SSH 反向隧道 → 127.0.0.1:{vps.remote_port}</span>
            </div>
          </section>
        )}

        {/* 1B. Tailscale Funnel / Serve Tunnel Card */}
        <section
          style={{
            padding: '12px 14px',
            borderRadius: 13,
            border: ts?.serve_active ? '1px solid rgba(59, 130, 246, 0.42)' : '1px solid var(--border-2)',
            background: ts?.funnel_active
              ? 'rgba(59, 130, 246, 0.08)'
              : ts?.serve_active
                ? 'rgba(16, 185, 129, 0.06)'
                : 'var(--tonal-1)',
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              {ts?.funnel_active ? <Globe size={16} color="var(--primary)" /> : <Wifi size={16} color={ts?.serve_active ? '#10b981' : 'var(--primary)'} />}
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>{vps?.configured ? '通道 2 · ' : ''}Tailscale HTTPS 通道</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: '1px 7px',
                      borderRadius: 999,
                      background: ts?.funnel_active
                        ? 'rgba(59, 130, 246, 0.16)'
                        : ts?.serve_active
                          ? 'rgba(16, 185, 129, 0.16)'
                          : 'var(--tonal-2)',
                      color: ts?.funnel_active ? 'var(--primary)' : ts?.serve_active ? '#10b981' : 'var(--fg-muted)',
                    }}
                  >
                    {ts?.funnel_active ? 'Funnel 免 VPN 模式' : ts?.serve_active ? '仅私网 Serve 模式' : '已关闭'}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', marginTop: 2 }}>
                  {ts?.status_text || '支持免 VPN Funnel（可与手机梯子共存）与仅私网 Serve 模式一键切换。'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="prism-btn"
                style={{ height: 29, fontSize: 11.5 }}
                onClick={() => refreshStatus(false)}
                disabled={loading}
              >
                <RefreshCw size={12} className={loading ? 'spin' : ''} />
                检测
              </button>
              {ts?.running && (
                <>
                  <button
                    type="button"
                    className={`prism-btn ${tsMode === 'funnel' ? 'is-primary' : ''}`}
                    style={{ height: 29, fontSize: 11.5 }}
                    disabled={tsBusy}
                    onClick={() => handleSetTailscaleMode('funnel')}
                    title="免 VPN 直连：手机无需开启 Tailscale，可与 Clash/梯子共存，仍受 256-bit 零信任令牌保护"
                  >
                    <Globe size={12} />
                    {tsBusy ? '切换中…' : '免 VPN Funnel'}
                  </button>
                  <button
                    type="button"
                    className={`prism-btn ${tsMode === 'serve' ? 'is-primary' : ''}`}
                    style={{ height: 29, fontSize: 11.5 }}
                    disabled={tsBusy}
                    onClick={() => handleSetTailscaleMode('serve')}
                    title="仅私网模式：仅同一 Tailscale 账号且开启 Tailscale VPN 的设备可达"
                  >
                    <Lock size={12} />
                    仅私网 Serve
                  </button>
                  {tsMode !== 'off' && (
                    <button
                      type="button"
                      className="prism-btn"
                      style={{ height: 29, fontSize: 11.5 }}
                      disabled={tsBusy}
                      onClick={() => handleSetTailscaleMode('off')}
                    >
                      <Power size={12} />
                      关闭
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {ts?.dns_name && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--fg-muted)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span className="mono">
                  <Laptop size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                  {ts.host_name}
                </span>
                <span className="mono">HTTPS: https://{ts.dns_name}/mobile</span>
              </div>
              {ts.serve_active && ts.serve_url && (
                <button
                  type="button"
                  className={`prism-btn ${!activeChannelIsVps && pairing?.base_url === ts.serve_url ? 'is-primary' : ''}`}
                  style={{ height: 26, fontSize: 11 }}
                  onClick={() => handleMintNewCode('tailscale', ts.serve_url)}
                >
                  <QrCode size={11.5} />
                  {!activeChannelIsVps && pairing?.base_url === ts.serve_url ? '当前二维码' : '切换二维码'}
                </button>
              )}
            </div>
          )}

          {tsFeedback && (
            <div
              style={{
                padding: '9px 11px',
                borderRadius: 10,
                background: tsFeedback.ok ? 'rgba(16, 185, 129, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                border: tsFeedback.ok ? '1px solid rgba(16, 185, 129, 0.32)' : '1px solid rgba(245, 158, 11, 0.35)',
                fontSize: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
              }}
            >
              <div>{tsFeedback.text}</div>
              {tsFeedback.cmd && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <code
                    className="mono"
                    style={{
                      flex: 1,
                      padding: '6px 9px',
                      borderRadius: 8,
                      background: 'var(--bg)',
                      fontSize: 11.5,
                      overflowX: 'auto',
                    }}
                  >
                    {tsFeedback.cmd}
                  </code>
                  <button
                    type="button"
                    className="prism-btn"
                    style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                    onClick={() => copyText('op-cmd', tsFeedback.cmd || '')}
                  >
                    {copiedKey === 'op-cmd' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === 'op-cmd' ? '已复制' : '复制命令'}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 2. Standalone Android App Install + Scannable Pairing QR Code */}
        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 16,
            padding: 14,
            borderRadius: 14,
            border: '1px solid var(--border-2)',
            background: 'var(--tonal-1)',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            {status?.apk?.available && (
              <div style={{ display: 'inline-flex', gap: 4, padding: 3, borderRadius: 10, background: 'var(--bg)', border: '1px solid var(--border-1)' }}>
                <button
                  type="button"
                  className={`prism-btn ${qrMode === 'pair' ? 'is-primary' : 'is-ghost'}`}
                  style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                  onClick={() => setQrMode('pair')}
                >
                  <QrCode size={11.5} />
                  App 扫码绑定
                </button>
                <button
                  type="button"
                  className={`prism-btn ${qrMode === 'apk' ? 'is-primary' : 'is-ghost'}`}
                  style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                  onClick={() => setQrMode('apk')}
                >
                  <Download size={11.5} />
                  下载 Android APK
                </button>
              </div>
            )}
            <div
              style={{
                width: 212,
                height: 212,
                borderRadius: 16,
                background: '#fff',
                padding: 8,
                display: 'grid',
                placeItems: 'center',
                boxShadow: '0 10px 28px -12px rgba(0,0,0,0.28)',
              }}
            >
              {qrMode === 'apk' && apkQrDataUrl ? (
                <img src={apkQrDataUrl} alt="下载 Corda Android 独立 App 二维码" style={{ width: '100%', height: '100%', display: 'block', borderRadius: 8 }} />
              ) : qrDataUrl ? (
                <img src={qrDataUrl} alt="Corda 手机配对二维码" style={{ width: '100%', height: '100%', display: 'block', borderRadius: 8 }} />
              ) : (
                <QrCode size={48} color="#94a3b8" />
              )}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', textAlign: 'center' }}>
              {qrMode === 'apk' && status?.apk?.available ? (
                <>
                  Corda Android 独立 App · <strong className="mono">{(status.apk.size_bytes / (1024 * 1024)).toFixed(1)} MB</strong>
                </>
              ) : (
                <>
                  {activeChannelIsVps ? '自有 VPS 直连通道' : ts?.funnel_active ? 'Tailscale Funnel 免 VPN' : 'Tailscale 私网通道'} · 剩余{' '}
                  <strong className="mono">{countdown}</strong>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {qrMode === 'apk' ? <Download size={15} color="var(--primary)" /> : <ShieldCheck size={15} color="#10b981" />}
              {qrMode === 'apk' ? '安装 Corda 独立 Android App（免浏览器）' : '独立 App 扫码一键绑定（零信任令牌保护）'}
            </div>
            <p style={{ margin: 0, fontSize: 12.2, lineHeight: 1.6, color: 'var(--fg-muted)' }}>
              {qrMode === 'apk'
                ? '使用手机浏览器扫码下载并安装 Corda-Mobile.apk，内置双通道自动容灾（VPS 加密直连 + Tailscale Funnel）与 App 内置相机扫码器，完全无需通过网页访问。'
                : activeChannelIsVps
                  ? '打开手机上的「Corda 铭弦」独立 App，点击「扫描电脑二维码」对准左侧扫码即可绑定（支持 4G/5G/Wi-Fi 免梯子直连与双通道自动切换）。'
                  : ts?.funnel_active
                    ? '打开「Corda 铭弦」App 扫描左侧二维码绑定（Tailscale Funnel 免 VPN 通道，可与手机梯子共存）。'
                    : '打开「Corda 铭弦」App 扫描左侧二维码绑定（Tailscale 私网通道）。'}
              {qrMode === 'pair' ? ' 配对码 5 分钟有效且输错 5 次自动作废。' : ''}
            </p>

            {qrMode === 'apk' && status?.apk?.available ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--fg-muted)',
                    padding: '6px 9px',
                    borderRadius: 8,
                    background: 'var(--bg)',
                    border: '1px solid var(--border-1)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={apkDownloadUrl}
                >
                  {apkDownloadUrl}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                  <a
                    href={status.apk.download_path}
                    download={status.apk.filename}
                    className="prism-btn is-primary"
                    style={{ height: 32, fontSize: 12, textDecoration: 'none' }}
                  >
                    <Download size={12.5} />
                    本机下载 APK 文件
                  </a>
                  <button
                    type="button"
                    className="prism-btn"
                    style={{ height: 32, fontSize: 12 }}
                    onClick={() => copyText('apk-url', apkDownloadUrl)}
                  >
                    {copiedKey === 'apk-url' ? <Check size={12.5} /> : <Link2 size={12.5} />}
                    {copiedKey === 'apk-url' ? '已复制下载链接' : '复制 APK 链接'}
                  </button>
                  <button
                    type="button"
                    className="prism-btn"
                    style={{ height: 32, fontSize: 12 }}
                    onClick={() => setQrMode('pair')}
                  >
                    <QrCode size={12.5} />
                    装好后切回绑定码
                  </button>
                </div>
              </div>
            ) : (
              <>
                {pairing?.mobile_url && (
                  <div
                    className="mono"
                    style={{
                      fontSize: 11,
                      color: 'var(--fg-muted)',
                      padding: '5px 9px',
                      borderRadius: 8,
                      background: 'var(--bg)',
                      border: '1px solid var(--border-1)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={pairing.mobile_url}
                  >
                    {pairing.mobile_url}
                  </div>
                )}

                {pairing && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '9px 12px',
                      borderRadius: 11,
                      background: 'var(--bg)',
                      border: '1px solid var(--border-2)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 10.5, color: 'var(--fg-muted)' }}>手动 8 位一次性配对码</div>
                      <div className="mono" style={{ fontSize: 18, fontWeight: 800, letterSpacing: '0.1em', whiteSpace: 'nowrap' }}>
                        {pairing.code}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="prism-btn"
                      style={{ height: 30, fontSize: 12 }}
                      onClick={() => copyText('code', pairing.code)}
                    >
                      {copiedKey === 'code' ? <Check size={12.5} /> : <Copy size={12.5} />}
                      {copiedKey === 'code' ? '已复制' : '复制'}
                    </button>
                  </div>
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                  <button
                    type="button"
                    className="prism-btn is-primary"
                    style={{ height: 32, fontSize: 12 }}
                    onClick={() => handleMintNewCode()}
                  >
                    <RefreshCw size={12.5} />
                    刷新二维码
                  </button>
                  {status?.apk?.available && (
                    <button
                      type="button"
                      className="prism-btn"
                      style={{ height: 32, fontSize: 12 }}
                      onClick={() => setQrMode('apk')}
                    >
                      <Download size={12.5} />
                      获取 Android APK
                    </button>
                  )}
                  {pairing?.mobile_url && (
                    <button
                      type="button"
                      className="prism-btn"
                      style={{ height: 32, fontSize: 12 }}
                      onClick={() => copyText('url', pairing.mobile_url)}
                    >
                      {copiedKey === 'url' ? <Check size={12.5} /> : <Link2 size={12.5} />}
                      {copiedKey === 'url' ? '已复制地址' : '复制手机网址'}
                    </button>
                  )}
                  <a
                    href="/mobile"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="prism-btn"
                    style={{ height: 32, fontSize: 12, textDecoration: 'none' }}
                  >
                    <ExternalLink size={12.5} />
                    本机预览手机端
                  </a>
                </div>
              </>
            )}
          </div>
        </section>

        {/* 3. Security Guardrails */}
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 10,
              padding: '11px 13px',
              borderRadius: 12,
              border: '1px solid var(--border-2)',
              background: 'var(--tonal-1)',
              cursor: 'pointer',
            }}
          >
            <div>
              <div style={{ fontWeight: 650, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={13.5} color="var(--primary)" />
                启用手机远程控制总开关
              </div>
              <div style={{ fontSize: 11, color: 'var(--fg-muted)', marginTop: 3 }}>
                关闭后立即拦截全部远程设备访问，本机桌面端不受影响。
              </div>
            </div>
            <input
              type="checkbox"
              checked={remoteEnabled}
              onChange={(e) =>
                onSaveSettings({
                  remote: {
                    ...(settings.remote || { enabled: true }),
                    enabled: e.target.checked,
                  },
                })
              }
            />
          </label>

          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 10,
              padding: '11px 13px',
              borderRadius: 12,
              border: '1px solid var(--border-2)',
              background: 'var(--tonal-1)',
              cursor: 'pointer',
            }}
          >
            <div>
              <div style={{ fontWeight: 650, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Terminal size={13.5} color="var(--prism-amber)" />
                允许手机直接执行终端命令
              </div>
              <div style={{ fontSize: 11, color: 'var(--fg-muted)', marginTop: 3 }}>
                默认关闭更安全（手机仍可通过主控 Agent 安全协作完成任务）。
              </div>
            </div>
            <input
              type="checkbox"
              checked={allowTerminal}
              onChange={(e) =>
                onSaveSettings({
                  remote: {
                    ...(settings.remote || { enabled: true }),
                    allowTerminalExec: e.target.checked,
                  },
                })
              }
            />
          </label>
        </section>

        {/* 4. Paired Mobile Devices Management */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>
              已授权手机设备（{devices.length} 台）
            </div>
            {devices.length > 0 && (
              <button
                type="button"
                className="prism-btn"
                style={{ height: 28, fontSize: 11.5, color: '#ef4444' }}
                onClick={async () => {
                  await api.revokeAllRemoteDevices();
                  onNotify('已吊销全部已配对手机设备');
                  refreshStatus(false);
                }}
              >
                <ShieldAlert size={12} />
                全部吊销
              </button>
            )}
          </div>

          {devices.length === 0 ? (
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 12,
                border: '1px dashed var(--border-2)',
                fontSize: 12,
                color: 'var(--fg-muted)',
                textAlign: 'center',
              }}
            >
              暂无已绑定手机设备，使用手机扫描上方二维码后将实时显示在这里。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 12,
                    border: '1px solid var(--border-2)',
                    background: 'var(--tonal-1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                    <Smartphone size={16} color="var(--primary)" />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 650, fontSize: 12.5 }}>{dev.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--fg-muted)' }} className="mono">
                        {dev.token_prefix}… · {dev.tailscale_user || dev.last_ip || 'Remote'} · 最近活跃{' '}
                        {new Date(dev.last_seen_at).toLocaleString('zh-CN', { hour12: false })}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="prism-btn"
                    style={{ height: 28, fontSize: 11.5, color: '#ef4444', flexShrink: 0 }}
                    onClick={async () => {
                      await api.revokeRemoteDevice(dev.id);
                      onNotify(`已吊销设备授权：${dev.name}`);
                      refreshStatus(false);
                    }}
                  >
                    <Trash2 size={12} />
                    吊销
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="dialog-foot">
        <button type="button" className="prism-btn is-primary" onClick={onClose}>
          完成
        </button>
      </div>
    </dialog>
  );
};
