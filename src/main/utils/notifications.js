const { Notification, shell } = require('electron');
const path = require('path');

// アプリアイコンのパス（ビルド後に利用可能）
const APP_ICON = path.join(__dirname, '..', '..', 'renderer', 'assets', 'icon.png');

/**
 * アップロード開始通知を表示する
 * @param {string} title - アップロードする動画のタイトル
 */
function notifyUploadStart(title) {
  // Notification APIが利用可能か確認
  if (!Notification.isSupported()) {
    console.warn('通知がサポートされていません');
    return;
  }

  const notification = new Notification({
    title: 'アップロード開始',
    body: `「${title}」のアップロードを開始しました`,
    icon: APP_ICON,
    silent: false
  });

  notification.show();
}

/**
 * アップロード完了通知を表示する（クリックでブラウザを開く）
 * @param {string} title - アップロードした動画のタイトル
 * @param {string} youtubeUrl - YouTubeの動画URL
 */
function notifyUploadComplete(title, youtubeUrl) {
  if (!Notification.isSupported()) {
    console.warn('通知がサポートされていません');
    return;
  }

  const notification = new Notification({
    title: 'アップロード完了 ✅',
    body: `「${title}」のアップロードが完了しました\nクリックしてYouTubeで確認`,
    icon: APP_ICON,
    silent: false
  });

  // 通知をクリックしたらブラウザでYouTube動画を開く
  notification.on('click', () => {
    if (youtubeUrl) {
      shell.openExternal(youtubeUrl);
    }
  });

  notification.show();
}

/**
 * エラー通知を表示する
 * @param {string} title - 動画のタイトルまたはエラーの対象
 * @param {string} errorMessage - エラーメッセージ
 */
function notifyError(title, errorMessage) {
  if (!Notification.isSupported()) {
    console.warn('通知がサポートされていません');
    return;
  }

  const notification = new Notification({
    title: 'アップロードエラー ❌',
    body: `「${title}」: ${errorMessage}`,
    icon: APP_ICON,
    urgency: 'critical',
    silent: false
  });

  notification.show();
}

module.exports = { notifyUploadStart, notifyUploadComplete, notifyError };
