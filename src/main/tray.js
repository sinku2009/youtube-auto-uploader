// YouTube Auto Uploader - システムトレイ管理
// トレイアイコンとコンテキストメニューを管理

const { Tray, Menu, nativeImage, app } = require('electron');
const path = require('path');

let trayInstance = null;

/**
 * システムトレイアイコンを作成
 * @param {BrowserWindow} mainWindow - メインウィンドウ参照
 * @returns {Tray} トレイインスタンス
 */
function createTray(mainWindow) {
  // トレイアイコンを作成（16x16のシンプルなアイコン）
  const iconPath = path.join(__dirname, '..', 'assets', 'tray-icon.png');
  let trayIcon;
  try {
    trayIcon = nativeImage.createFromPath(iconPath);
    // Windowsではトレイアイコンを16x16にリサイズ
    trayIcon = trayIcon.resize({ width: 16, height: 16 });
  } catch (e) {
    // アイコンファイルがない場合は空のアイコンを使用
    trayIcon = nativeImage.createEmpty();
  }

  trayInstance = new Tray(trayIcon);
  trayInstance.setToolTip('YouTube Auto Uploader');

  // コンテキストメニュー設定
  updateTrayMenu(trayInstance, false, mainWindow);

  // トレイアイコンダブルクリックでウィンドウ表示
  trayInstance.on('double-click', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
      mainWindow.focus();
    }
  });

  return trayInstance;
}

/**
 * トレイメニューを更新
 * @param {Tray} tray - トレイインスタンス
 * @param {boolean} isWatching - 監視中かどうか
 * @param {BrowserWindow} mainWindow - メインウィンドウ参照
 */
function updateTrayMenu(tray, isWatching, mainWindow) {
  if (!tray) return;

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'ウィンドウを表示',
      click: () => {
        if (mainWindow) {
          if (!mainWindow.isVisible()) {
            mainWindow.show();
          }
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: isWatching ? '● 監視中' : '○ 監視停止中',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: '終了',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);

  // ツールチップも更新
  const status = isWatching ? '監視中' : '停止中';
  tray.setToolTip(`YouTube Auto Uploader - ${status}`);
}

module.exports = { createTray, updateTrayMenu };
