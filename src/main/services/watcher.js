const { EventEmitter } = require('events');
const path = require('path');
const chokidar = require('chokidar');
const store = require('./store');

// 監視対象の動画拡張子
const WATCHED_EXTENSIONS = ['.mp4', '.mkv', '.webm'];

/**
 * chokidarによるフォルダ監視サービス
 * EventEmitterを継承し、新規動画ファイル検出をイベントとして発行する
 */
class WatcherService extends EventEmitter {
  constructor() {
    super();
    // chokidar の Watcher インスタンス
    this.watcher = null;
    // 現在監視中のフォルダパス
    this.watchFolder = null;
  }

  /**
   * 指定フォルダの監視を開始する
   * @param {string} folderPath - 監視するフォルダのパス
   */
  async startWatching(folderPath) {
    // 既に監視中なら停止してから再開
    if (this.watcher) {
      await this.stopWatching();
    }

    if (!folderPath) {
      const error = new Error('監視フォルダのパスが指定されていません');
      this.emit('watch-error', error);
      throw error;
    }

    try {
      // フォルダパスを直接指定して監視（chokidarはデフォルトで再帰監視します）
      this.watcher = chokidar.watch(folderPath, {
        // 書き込み完了を確実に待つ設定
        awaitWriteFinish: {
          stabilityThreshold: 3000,  // 3秒間ファイルサイズが変わらなければ完了とみなす
          pollInterval: 200          // 200msごとにサイズをチェック
        },
        // dotfiles（隠しファイル）は無視
        ignored: /(^|[/\\])\../,
        // 初期スキャン時の既存ファイルは無視（新規追加のみ検出）
        ignoreInitial: true,
        // サブディレクトリも監視
        persistent: true,
        // Windowsでのファイルロック問題を回避
        usePolling: false
      });

      // 新規ファイル追加イベント
      this.watcher.on('add', (filePath) => {
        console.log(`[Chokidar] add イベント検出: ${filePath}`);
        this.handleNewFile(filePath);
      });

      // エラーイベント
      this.watcher.on('error', (error) => {
        console.error('ファイル監視エラー:', error.message);
        this.emit('watch-error', error);
      });

      // 監視準備完了イベント
      this.watcher.on('ready', () => {
        console.log(`フォルダ監視を開始しました: ${folderPath}`);
      });

      this.watchFolder = folderPath;
      this.emit('watch-started', folderPath);
    } catch (err) {
      const error = new Error(`フォルダ監視の開始に失敗しました: ${err.message}`);
      this.emit('watch-error', error);
      throw error;
    }
  }

  /**
   * 新しく検出されたファイルを処理する
   * @param {string} filePath - 検出されたファイルのパス
   */
  handleNewFile(filePath) {
    // 拡張子が対応フォーマットかチェック
    const ext = path.extname(filePath).toLowerCase();
    if (!WATCHED_EXTENSIONS.includes(ext)) {
      console.log(`[Chokidar] 非対応の拡張子のため無視: ${filePath} (拡張子: ${ext})`);
      return;
    }

    // 既にアップロード済みのファイルはスキップ
    if (store.isFileUploaded(filePath)) {
      console.log(`既にアップロード済みのファイルをスキップ: ${filePath}`);
      return;
    }

    console.log(`新しい動画ファイルを検出: ${filePath}`);
    this.emit('file-detected', filePath);
  }

  /**
   * フォルダ監視を停止する
   */
  async stopWatching() {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
      const prevFolder = this.watchFolder;
      this.watchFolder = null;
      console.log('フォルダ監視を停止しました');
      this.emit('watch-stopped');
    }
  }

  /**
   * 現在監視中かどうかを確認する
   * @returns {boolean} 監視中ならtrue
   */
  isWatching() {
    return this.watcher !== null;
  }

  /**
   * 現在の監視フォルダパスを取得する
   * @returns {string|null} 監視中のフォルダパス、未監視ならnull
   */
  getWatchFolder() {
    return this.watchFolder;
  }
}

// シングルトンインスタンスとしてエクスポート
module.exports = new WatcherService();
