const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const store = require('./store');
const auth = require('./auth');

// 対応する動画ファイル拡張子
const SUPPORTED_EXTENSIONS = ['.mp4', '.mkv', '.webm'];

// リトライ設定
const MAX_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 1000; // 初回リトライの待ち時間（指数バックオフの基数）

/**
 * YouTube動画アップロードサービス
 * EventEmitterを継承し、アップロード進捗・完了・エラーをイベントとして発行する
 */
class UploaderService extends EventEmitter {
  constructor() {
    super();
    // アップロードキュー
    this.queue = [];
    // 処理中フラグ
    this.isProcessing = false;
    // 現在のアップロード進捗（0〜100）
    this.currentProgress = 0;
    // 現在アップロード中のファイルパス
    this.currentFilePath = null;
    // アップロードキャンセル用のAbortController
    this.abortController = null;
  }

  /**
   * ファイルをアップロードキューに追加する
   * @param {string} filePath - アップロードするファイルのパス
   */
  addToQueue(filePath) {
    // 対応拡張子のチェック
    const ext = path.extname(filePath).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.includes(ext)) {
      console.warn(`非対応のファイル形式です: ${ext}`);
      return;
    }

    // 重複チェック（キュー内に同じファイルがないか）
    if (this.queue.some((item) => item.filePath === filePath)) {
      console.warn(`既にキューに追加済みです: ${filePath}`);
      return;
    }

    this.queue.push({ filePath, retryCount: 0 });
    this.emit('queue-update', this.getQueue());

    // キュー処理が動いていなければ開始
    if (!this.isProcessing) {
      this.processQueue();
    }
  }

  /**
   * キューを順次処理する
   */
  async processQueue() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    while (this.queue.length > 0) {
      const item = this.queue[0];
      try {
        await this.uploadVideo(item.filePath);
        // アップロード成功: キューから削除
        this.queue.shift();
      } catch (err) {
        // キャンセルされた場合はキューから削除して次へ
        if (err.name === 'AbortError' || err.message === 'アップロードがキャンセルされました') {
          this.queue.shift();
          this.emit('queue-update', this.getQueue());
          continue;
        }

        // リトライ可能なエラーか判定
        if (isRetryableError(err) && item.retryCount < MAX_RETRIES) {
          item.retryCount++;
          const delay = BASE_RETRY_DELAY_MS * Math.pow(2, item.retryCount - 1);
          console.log(
            `リトライ ${item.retryCount}/${MAX_RETRIES} (${delay}ms後): ${item.filePath}`
          );
          await sleep(delay);
          // リトライ: キューの先頭に残してループ継続
          continue;
        }

        // リトライ上限超過またはリトライ不可能なエラー: キューから削除
        this.queue.shift();
      }

      this.emit('queue-update', this.getQueue());
    }

    this.isProcessing = false;
    this.currentFilePath = null;
    this.currentProgress = 0;
  }

  /**
   * 1本の動画をYouTubeにアップロードする
   * @param {string} filePath - アップロードするファイルのパス
   * @returns {Promise<void>}
   */
  async uploadVideo(filePath) {
    // ファイルの存在確認
    if (!fs.existsSync(filePath)) {
      const error = new Error(`ファイルが見つかりません: ${filePath}`);
      this.emit('upload-error', filePath, error);
      throw error;
    }

    // 認証クライアントを取得
    const authClient = await auth.getAuthClient();
    if (!authClient) {
      const error = new Error('認証されていません。先にログインしてください。');
      this.emit('upload-error', filePath, error);
      throw error;
    }

    // デフォルト設定を取得
    const settings = store.getSettings();
    const title = path.basename(filePath, path.extname(filePath));
    const description = settings.defaultDescription || '';
    const tags = settings.defaultTags
      ? settings.defaultTags.split(',').map((t) => t.trim()).filter(Boolean)
      : [];
    const privacyStatus = settings.defaultPrivacy || 'private';

    // ファイルサイズを取得（進捗計算用）
    const fileStats = fs.statSync(filePath);
    const fileSize = fileStats.size;

    // 進捗を初期化
    this.currentFilePath = filePath;
    this.currentProgress = 0;

    // 履歴エントリを作成
    const historyEntry = store.addHistoryEntry({
      title,
      filePath,
      status: 'uploading'
    });

    this.emit('upload-start', filePath, title);

    // AbortControllerを設定
    this.abortController = new AbortController();

    try {
      const youtube = google.youtube({ version: 'v3', auth: authClient });

      // ファイルの読み取りストリームを作成
      const fileStream = fs.createReadStream(filePath);

      // キャンセルされた場合にストリームを破棄
      this.abortController.signal.addEventListener('abort', () => {
        fileStream.destroy();
      });

      // 読み取りバイト数を追跡して進捗を計算
      let bytesRead = 0;
      fileStream.on('data', (chunk) => {
        bytesRead += chunk.length;
        const percent = Math.round((bytesRead / fileSize) * 100);
        this.currentProgress = percent;
        this.emit('upload-progress', filePath, percent);
      });

      // resumable upload を使用してアップロード
      const response = await youtube.videos.insert(
        {
          part: 'snippet,status',
          requestBody: {
            snippet: {
              title,
              description,
              tags,
              categoryId: '22' // People & Blogs（デフォルト）
            },
            status: {
              privacyStatus,
              selfDeclaredMadeForKids: false
            }
          },
          media: {
            body: fileStream
          }
        },
        {
          // resumable upload を有効化
          onUploadProgress: (evt) => {
            // Google APIのonUploadProgressイベントも補助的に使用
            if (evt.bytesRead) {
              const percent = Math.round((evt.bytesRead / fileSize) * 100);
              this.currentProgress = percent;
              this.emit('upload-progress', filePath, percent);
            }
          },
          signal: this.abortController.signal
        }
      );

      // アップロード成功
      const videoId = response.data.id;
      const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;

      // 履歴を更新
      store.updateHistoryEntry(historyEntry.id, {
        status: 'success',
        videoId,
        youtubeUrl,
        uploadedAt: new Date().toISOString()
      });

      this.currentProgress = 100;
      this.emit('upload-complete', filePath, videoId, youtubeUrl);

      // アップロード後のファイル処理
      await this.handlePostUpload(filePath, settings);

    } catch (err) {
      // キャンセルチェック
      if (this.abortController && this.abortController.signal.aborted) {
        store.updateHistoryEntry(historyEntry.id, {
          status: 'failed',
          errorMessage: 'アップロードがキャンセルされました'
        });
        const cancelError = new Error('アップロードがキャンセルされました');
        this.emit('upload-error', filePath, cancelError);
        throw cancelError;
      }

      // エラー時の履歴更新
      store.updateHistoryEntry(historyEntry.id, {
        status: 'failed',
        errorMessage: err.message || 'アップロードに失敗しました'
      });

      this.emit('upload-error', filePath, err);
      throw err;
    } finally {
      this.abortController = null;
    }
  }

  /**
   * アップロード後のファイル処理を行う
   * @param {string} filePath - アップロード済みファイルのパス
   * @param {object} settings - 現在の設定
   */
  async handlePostUpload(filePath, settings) {
    try {
      switch (settings.afterUpload) {
        case 'move': {
          // 移動先フォルダが設定されているか確認
          if (!settings.moveFolder) {
            console.warn('移動先フォルダが設定されていません');
            return;
          }
          // 移動先ディレクトリが存在しなければ作成
          if (!fs.existsSync(settings.moveFolder)) {
            fs.mkdirSync(settings.moveFolder, { recursive: true });
          }
          const destPath = path.join(settings.moveFolder, path.basename(filePath));
          // 同名ファイルが存在する場合はタイムスタンプを付与
          const finalDest = getUniqueFilePath(destPath);
          fs.renameSync(filePath, finalDest);
          console.log(`ファイルを移動しました: ${filePath} → ${finalDest}`);
          break;
        }
        case 'delete': {
          fs.unlinkSync(filePath);
          console.log(`ファイルを削除しました: ${filePath}`);
          break;
        }
        case 'keep':
        default:
          // 何もしない
          break;
      }
    } catch (err) {
      console.error(`アップロード後のファイル処理に失敗しました: ${err.message}`);
    }
  }

  /**
   * 現在のアップロードをキャンセルする
   */
  cancelUpload() {
    if (this.abortController) {
      this.abortController.abort();
      console.log('アップロードをキャンセルしました');
    }
  }

  /**
   * 現在のキュー内容を取得する
   * @returns {Array<{filePath: string, retryCount: number}>} キュー配列
   */
  getQueue() {
    return this.queue.map((item) => ({
      filePath: item.filePath,
      retryCount: item.retryCount
    }));
  }

  /**
   * 現在のアップロード進捗を取得する
   * @returns {{ filePath: string|null, percent: number }} 進捗情報
   */
  getProgress() {
    return {
      filePath: this.currentFilePath,
      percent: this.currentProgress
    };
  }
}

/**
 * リトライ可能なエラーかどうかを判定する
 * @param {Error} err - エラーオブジェクト
 * @returns {boolean} リトライ可能ならtrue
 */
function isRetryableError(err) {
  // ネットワーク系エラー
  if (err.code === 'ECONNRESET' || err.code === 'ECONNREFUSED' ||
      err.code === 'ETIMEDOUT' || err.code === 'ENOTFOUND' ||
      err.code === 'EAI_AGAIN') {
    return true;
  }

  // HTTP 5xx サーバーエラー
  if (err.response && err.response.status >= 500) {
    return true;
  }

  // HTTP 429 Too Many Requests（レートリミット）
  if (err.response && err.response.status === 429) {
    return true;
  }

  // Google API の一時的なエラー
  if (err.errors && Array.isArray(err.errors)) {
    return err.errors.some(
      (e) => e.reason === 'rateLimitExceeded' ||
             e.reason === 'userRateLimitExceeded' ||
             e.reason === 'backendError'
    );
  }

  return false;
}

/**
 * 同名ファイルが存在する場合にユニークなファイルパスを生成する
 * @param {string} filePath - 元のファイルパス
 * @returns {string} ユニークなファイルパス
 */
function getUniqueFilePath(filePath) {
  if (!fs.existsSync(filePath)) {
    return filePath;
  }
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const baseName = path.basename(filePath, ext);
  const timestamp = Date.now();
  return path.join(dir, `${baseName}_${timestamp}${ext}`);
}

/**
 * 指定ミリ秒だけ待機するユーティリティ
 * @param {number} ms - 待機時間（ミリ秒）
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// シングルトンインスタンスとしてエクスポート
module.exports = new UploaderService();
