// YouTube Auto Uploader - レンダラープロセススクリプト

document.addEventListener('DOMContentLoaded', async () => {
  // === API存在チェック & モック定義 ===
  const hasApi = typeof window.api !== 'undefined';
  const api = hasApi ? window.api : createMockApi();

  if (!hasApi) {
    console.warn('window.api が定義されていません。ブラウザ環境用モックモードで動作します。');
  }

  // === DOM要素の取得 ===
  // タブ切り替え
  const navItems = document.querySelectorAll('.nav-item');
  const tabContents = document.querySelectorAll('.tab-content');

  // ダッシュボード
  const watchFolderPath = document.getElementById('watch-folder-path');
  const btnSelectFolder = document.getElementById('btn-select-folder');
  const watchStatus = document.getElementById('watch-status');
  const btnToggleWatch = document.getElementById('btn-toggle-watch');
  const uploadProgressCard = document.getElementById('upload-progress-card');
  const uploadTitle = document.getElementById('upload-title');
  const progressFill = document.getElementById('progress-fill');
  const uploadPercent = document.getElementById('upload-percent');
  const queueList = document.getElementById('queue-list');
  const btnManualUpload = document.getElementById('btn-manual-upload');

  // 設定
  const clientIdInput = document.getElementById('client-id');
  const clientSecretInput = document.getElementById('client-secret');
  const settingsAuthStatus = document.getElementById('settings-auth-status');
  const btnAuth = document.getElementById('btn-auth');
  const btnLogout = document.getElementById('btn-logout');
  const defaultPrivacy = document.getElementById('default-privacy');
  const defaultDescription = document.getElementById('default-description');
  const defaultTags = document.getElementById('default-tags');
  const afterUpload = document.getElementById('after-upload');
  const moveFolderGroup = document.getElementById('move-folder-group');
  const moveFolderPath = document.getElementById('move-folder-path');
  const btnSelectMoveFolder = document.getElementById('btn-select-move-folder');
  const autoStart = document.getElementById('auto-start');
  const btnSaveSettings = document.getElementById('btn-save-settings');

  // 履歴
  const historyTbody = document.getElementById('history-tbody');
  const historyEmpty = document.getElementById('history-empty');

  // サイドバーフッター
  const sidebarAuthText = document.getElementById('sidebar-auth-text');
  const sidebarAuthDot = document.getElementById('sidebar-auth-dot');

  // 状態管理
  let appSettings = {};
  let isWatching = false;
  let isAuthenticated = false;

  // === 初期データの読み込み ===
  await loadInitData();

  // === タブナビゲーション制御 ===
  navItems.forEach(item => {
    item.addEventListener('click', () => {
      const tabName = item.getAttribute('data-tab');
      
      navItems.forEach(nav => nav.classList.remove('active'));
      tabContents.forEach(content => content.classList.remove('active'));

      item.classList.add('active');
      const targetContent = document.getElementById(tabName);
      if (targetContent) {
        targetContent.classList.add('active');
      }

      // タブごとの更新
      if (tabName === 'history') {
        updateHistory();
      } else if (tabName === 'dashboard') {
        updateQueue();
      }
    });
  });

  // === ダッシュボードイベント ===
  // 監視フォルダ選択
  btnSelectFolder.addEventListener('click', async () => {
    const folder = await api.selectFolder();
    if (folder) {
      watchFolderPath.textContent = folder;
      appSettings.watchFolder = folder;
      // 変更を即時反映（監視トグルが有効化されるかも確認）
      checkControlsEnabled();
    }
  });

  // 監視開始・停止
  btnToggleWatch.addEventListener('click', async () => {
    btnToggleWatch.disabled = true;
    try {
      const result = await api.toggleWatch(appSettings.watchFolder);
      if (result.error) {
        alert('エラー: ' + result.error);
      }
    } catch (e) {
      console.error(e);
    } finally {
      btnToggleWatch.disabled = false;
    }
  });

  // 手動アップロード
  btnManualUpload.addEventListener('click', async () => {
    const files = await api.selectFiles();
    if (files && files.length > 0) {
      await api.manualUpload(files);
      updateQueue();
    }
  });

  // === 設定イベント ===
  // クライアントID/シークレット変更時に接続ボタン制御
  const checkAuthBtnState = () => {
    const hasCredentials = clientIdInput.value.trim() !== '' && clientSecretInput.value.trim() !== '';
    btnAuth.disabled = !hasCredentials || isAuthenticated;
  };
  clientIdInput.addEventListener('input', checkAuthBtnState);
  clientSecretInput.addEventListener('input', checkAuthBtnState);

  // 接続ボタン
  btnAuth.addEventListener('click', async () => {
    btnAuth.disabled = true;
    const cid = clientIdInput.value.trim();
    const sec = clientSecretInput.value.trim();
    
    settingsAuthStatus.textContent = '接続中...';
    settingsAuthStatus.className = 'status-badge warning';
    
    try {
      const result = await api.startAuth(cid, sec);
      if (!result.success) {
        alert('認証エラー: ' + result.error);
        settingsAuthStatus.textContent = '接続失敗';
        settingsAuthStatus.className = 'status-badge error';
      }
    } catch (e) {
      alert('通信エラー: ' + e.message);
      settingsAuthStatus.textContent = '接続失敗';
      settingsAuthStatus.className = 'status-badge error';
    } finally {
      checkAuthBtnState();
    }
  });

  // 接続解除ボタン
  btnLogout.addEventListener('click', async () => {
    if (confirm('Google アカウントの接続を解除しますか？')) {
      await api.logout();
    }
  });

  // アップロード後の処理変更
  afterUpload.addEventListener('change', () => {
    if (afterUpload.value === 'move') {
      moveFolderGroup.style.display = 'block';
    } else {
      moveFolderGroup.style.display = 'none';
    }
  });

  // 移動先フォルダ選択
  btnSelectMoveFolder.addEventListener('click', async () => {
    const folder = await api.selectFolder();
    if (folder) {
      moveFolderPath.textContent = folder;
      appSettings.moveFolder = folder;
    }
  });

  // 設定保存
  btnSaveSettings.addEventListener('click', async () => {
    btnSaveSettings.disabled = true;
    const settings = {
      defaultPrivacy: defaultPrivacy.value,
      defaultDescription: defaultDescription.value,
      defaultTags: defaultTags.value,
      afterUpload: afterUpload.value,
      moveFolder: appSettings.moveFolder || '',
      autoStart: autoStart.checked,
      clientId: clientIdInput.value.trim(),
      clientSecret: clientSecretInput.value.trim()
    };

    try {
      const res = await api.saveSettings(settings);
      if (res.success) {
        alert('設定を保存しました。');
        await loadInitData(); // 再ロード
      } else {
        alert('設定の保存に失敗しました。');
      }
    } catch (e) {
      alert('エラー: ' + e.message);
    } finally {
      btnSaveSettings.disabled = false;
    }
  });

  // === メインプロセスからのイベント監視 ===
  
  // アップロード開始
  api.onUploadStart((data) => {
    uploadProgressCard.style.display = 'block';
    uploadTitle.textContent = getFilename(data.filePath);
    progressFill.style.width = '0%';
    uploadPercent.textContent = '0%';
  });

  // 進捗更新
  api.onUploadProgress((data) => {
    uploadProgressCard.style.display = 'block';
    const percent = Math.round(data.percent);
    progressFill.style.width = `${percent}%`;
    uploadPercent.textContent = `${percent}%`;
  });

  // アップロード完了
  api.onUploadComplete(() => {
    uploadProgressCard.style.display = 'none';
    updateQueue();
    updateHistory();
  });

  // アップロードエラー
  api.onUploadError((data) => {
    uploadProgressCard.style.display = 'none';
    alert(`アップロードエラー (${getFilename(data.filePath)}):\n${data.error}`);
    updateQueue();
    updateHistory();
  });

  // キュー更新
  api.onQueueUpdate((queue) => {
    renderQueue(queue);
  });

  // 監視状態更新
  api.onWatchStatusChange((data) => {
    isWatching = data.watching;
    if (isWatching) {
      watchStatus.textContent = '監視中';
      watchStatus.className = 'watching';
      btnToggleWatch.textContent = '監視停止';
      btnToggleWatch.className = 'btn btn-danger';
    } else {
      watchStatus.textContent = '停止中';
      watchStatus.className = '';
      btnToggleWatch.textContent = '監視開始';
      btnToggleWatch.className = 'btn btn-primary';
    }
    checkControlsEnabled();
  });

  // 認証状態更新
  api.onAuthStatusChange((data) => {
    updateAuthState(data.authenticated, data.user);
  });

  // 履歴更新
  api.onHistoryUpdate((history) => {
    renderHistory(history);
  });

  // 監視エラー
  api.onWatchError((data) => {
    alert('監視エラーが発生しました:\n' + data.error);
  });

  // === ヘルパー関数 ===

  // 初期ロード
  async function loadInitData() {
    try {
      // 設定ロード
      appSettings = await api.getSettings();
      
      clientIdInput.value = appSettings.clientId || '';
      clientSecretInput.value = appSettings.clientSecret || '';
      defaultPrivacy.value = appSettings.defaultPrivacy || 'private';
      defaultDescription.value = appSettings.defaultDescription || '';
      defaultTags.value = appSettings.defaultTags || '';
      afterUpload.value = appSettings.afterUpload || 'keep';
      autoStart.checked = !!appSettings.autoStart;

      if (appSettings.watchFolder) {
        watchFolderPath.textContent = appSettings.watchFolder;
      } else {
        watchFolderPath.textContent = '未設定';
      }

      if (appSettings.moveFolder) {
        moveFolderPath.textContent = appSettings.moveFolder;
      } else {
        moveFolderPath.textContent = '未設定';
      }

      if (appSettings.afterUpload === 'move') {
        moveFolderGroup.style.display = 'block';
      } else {
        moveFolderGroup.style.display = 'none';
      }

      // 認証状態取得
      const auth = await api.getAuthStatus();
      updateAuthState(auth.authenticated, auth.user);

      // 監視状態取得
      const watch = await api.getWatchStatus();
      isWatching = watch.watching;
      if (isWatching) {
        watchStatus.textContent = '監視中';
        watchStatus.className = 'watching';
        btnToggleWatch.textContent = '監視停止';
        btnToggleWatch.className = 'btn btn-danger';
        if (watch.folder) {
          watchFolderPath.textContent = watch.folder;
          appSettings.watchFolder = watch.folder;
        }
      } else {
        watchStatus.textContent = '停止中';
        watchStatus.className = '';
        btnToggleWatch.textContent = '監視開始';
        btnToggleWatch.className = 'btn btn-primary';
      }

      // 履歴とキューのロード
      await updateHistory();
      await updateQueue();

      // ボタン等の制御チェック
      checkControlsEnabled();
      checkAuthBtnState();

    } catch (e) {
      console.error('初期データ読み込みエラー:', e);
    }
  }

  // 認証UI更新
  function updateAuthState(auth, user) {
    isAuthenticated = auth;
    if (auth) {
      const userName = user && user.channelTitle ? user.channelTitle : '接続済みアカウント';
      
      // 設定画面
      settingsAuthStatus.textContent = userName;
      settingsAuthStatus.className = 'status-badge success';
      btnAuth.style.display = 'none';
      btnLogout.style.display = 'inline-flex';

      // サイドバー
      sidebarAuthText.textContent = userName;
      sidebarAuthDot.classList.add('connected');
    } else {
      // 設定画面
      settingsAuthStatus.textContent = '未接続';
      settingsAuthStatus.className = 'status-badge';
      btnAuth.style.display = 'inline-flex';
      btnLogout.style.display = 'none';

      // サイドバー
      sidebarAuthText.textContent = '未接続';
      sidebarAuthDot.classList.remove('connected');
    }
    
    checkControlsEnabled();
    checkAuthBtnState();
  }

  // 操作ボタンの有効・無効制御
  function checkControlsEnabled() {
    const hasFolder = appSettings.watchFolder && appSettings.watchFolder !== '';
    
    // フォルダ監視ボタンは「認証済み」かつ「監視フォルダ設定済み」で有効
    btnToggleWatch.disabled = !isAuthenticated || !hasFolder;
    
    // 手動アップロードボタンは「認証済み」で有効
    btnManualUpload.disabled = !isAuthenticated;
  }

  // キューの更新・取得
  async function updateQueue() {
    try {
      const queue = await api.getQueue();
      renderQueue(queue);
    } catch (e) {
      console.error(e);
    }
  }

  // キューのレンダリング
  function renderQueue(queue) {
    queueList.innerHTML = '';
    if (!queue || queue.length === 0) {
      queueList.innerHTML = '<div class="empty-state">キューは空です</div>';
      return;
    }

    queue.forEach(item => {
      const div = document.createElement('div');
      div.className = 'queue-item';
      
      const name = document.createElement('span');
      name.className = 'queue-item-name';
      name.textContent = getFilename(item.filePath || item);
      name.title = item.filePath || item;

      const badge = document.createElement('span');
      badge.className = 'status-badge warning';
      badge.textContent = '待機中';

      div.appendChild(name);
      div.appendChild(badge);
      queueList.appendChild(div);
    });
  }

  // 履歴の更新・取得
  async function updateHistory() {
    try {
      const history = await api.getHistory();
      renderHistory(history);
    } catch (e) {
      console.error(e);
    }
  }

  // 履歴のレンダリング
  function renderHistory(history) {
    historyTbody.innerHTML = '';
    if (!history || history.length === 0) {
      historyEmpty.style.display = 'block';
      return;
    }
    
    historyEmpty.style.display = 'none';

    // 直近のものから順に表示（逆順）
    const sorted = [...history].reverse();

    sorted.forEach(item => {
      const tr = document.createElement('tr');
      
      // タイトル
      const tdTitle = document.createElement('td');
      tdTitle.textContent = item.title || getFilename(item.filePath);
      tdTitle.title = item.filePath;
      tdTitle.style.overflow = 'hidden';
      tdTitle.style.textOverflow = 'ellipsis';
      tdTitle.style.whiteSpace = 'nowrap';

      // 日時
      const tdDate = document.createElement('td');
      tdDate.textContent = formatDate(item.uploadedAt);

      // ステータス
      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      
      if (item.status === 'success') {
        badge.className = 'status-badge success';
        badge.textContent = '成功';
      } else if (item.status === 'failed') {
        badge.className = 'status-badge error';
        badge.textContent = '失敗';
        badge.title = item.errorMessage || 'エラー詳細なし';
      } else {
        badge.className = 'status-badge uploading';
        badge.textContent = '処理中';
      }
      tdStatus.appendChild(badge);

      // リンク
      const tdLink = document.createElement('td');
      if (item.youtubeUrl && item.status === 'success') {
        const a = document.createElement('a');
        a.href = '#';
        a.textContent = '視聴';
        a.style.color = 'var(--info)';
        a.style.textDecoration = 'none';
        a.addEventListener('click', (e) => {
          e.preventDefault();
          api.openExternal(item.youtubeUrl);
        });
        tdLink.appendChild(a);
      } else {
        tdLink.textContent = '-';
      }

      tr.appendChild(tdTitle);
      tr.appendChild(tdDate);
      tr.appendChild(tdStatus);
      tr.appendChild(tdLink);
      historyTbody.appendChild(tr);
    });
  }

  // フルパスからファイル名取得
  function getFilename(p) {
    if (!p) return '';
    return p.split(/[/\\]/).pop();
  }

  // 日時フォーマット
  function formatDate(isoStr) {
    if (!isoStr) return '-';
    try {
      const date = new Date(isoStr);
      return date.toLocaleString('ja-JP', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch (e) {
      return isoStr;
    }
  }

  // ブラウザ環境テスト用モック API
  function createMockApi() {
    let mockSettings = {
      watchFolder: 'C:\\Users\\Mock\\Videos\\Watch',
      defaultPrivacy: 'private',
      defaultDescription: 'This is a mock description',
      defaultTags: 'mock, test',
      afterUpload: 'keep',
      moveFolder: '',
      autoStart: false,
      clientId: 'mock-client-id.apps.googleusercontent.com',
      clientSecret: 'mock-secret'
    };
    let mockHistory = [
      {
        id: '1',
        title: 'Mock Video 1.mp4',
        filePath: 'C:\\Users\\Mock\\Videos\\Watch\\Mock Video 1.mp4',
        uploadedAt: new Date(Date.now() - 3600000 * 2).toISOString(),
        status: 'success',
        youtubeUrl: 'https://www.youtube.com/watch?v=mock1',
        videoId: 'mock1'
      },
      {
        id: '2',
        title: 'Failed Video.mp4',
        filePath: 'C:\\Users\\Mock\\Videos\\Watch\\Failed Video.mp4',
        uploadedAt: new Date(Date.now() - 3600000).toISOString(),
        status: 'failed',
        errorMessage: 'Quota exceeded'
      }
    ];
    let mockQueue = [];
    let mockWatching = false;
    let mockAuth = false;

    // イベントリスナー保持用
    const listeners = {};

    return {
      getSettings: () => Promise.resolve(mockSettings),
      saveSettings: (settings) => {
        mockSettings = { ...mockSettings, ...settings };
        return Promise.resolve({ success: true });
      },
      selectFolder: () => Promise.resolve('C:\\Users\\Mock\\Videos\\Selected'),
      selectFiles: () => Promise.resolve(['C:\\Users\\Mock\\Videos\\Manual1.mp4']),
      toggleWatch: (folder) => {
        mockWatching = !mockWatching;
        if (listeners['watch-status-change']) {
          listeners['watch-status-change']({ watching: mockWatching, folder: mockWatching ? folder : '' });
        }
        return Promise.resolve({ watching: mockWatching, folder: mockWatching ? folder : '' });
      },
      getWatchStatus: () => Promise.resolve({ watching: mockWatching, folder: mockWatching ? mockSettings.watchFolder : '' }),
      manualUpload: (files) => {
        mockQueue = [...mockQueue, ...files.map(f => ({ filePath: f }))];
        if (listeners['queue-update']) {
          listeners['queue-update'](mockQueue);
        }
        // アップロードシミュレーション
        setTimeout(() => {
          if (mockQueue.length > 0) {
            const current = mockQueue.shift();
            if (listeners['queue-update']) listeners['queue-update'](mockQueue);
            if (listeners['upload-start']) listeners['upload-start']({ filePath: current.filePath });
            
            let progress = 0;
            const interval = setInterval(() => {
              progress += 20;
              if (listeners['upload-progress']) listeners['upload-progress']({ filePath: current.filePath, percent: progress });
              
              if (progress >= 100) {
                clearInterval(interval);
                const newHistory = {
                  id: String(Date.now()),
                  title: current.filePath.split(/[/\\]/).pop(),
                  filePath: current.filePath,
                  uploadedAt: new Date().toISOString(),
                  status: 'success',
                  youtubeUrl: 'https://www.youtube.com/watch?v=newmock'
                };
                mockHistory.push(newHistory);
                if (listeners['upload-complete']) listeners['upload-complete']();
                if (listeners['history-update']) listeners['history-update'](mockHistory);
              }
            }, 500);
          }
        }, 1000);
        return Promise.resolve({ success: true });
      },
      getQueue: () => Promise.resolve(mockQueue),
      getHistory: () => Promise.resolve(mockHistory),
      startAuth: (cid, sec) => {
        mockAuth = true;
        const mockUser = { channelTitle: 'Mock YouTube Channel' };
        if (listeners['auth-status-change']) {
          listeners['auth-status-change']({ authenticated: true, user: mockUser });
        }
        return Promise.resolve({ success: true, user: mockUser });
      },
      logout: () => {
        mockAuth = false;
        if (listeners['auth-status-change']) {
          listeners['auth-status-change']({ authenticated: false, user: null });
        }
        return Promise.resolve({ success: true });
      },
      getAuthStatus: () => Promise.resolve({ authenticated: mockAuth, user: mockAuth ? { channelTitle: 'Mock YouTube Channel' } : null }),
      openExternal: (url) => {
        window.open(url, '_blank');
      },

      // イベントリスナー登録
      onUploadStart: (cb) => { listeners['upload-start'] = cb; },
      onUploadProgress: (cb) => { listeners['upload-progress'] = cb; },
      onUploadComplete: (cb) => { listeners['upload-complete'] = cb; },
      onUploadError: (cb) => { listeners['upload-error'] = cb; },
      onQueueUpdate: (cb) => { listeners['queue-update'] = cb; },
      onWatchStatusChange: (cb) => { listeners['watch-status-change'] = cb; },
      onAuthStatusChange: (cb) => { listeners['auth-status-change'] = cb; },
      onHistoryUpdate: (cb) => { listeners['history-update'] = cb; },
      onWatchError: (cb) => { listeners['watch-error'] = cb; }
    };
  }
});
