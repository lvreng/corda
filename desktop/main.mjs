/**
 * Corda (铭弦) Mature Frameless Electron Desktop Shell.
 * - Zero OS top black titlebar strip (frame: false + custom integrated glass window chrome)
 * - Embedded Corda Node/SQLite/SSE backend lifecycle (auto-starts or attaches cleanly)
 * - Persistent System Tray background daemon (minimize-to-tray preserves active sub-threads!)
 * - Native OS Completion Notifications (clicking focuses window & jumps straight to deliverable)
 * - Window bounds & maximize persistence, single-instance lock, safe context menu & external links
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, nativeImage, nativeTheme, Notification, shell, Tray } from 'electron';
import { startServer } from '../server/index.mjs';
import { closeDb, DATA_DIR, getSettings, updateSettingSection } from '../server/db.mjs';
import { ensureDaemonStarted, getDaemonStatus, stopDaemon } from '../server/daemon.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PRISMCLAW_PORT || 4319);
const HOST = process.env.PRISMCLAW_HOST || '127.0.0.1';
const APP_URL = `http://${HOST}:${PORT}`;
const WINDOW_STATE_FILE = path.join(DATA_DIR, 'window-state.json');

const THEME_BG = {
  'obsidian:dark': '#0B0B0E',
  'obsidian:light': '#F4F7FB',
  'warm:dark': '#141413',
  'warm:light': '#F6F4EE',
};

let mainWindow = null;
let embeddedServer = null;
let tray = null;
let isQuitting = false;
let trayTipShown = false;
let activeTaskCount = 0;

function resolveAppIconPath() {
  const iconPng = path.join(ROOT_DIR, 'assets', 'corda.png');
  const iconSvg = path.join(ROOT_DIR, 'assets', 'corda.svg');
  return fs.existsSync(iconPng) ? iconPng : fs.existsSync(iconSvg) ? iconSvg : undefined;
}

// Single-instance lock so launching from desktop menu focuses existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showAndFocusMain();
  });
}

function showAndFocusMain() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (!mainWindow.isVisible()) mainWindow.show();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function loadWindowState() {
  try {
    if (fs.existsSync(WINDOW_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(WINDOW_STATE_FILE, 'utf8'));
      if (parsed && typeof parsed.width === 'number' && typeof parsed.height === 'number') {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return { width: 1460, height: 920, maximized: false };
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const maximized = win.isMaximized();
    const bounds = maximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      WINDOW_STATE_FILE,
      JSON.stringify({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, maximized }, null, 2)
    );
  } catch {
    // ignore
  }
}

function resolveInitialBackground() {
  try {
    const settings = getSettings();
    const t = settings.theme || {};
    const palette = t.palette === 'warm' ? 'warm' : 'obsidian';
    const mode =
      t.mode === 'light'
        ? 'light'
        : t.mode === 'dark'
          ? 'dark'
          : nativeTheme.shouldUseDarkColors
            ? 'dark'
            : 'light';
    return THEME_BG[`${palette}:${mode}`] || '#F4F7FB';
  } catch {
    return '#F4F7FB';
  }
}

function isMinimizeToTrayEnabled() {
  try {
    const settings = getSettings();
    return settings.desktop?.minimizeToTray === true;
  } catch {
    return false;
  }
}

function isDecoupledDaemonEnabled() {
  try {
    const settings = getSettings();
    return settings.desktop?.decoupledDaemon !== false;
  } catch {
    return true;
  }
}

function isKeepDaemonOnCloseEnabled() {
  try {
    const settings = getSettings();
    return settings.desktop?.keepDaemonOnClose !== false;
  } catch {
    return true;
  }
}

async function forceQuitApp({ stopDaemonToo = false } = {}) {
  if (isQuitting) return;
  isQuitting = true;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      saveWindowState(mainWindow);
    }
  } catch {
    // ignore
  }
  try {
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
    }
    tray = null;
  } catch {
    // ignore
  }
  if (embeddedServer) {
    try {
      embeddedServer.closeAllConnections?.();
      embeddedServer.close();
    } catch {
      // ignore
    }
    embeddedServer = null;
  } else if (stopDaemonToo || !isKeepDaemonOnCloseEnabled()) {
    try {
      await stopDaemon({ host: HOST, port: PORT });
    } catch {
      // ignore
    }
  }
  try {
    closeDb();
  } catch {
    // ignore
  }
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.removeAllListeners('close');
      mainWindow.destroy();
    }
  } catch {
    // ignore
  }
  app.quit();
  // Guaranteed exit failsafe in case a background timer or keep-alive handle lingers
  const timer = setTimeout(() => app.exit(0), 600);
  timer.unref?.();
}

process.on('SIGTERM', () => {
  void forceQuitApp({ stopDaemonToo: false });
});
process.on('SIGINT', () => {
  void forceQuitApp({ stopDaemonToo: false });
});

function isNotifyEnabled() {
  try {
    const settings = getSettings();
    return settings.desktop?.notifyOnDeliverable !== false;
  } catch {
    return true;
  }
}

async function isServerHealthy() {
  try {
    const res = await fetch(`${APP_URL}/api/health`, { signal: AbortSignal.timeout(900) });
    if (!res.ok) return false;
    const json = await res.json();
    return json?.app === 'corda' || json?.app === 'prismclaw';
  } catch {
    return false;
  }
}

async function fetchActiveRunCount() {
  try {
    const res = await fetch(`${APP_URL}/api/health`, { signal: AbortSignal.timeout(600) });
    if (!res.ok) return activeTaskCount;
    const json = await res.json();
    return Array.isArray(json?.active_runs) ? json.active_runs.length : activeTaskCount;
  } catch {
    return activeTaskCount;
  }
}

async function ensureBackendRunning() {
  if (await isServerHealthy()) return;
  if (isDecoupledDaemonEnabled()) {
    const started = await ensureDaemonStarted({ host: HOST, port: PORT, waitMs: 6500 });
    if (started.ok) {
      return;
    }
  }
  embeddedServer = await startServer(PORT, HOST);
}

function showOsNotification({ title, body, threadId = null, force = false } = {}) {
  if (!Notification.isSupported()) return false;
  if (!force && !isNotifyEnabled()) return false;
  if (!force && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()) {
    return false;
  }
  const iconPath = resolveAppIconPath();
  const n = new Notification({
    title: String(title || 'Corda 最终产出已送达'),
    body: String(body || ''),
    icon: iconPath,
    silent: false,
  });
  n.on('click', () => {
    showAndFocusMain();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('desktop:notification-click', { threadId });
    }
  });
  n.show();
  return true;
}

function rebuildTrayMenu() {
  if (!tray) return;
  const minToTray = isMinimizeToTrayEnabled();
  const statusLabel = activeTaskCount > 0 ? `后台运行中：${activeTaskCount} 个任务` : 'Corda 待命中 · Ready';
  tray.setToolTip(`Corda（铭弦） · ${statusLabel}`);
  const menu = Menu.buildFromTemplate([
    { label: statusLabel, enabled: false },
    { type: 'separator' },
    {
      label: '打开 Corda 主控窗口',
      click: () => showAndFocusMain(),
    },
    {
      label: '关闭窗口时最小化到托盘（保持后台任务运行）',
      type: 'checkbox',
      checked: minToTray,
      click: (item) => {
        try {
          updateSettingSection('desktop', { minimizeToTray: Boolean(item.checked) });
        } catch {
          // ignore
        }
        rebuildTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: '仅关闭界面壳（保留轻量后台引擎 cordad）',
      click: () => void forceQuitApp({ stopDaemonToo: false }),
    },
    {
      label: '完全停止 Corda（含后台引擎与手机远控）',
      click: () => void forceQuitApp({ stopDaemonToo: true }),
    },
  ]);
  tray.setContextMenu(menu);
}

function ensureSystemTray() {
  if (tray) return;
  try {
    const iconPath = resolveAppIconPath();
    if (!iconPath) return;
    let img = nativeImage.createFromPath(iconPath);
    if (img.isEmpty()) return;
    img = img.resize({ width: 22, height: 22 });
    tray = new Tray(img);
    tray.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()) {
        mainWindow.hide();
      } else {
        showAndFocusMain();
      }
    });
    tray.on('double-click', () => showAndFocusMain());
    rebuildTrayMenu();
  } catch {
    // Graceful fallback on headless/minimal DE without StatusNotifierWatcher
    tray = null;
  }
}

function createMainWindow() {
  const state = loadWindowState();
  const iconPath = resolveAppIconPath();

  mainWindow = new BrowserWindow({
    title: 'Corda',
    x: state.x,
    y: state.y,
    width: Math.max(960, state.width || 1460),
    height: Math.max(640, state.height || 920),
    minWidth: 760,
    minHeight: 540,
    frame: false,
    autoHideMenuBar: true,
    transparent: false,
    backgroundColor: resolveInitialBackground(),
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: true,
    },
  });

  if (state.maximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Support Ctrl+Q / Cmd+Q (close shell) and Ctrl+Shift+Q (stop shell + cordad daemon)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.alt && input.key.toLowerCase() === 'q') {
      event.preventDefault();
      void forceQuitApp({ stopDaemonToo: Boolean(input.shift) });
    }
  });

  // Pause heavy WebGL/Canvas animations automatically when hidden or minimized (drops idle CPU to ~0%)
  mainWindow.on('hide', () => mainWindow?.webContents.send('window:hidden-changed', true));
  mainWindow.on('minimize', () => mainWindow?.webContents.send('window:hidden-changed', true));
  mainWindow.on('show', () => mainWindow?.webContents.send('window:hidden-changed', false));
  mainWindow.on('restore', () => mainWindow?.webContents.send('window:hidden-changed', false));

  // Notify renderer of maximize / unmaximize state changes
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', true);
    saveWindowState(mainWindow);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', false);
    saveWindowState(mainWindow);
  });
  mainWindow.on('resize', () => saveWindowState(mainWindow));
  mainWindow.on('move', () => saveWindowState(mainWindow));

  // Minimize to System Tray on close when enabled (keeps long-running sub-threads alive!)
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    if (tray && isMinimizeToTrayEnabled()) {
      event.preventDefault();
      saveWindowState(mainWindow);
      mainWindow.hide();
      if (!trayTipShown) {
        trayTipShown = true;
        fetchActiveRunCount().then((cnt) => {
          showOsNotification({
            title: 'Corda 已转入系统托盘常驻',
            body: cnt > 0 ? `仍有 ${cnt} 个子对话任务在后台持续执行，完成后会自动弹窗通知你。` : '点击托盘图标可随时唤回主控窗口，右键可完全退出。',
            force: true,
          });
        });
      }
    }
  });

  // Open external links in default OS browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Crisp native edit/copy context menu
  mainWindow.webContents.on('context-menu', (_event, params) => {
    const template = [];
    if (params.isEditable) {
      template.push(
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      );
    } else if (params.selectionText) {
      template.push({ role: 'copy', label: '复制选中文本' });
    }
    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window: mainWindow });
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(APP_URL);
}

// IPC Window Controls, Native Notifications & Tray Sync
ipcMain.handle('window:minimize', () => {
  mainWindow?.minimize();
});
ipcMain.handle('window:toggle-maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});
ipcMain.handle('window:close', () => {
  if (!isMinimizeToTrayEnabled() || !tray) {
    void forceQuitApp({ stopDaemonToo: false });
    return;
  }
  mainWindow?.close();
});
ipcMain.handle('app:quit', () => {
  void forceQuitApp({ stopDaemonToo: false });
});
ipcMain.handle('app:quit-all', () => {
  void forceQuitApp({ stopDaemonToo: true });
});
ipcMain.handle('daemon:status', async () => {
  return getDaemonStatus(HOST, PORT);
});
ipcMain.handle('window:is-maximized', () => Boolean(mainWindow?.isMaximized()));
ipcMain.handle('window:set-theme-bg', (_event, { palette, mode }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const bg = THEME_BG[`${palette}:${mode}`] || (mode === 'light' ? '#F4F7FB' : '#0B0B0E');
  mainWindow.setBackgroundColor(bg);
});
ipcMain.handle('window:open-devtools', () => {
  mainWindow?.webContents.toggleDevTools();
});
ipcMain.handle('desktop:notify', (_event, payload) => {
  return showOsNotification(payload || {});
});
ipcMain.handle('desktop:tray-status', (_event, payload) => {
  const nextCount = Number(payload?.activeCount || 0);
  if (nextCount !== activeTaskCount) {
    activeTaskCount = nextCount;
    rebuildTrayMenu();
  }
});

app.setName('Corda');

app.on('before-quit', () => {
  if (!isQuitting) {
    forceQuitApp();
  }
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  await ensureBackendRunning();
  ensureSystemTray();
  createMainWindow();

  app.on('activate', () => {
    showAndFocusMain();
  });
});

app.on('window-all-closed', () => {
  if (isQuitting || !tray || !isMinimizeToTrayEnabled()) {
    forceQuitApp();
  }
});
