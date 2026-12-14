const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('prismDesktop', {
  isDesktop: true,
  platform: process.platform,
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  quitAll: () => ipcRenderer.invoke('app:quit-all'),
  getDaemonStatus: () => ipcRenderer.invoke('daemon:status'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  setThemeBg: (palette, mode) => ipcRenderer.invoke('window:set-theme-bg', { palette, mode }),
  openDevTools: () => ipcRenderer.invoke('window:open-devtools'),
  notify: (payload) => ipcRenderer.invoke('desktop:notify', payload),
  updateTrayStatus: (payload) => ipcRenderer.invoke('desktop:tray-status', payload),
  onMaximizedChange: (cb) => {
    const handler = (_event, val) => cb(Boolean(val));
    ipcRenderer.on('window:maximized-changed', handler);
    return () => ipcRenderer.removeListener('window:maximized-changed', handler);
  },
  onNotificationClick: (cb) => {
    const handler = (_event, payload) => cb(payload || {});
    ipcRenderer.on('desktop:notification-click', handler);
    return () => ipcRenderer.removeListener('desktop:notification-click', handler);
  },
  onHiddenChange: (cb) => {
    const handler = (_event, val) => cb(Boolean(val));
    ipcRenderer.on('window:hidden-changed', handler);
    return () => ipcRenderer.removeListener('window:hidden-changed', handler);
  },
});
