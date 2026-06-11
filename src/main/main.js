// YouTube Auto Uploader - Electron メインプロセス
// アプリケーションのエントリーポイント

const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, shell } = require('electron');
const path = require('path');
const authService = require('./services/auth');
const uploaderService = require('./services/uploader');
const watcherService = require('./services/watcher');
const store = require('./services/store');
const { notifyUploadStart, notifyUploadComplete, notifyError } = require('./utils/notifications');
const { createTray, updateTrayMenu } = require('./tray');

let mainWindow = null;
let tray = null;

// 二重起動防止
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

app.on('second-instance', () => {
  // 既存ウィンドウをフォーカス
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
});

// メインウィンドウ作成
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 700,
    minWidth: 900,
    minHeight: 600,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    frame: true,
    show: false,
    backgroundColor: '#0f0f0f',
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // 準備完了後に表示（フリッカー防止）
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // ×ボタンでトレイに最小化
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  // 開発時のみDevToolsを開く
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }
}

// アップローダーイベントをレンダラーに転送
function setupUploaderEvents() {
  uploaderService.on('upload-start', (filePath, title) => {
    notifyUploadStart(title);
    sendToRenderer('upload-start', { filePath, title });
  });

  uploaderService.on('upload-progress', (filePath, percent) => {
    sendToRenderer('upload-progress', { filePath, percent });
  });

  uploaderService.on('upload-complete', (filePath, videoId, youtubeUrl) => {
    const title = path.basename(filePath, path.extname(filePath));
    notifyUploadComplete(title, youtubeUrl);
    sendToRenderer('upload-complete', { filePath, videoId, youtubeUrl });
    sendToRenderer('history-update', store.getUploadHistory());
  });

  uploaderService.on('upload-error', (filePath, error) => {
    const title = path.basename(filePath, path.extname(filePath));
    notifyError(title, error.message || String(error));
    sendToRenderer('upload-error', { filePath, error: error.message || String(error) });
    sendToRenderer('history-update', store.getUploadHistory());
  });

  uploaderService.on('queue-update', (queue) => {
    sendToRenderer('queue-update', queue);
  });
}

// ウォッチャーイベント
function setupWatcherEvents() {
  watcherService.on('file-detected', (filePath) => {
    // 未アップロードのファイルのみキューに追加
    if (!store.isFileUploaded(filePath)) {
      uploaderService.addToQueue(filePath);
    }
  });

  watcherService.on('watch-started', (folderPath) => {
    sendToRenderer('watch-status-change', { watching: true, folder: folderPath });
    updateTrayMenu(tray, true, mainWindow);
  });

  watcherService.on('watch-stopped', () => {
    sendToRenderer('watch-status-change', { watching: false, folder: '' });
    updateTrayMenu(tray, false, mainWindow);
  });

  watcherService.on('watch-error', (error) => {
    notifyError('フォルダ監視エラー', error.message || String(error));
    sendToRenderer('watch-error', { error: error.message || String(error) });
  });
}

// レンダラーへのメッセージ送信ヘルパー
function sendToRenderer(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

// IPC ハンドラー登録
function setupIpcHandlers() {
  // 設定関連
  ipcMain.handle('get-settings', () => {
    return store.getSettings();
  });

  ipcMain.handle('save-settings', (event, settings) => {
    // 各設定を保存
    if (settings.defaultPrivacy !== undefined) store.setSetting('defaultPrivacy', settings.defaultPrivacy);
    if (settings.defaultDescription !== undefined) store.setSetting('defaultDescription', settings.defaultDescription);
    if (settings.defaultTags !== undefined) store.setSetting('defaultTags', settings.defaultTags);
    if (settings.afterUpload !== undefined) store.setSetting('afterUpload', settings.afterUpload);
    if (settings.moveFolder !== undefined) store.setSetting('moveFolder', settings.moveFolder);
    if (settings.clientId !== undefined) store.setSetting('clientId', settings.clientId);
    if (settings.clientSecret !== undefined) store.setSetting('clientSecret', settings.clientSecret);

    // 自動起動設定
    if (settings.autoStart !== undefined) {
      store.setSetting('autoStart', settings.autoStart);
      app.setLoginItemSettings({
        openAtLogin: settings.autoStart,
        path: app.getPath('exe'),
      });
    }

    return { success: true };
  });

  // フォルダ選択ダイアログ
  ipcMain.handle('select-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
    });
    if (!result.canceled && result.filePaths.length > 0) {
      return result.filePaths[0];
    }
    return null;
  });

  // ファイル選択ダイアログ（手動アップロード用）
  ipcMain.handle('select-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '動画ファイル', extensions: ['mp4', 'mkv', 'webm'] },
      ],
    });
    if (!result.canceled && result.filePaths.length > 0) {
      return result.filePaths;
    }
    return null;
  });

  // 監視制御
  ipcMain.handle('toggle-watch', async (event, folderPath) => {
    if (watcherService.isWatching()) {
      watcherService.stopWatching();
      return { watching: false };
    } else {
      if (!folderPath) {
        const settings = store.getSettings();
        folderPath = settings.watchFolder;
      }
      if (!folderPath) return { watching: false, error: '監視フォルダが設定されていません' };
      store.setSetting('watchFolder', folderPath);
      watcherService.startWatching(folderPath);
      return { watching: true, folder: folderPath };
    }
  });

  ipcMain.handle('get-watch-status', () => {
    return {
      watching: watcherService.isWatching(),
      folder: watcherService.getWatchFolder(),
    };
  });

  // 手動アップロード
  ipcMain.handle('manual-upload', async (event, filePaths) => {
    if (!filePaths || filePaths.length === 0) return { success: false };
    for (const fp of filePaths) {
      uploaderService.addToQueue(fp);
    }
    return { success: true };
  });

  // アップロードキュー
  ipcMain.handle('get-queue', () => {
    return uploaderService.getQueue();
  });

  // 履歴
  ipcMain.handle('get-history', () => {
    return store.getUploadHistory();
  });

  // 認証
  ipcMain.handle('start-auth', async (event, clientId, clientSecret) => {
    try {
      store.setSetting('clientId', clientId);
      store.setSetting('clientSecret', clientSecret);
      await authService.startAuth(clientId, clientSecret);
      const userInfo = await authService.getUserInfo();
      sendToRenderer('auth-status-change', { authenticated: true, user: userInfo });
      return { success: true, user: userInfo };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('logout', async () => {
    authService.logout();
    sendToRenderer('auth-status-change', { authenticated: false, user: null });
    return { success: true };
  });

  ipcMain.handle('get-auth-status', async () => {
    const authenticated = authService.isAuthenticated();
    let user = null;
    if (authenticated) {
      try {
        user = await authService.getUserInfo();
      } catch (e) {
        // トークン無効の場合
      }
    }
    return { authenticated, user };
  });

  // 外部URL
  ipcMain.handle('open-external', (event, url) => {
    shell.openExternal(url);
  });
}

// アプリ初期化
app.whenReady().then(async () => {
  createWindow();
  tray = createTray(mainWindow);
  setupIpcHandlers();
  setupUploaderEvents();
  setupWatcherEvents();

  // 保存済みの認証トークンを復元
  try {
    await authService.restoreTokens();
  } catch (e) {
    console.log('トークン復元スキップ:', e.message);
  }

  // 保存済みの監視フォルダで自動開始
  const settings = store.getSettings();
  if (settings.watchFolder && authService.isAuthenticated()) {
    watcherService.startWatching(settings.watchFolder);
  }
});

// すべてのウィンドウが閉じても終了しない（トレイ常駐）
app.on('window-all-closed', (e) => {
  // macOS以外でもアプリを終了しない
});

// 完全終了時のクリーンアップ
app.on('before-quit', () => {
  app.isQuitting = true;
  watcherService.stopWatching();
});
