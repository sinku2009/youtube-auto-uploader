// YouTube Auto Uploader - Preloadスクリプト
// contextBridgeを使ったセキュアなIPC通信ブリッジ

const { contextBridge, ipcRenderer } = require('electron');

// レンダラーに公開するAPI
contextBridge.exposeInMainWorld('api', {
  // === 設定 ===
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),

  // === フォルダ選択 ===
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  selectFiles: () => ipcRenderer.invoke('select-files'),

  // === 監視制御 ===
  toggleWatch: (folderPath) => ipcRenderer.invoke('toggle-watch', folderPath),
  getWatchStatus: () => ipcRenderer.invoke('get-watch-status'),

  // === アップロード ===
  manualUpload: (filePaths) => ipcRenderer.invoke('manual-upload', filePaths),
  getQueue: () => ipcRenderer.invoke('get-queue'),

  // === 履歴 ===
  getHistory: () => ipcRenderer.invoke('get-history'),

  // === 認証 ===
  startAuth: (clientId, clientSecret) => ipcRenderer.invoke('start-auth', clientId, clientSecret),
  logout: () => ipcRenderer.invoke('logout'),
  getAuthStatus: () => ipcRenderer.invoke('get-auth-status'),

  // === 外部URL ===
  openExternal: (url) => ipcRenderer.invoke('open-external', url),

  // === イベントリスナー ===
  onUploadStart: (callback) => {
    ipcRenderer.on('upload-start', (event, data) => callback(data));
  },
  onUploadProgress: (callback) => {
    ipcRenderer.on('upload-progress', (event, data) => callback(data));
  },
  onUploadComplete: (callback) => {
    ipcRenderer.on('upload-complete', (event, data) => callback(data));
  },
  onUploadError: (callback) => {
    ipcRenderer.on('upload-error', (event, data) => callback(data));
  },
  onQueueUpdate: (callback) => {
    ipcRenderer.on('queue-update', (event, data) => callback(data));
  },
  onWatchStatusChange: (callback) => {
    ipcRenderer.on('watch-status-change', (event, data) => callback(data));
  },
  onAuthStatusChange: (callback) => {
    ipcRenderer.on('auth-status-change', (event, data) => callback(data));
  },
  onHistoryUpdate: (callback) => {
    ipcRenderer.on('history-update', (event, data) => callback(data));
  },
  onWatchError: (callback) => {
    ipcRenderer.on('watch-error', (event, data) => callback(data));
  },
});
