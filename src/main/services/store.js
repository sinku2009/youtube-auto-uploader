const Store = require('electron-store').default;
const { safeStorage } = require('electron');
const { v4: uuidv4 } = require('uuid');

// 設定スキーマ定義
const schema = {
  watchFolder: { type: 'string', default: '' },
  defaultPrivacy: { type: 'string', default: 'private', enum: ['private', 'unlisted', 'public'] },
  defaultDescription: { type: 'string', default: '' },
  defaultTags: { type: 'string', default: '' },
  afterUpload: { type: 'string', default: 'keep', enum: ['keep', 'move', 'delete'] },
  moveFolder: { type: 'string', default: '' },
  autoStart: { type: 'boolean', default: false },
  uploadHistory: {
    type: 'array',
    default: [],
    items: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        filePath: { type: 'string' },
        uploadedAt: { type: 'string' },
        status: { type: 'string' },       // 'success', 'failed', 'uploading'
        youtubeUrl: { type: 'string' },
        videoId: { type: 'string' },
        errorMessage: { type: 'string' }
      }
    }
  },
  // OAuth トークン情報（暗号化して保存）
  encryptedTokens: { type: 'string', default: '' },
  // APIクレデンシャル
  clientId: { type: 'string', default: '' },
  clientSecret: { type: 'string', default: '' }
};

// ストアのシングルトンインスタンス
const store = new Store({ schema });

/**
 * 全設定を返す
 * @returns {object} 現在の設定オブジェクト
 */
function getSettings() {
  return {
    watchFolder: store.get('watchFolder'),
    defaultPrivacy: store.get('defaultPrivacy'),
    defaultDescription: store.get('defaultDescription'),
    defaultTags: store.get('defaultTags'),
    afterUpload: store.get('afterUpload'),
    moveFolder: store.get('moveFolder'),
    autoStart: store.get('autoStart'),
    clientId: store.get('clientId'),
    clientSecret: store.get('clientSecret')
  };
}

/**
 * 指定キーの設定を更新する
 * @param {string} key - 設定キー
 * @param {*} value - 設定値
 */
function setSetting(key, value) {
  // uploadHistoryとencryptedTokensは専用メソッドで操作するため直接変更を防ぐ
  const protectedKeys = ['uploadHistory', 'encryptedTokens'];
  if (protectedKeys.includes(key)) {
    throw new Error(`'${key}' は専用メソッドで操作してください`);
  }
  store.set(key, value);
}

/**
 * アップロード履歴を取得する
 * @returns {Array} 履歴エントリの配列
 */
function getUploadHistory() {
  return store.get('uploadHistory', []);
}

/**
 * 履歴エントリを追加する
 * @param {object} entry - 追加する履歴エントリ
 * @returns {object} IDが付与された履歴エントリ
 */
function addHistoryEntry(entry) {
  const history = getUploadHistory();
  const newEntry = {
    id: uuidv4(),
    uploadedAt: new Date().toISOString(),
    status: 'uploading',
    youtubeUrl: '',
    videoId: '',
    errorMessage: '',
    ...entry
  };
  history.unshift(newEntry); // 最新を先頭に追加
  store.set('uploadHistory', history);
  return newEntry;
}

/**
 * 既存の履歴エントリを更新する
 * @param {string} id - 更新対象の履歴エントリID
 * @param {object} updates - 更新するフィールドのオブジェクト
 * @returns {object|null} 更新後のエントリ、見つからない場合はnull
 */
function updateHistoryEntry(id, updates) {
  const history = getUploadHistory();
  const index = history.findIndex((entry) => entry.id === id);
  if (index === -1) {
    return null;
  }
  history[index] = { ...history[index], ...updates };
  store.set('uploadHistory', history);
  return history[index];
}

/**
 * 指定ファイルパスが既にアップロード済みかを確認する
 * @param {string} filePath - チェックするファイルパス
 * @returns {boolean} アップロード済みならtrue
 */
function isFileUploaded(filePath) {
  const history = getUploadHistory();
  return history.some(
    (entry) => entry.filePath === filePath && entry.status === 'success'
  );
}

/**
 * safeStorageでトークンを暗号化して保存する
 * @param {object} tokens - 保存するトークンオブジェクト
 */
function saveEncryptedTokens(tokens) {
  if (!safeStorage.isEncryptionAvailable()) {
    // safeStorageが利用不可の場合はBase64エンコードで保存（フォールバック）
    console.warn('safeStorageが利用できません。Base64で保存します（安全性が低下します）');
    const encoded = Buffer.from(JSON.stringify(tokens)).toString('base64');
    store.set('encryptedTokens', encoded);
    return;
  }
  const jsonStr = JSON.stringify(tokens);
  const encrypted = safeStorage.encryptString(jsonStr);
  // Buffer を Base64 文字列として保存
  store.set('encryptedTokens', encrypted.toString('base64'));
}

/**
 * 暗号化されたトークンを復号して取得する
 * @returns {object|null} 復号されたトークンオブジェクト、存在しない場合はnull
 */
function getEncryptedTokens() {
  const encryptedBase64 = store.get('encryptedTokens', '');
  if (!encryptedBase64) {
    return null;
  }

  try {
    if (!safeStorage.isEncryptionAvailable()) {
      // フォールバック: Base64デコード
      const decoded = Buffer.from(encryptedBase64, 'base64').toString('utf-8');
      return JSON.parse(decoded);
    }
    const encryptedBuffer = Buffer.from(encryptedBase64, 'base64');
    const decrypted = safeStorage.decryptString(encryptedBuffer);
    return JSON.parse(decrypted);
  } catch (err) {
    console.error('トークンの復号に失敗しました:', err.message);
    return null;
  }
}

/**
 * 保存されたトークンをクリアする
 */
function clearTokens() {
  store.set('encryptedTokens', '');
}

module.exports = {
  getSettings,
  setSetting,
  getUploadHistory,
  addHistoryEntry,
  updateHistoryEntry,
  isFileUploaded,
  saveEncryptedTokens,
  getEncryptedTokens,
  clearTokens,
  // テスト・デバッグ用にストアインスタンスもエクスポート
  _store: store
};
