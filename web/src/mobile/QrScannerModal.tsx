import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, RefreshCw, X } from 'lucide-react';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (rawValue: string) => void;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({ open, onClose, onDetected }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const cleanup = () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // ignore
          }
        }
        stream = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };

    const startCamera = async () => {
      setStarting(true);
      setError('');
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('当前环境不支持调用摄像头，请直接输入电脑端 8 位配对码');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (!active) {
          cleanup();
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
        setStarting(false);

        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d', { willReadFrequently: true });
        let lastScanTs = 0;

        const tick = (now: number) => {
          if (!active) return;
          if (now - lastScanTs >= 140 && video.readyState >= 2 && video.videoWidth > 0 && canvas && ctx) {
            lastScanTs = now;
            const targetW = Math.min(640, video.videoWidth);
            const targetH = Math.round((video.videoHeight * targetW) / video.videoWidth);
            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW;
              canvas.height = targetH;
            }
            ctx.drawImage(video, 0, 0, targetW, targetH);
            const imgData = ctx.getImageData(0, 0, targetW, targetH);
            const decoded = jsQR(imgData.data, targetW, targetH, { inversionAttempts: 'dontInvert' });
            if (decoded?.data) {
              cleanup();
              onDetected(decoded.data);
              return;
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (err) {
        if (!active) return;
        setStarting(false);
        const msg = (err as Error)?.message || '';
        if (/Permission|NotAllowed|denied/i.test(msg)) {
          setError('未获得相机权限，请在系统弹窗点击允许，或直接手动输入 8 位配对码。');
        } else {
          setError(msg || '无法打开相机，请直接手动输入 8 位配对码。');
        }
      }
    };

    startCamera();
    return cleanup;
  }, [open, retryKey, onDetected]);

  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: '#05070C',
        color: '#F5F7FA',
        display: 'flex',
        flexDirection: 'column',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="扫描电脑端配对二维码"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: 'calc(env(safe-area-inset-top, 14px) + 12px) 16px 12px',
          background: 'rgba(11, 13, 20, 0.78)',
          backdropFilter: 'blur(16px)',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
          <Camera size={17} color="#669DF6" />
          <span>扫描电脑端 Corda 二维码</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            border: '1px solid rgba(255,255,255,0.16)',
            background: 'rgba(255,255,255,0.08)',
            color: '#fff',
            display: 'grid',
            placeItems: 'center',
          }}
          aria-label="关闭扫码"
        >
          <X size={17} />
        </button>
      </div>

      <div style={{ position: 'relative', flex: 1, overflow: 'hidden', display: 'grid', placeItems: 'center' }}>
        <video
          ref={videoRef}
          muted
          playsInline
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: error ? 'none' : 'block' }}
        />
        <canvas ref={canvasRef} style={{ display: 'none' }} />

        {!error && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              gap: 18,
            }}
          >
            <div
              style={{
                width: 244,
                height: 244,
                borderRadius: 24,
                border: '2px solid rgba(102, 157, 246, 0.92)',
                boxShadow: '0 0 0 9999px rgba(5, 7, 12, 0.56), inset 0 0 28px rgba(102, 157, 246, 0.25)',
              }}
            />
            <div
              style={{
                fontSize: 13,
                padding: '7px 14px',
                borderRadius: 999,
                background: 'rgba(11, 13, 20, 0.72)',
                border: '1px solid rgba(255,255,255,0.14)',
                color: '#E5ECFA',
              }}
            >
              {starting ? '正在启动后置摄像头…' : '对准电脑屏幕上的 Corda 绑定二维码'}
            </div>
          </div>
        )}

        {error && (
          <div
            style={{
              maxWidth: 320,
              padding: 20,
              borderRadius: 18,
              background: 'rgba(20, 24, 34, 0.92)',
              border: '1px solid rgba(255,255,255,0.12)',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ fontSize: 13.5, lineHeight: 1.6, color: '#FCA5A5' }}>{error}</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <button
                type="button"
                className="cm-primary-btn"
                style={{ height: 38, padding: '0 16px', fontSize: 13 }}
                onClick={() => setRetryKey((k) => k + 1)}
              >
                <RefreshCw size={14} />
                <span>重试相机</span>
              </button>
              <button
                type="button"
                className="cm-secondary-btn"
                style={{ height: 38, padding: '0 16px', fontSize: 13 }}
                onClick={onClose}
              >
                <span>返回手动输入</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
