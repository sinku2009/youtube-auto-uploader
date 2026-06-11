const http = require('http');
const crypto = require('crypto');
const { URL, URLSearchParams } = require('url');
const { shell, safeStorage } = require('electron');
const { google } = require('googleapis');
const store = require('./store');

// Google OAuth 2.0 の設定
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly'
];
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

// コールバック受信用のサーバーインスタンス
let callbackServer = null;

/**
 * PKCE用の code_verifier と code_challenge を生成する
 * @returns {{ verifier: string, challenge: string }} PKCEパラメータ
 */
function generatePKCE() {
  // 43〜128文字のランダムな文字列を生成
  const verifier = crypto.randomBytes(64).toString('base64url');

  // SHA-256 ハッシュを計算してBase64URLエンコード
  const challenge = crypto
    .createHash('sha256')
    .update(verifier)
    .digest('base64url');

  return { verifier, challenge };
}

/**
 * 利用可能なポートを見つけてHTTPサーバーを起動する
 * @returns {Promise<{ server: http.Server, port: number }>}
 */
function createCallbackServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    // ポート0を指定してOSに空きポートを割り当てさせる
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, port });
    });
    server.on('error', (err) => {
      reject(new Error(`コールバックサーバーの起動に失敗しました: ${err.message}`));
    });
  });
}

/**
 * OAuth 2.0 認証フローを開始する
 * @param {string} clientId - Google API クライアントID
 * @param {string} clientSecret - Google API クライアントシークレット
 * @returns {Promise<object>} 取得したトークンオブジェクト
 */
async function startAuth(clientId, clientSecret) {
  // 既存のサーバーがあれば停止
  if (callbackServer) {
    callbackServer.close();
    callbackServer = null;
  }

  // PKCEパラメータを生成
  const pkce = generatePKCE();

  // コールバック受信用のローカルHTTPサーバーを起動
  const { server, port } = await createCallbackServer();
  callbackServer = server;
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  // CSRF対策用のstateパラメータを生成
  const state = crypto.randomBytes(16).toString('hex');

  // 認証URLを構築
  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state: state,
    code_challenge: pkce.challenge,
    code_challenge_method: 'S256'
  });
  const authUrl = `${GOOGLE_AUTH_URL}?${authParams.toString()}`;

  // 認証コードの受信をPromiseでラップ
  const tokenPromise = new Promise((resolve, reject) => {
    // タイムアウトを設定（5分）
    const timeout = setTimeout(() => {
      server.close();
      callbackServer = null;
      reject(new Error('認証がタイムアウトしました（5分）'));
    }, 5 * 60 * 1000);

    server.on('request', async (req, res) => {
      try {
        const reqUrl = new URL(req.url, `http://127.0.0.1:${port}`);

        // コールバックパス以外は無視
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }

        // stateパラメータを検証（CSRF対策）
        const receivedState = reqUrl.searchParams.get('state');
        if (receivedState !== state) {
          res.writeHead(400);
          res.end('無効なstateパラメータです');
          reject(new Error('stateパラメータが一致しません（CSRF攻撃の可能性）'));
          return;
        }

        // エラーチェック
        const error = reqUrl.searchParams.get('error');
        if (error) {
          res.writeHead(400);
          res.end(`認証エラー: ${error}`);
          reject(new Error(`Google認証エラー: ${error}`));
          return;
        }

        // 認証コードを取得
        const code = reqUrl.searchParams.get('code');
        if (!code) {
          res.writeHead(400);
          res.end('認証コードが見つかりません');
          reject(new Error('認証コードが返されませんでした'));
          return;
        }

        // 成功レスポンスをブラウザに返す
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <html>
            <body style="font-family: sans-serif; text-align: center; padding-top: 50px;">
              <h1>✅ 認証が完了しました</h1>
              <p>このウィンドウを閉じてアプリに戻ってください。</p>
              <script>setTimeout(() => window.close(), 3000);</script>
            </body>
          </html>
        `);

        // 認証コードをトークンと交換
        const tokens = await exchangeCodeForTokens(
          code,
          clientId,
          clientSecret,
          redirectUri,
          pkce.verifier
        );

        clearTimeout(timeout);
        server.close();
        callbackServer = null;

        // トークンを暗号化して保存
        store.saveEncryptedTokens(tokens);
        // クレデンシャルも保存
        store.setSetting('clientId', clientId);
        store.setSetting('clientSecret', clientSecret);

        resolve(tokens);
      } catch (err) {
        clearTimeout(timeout);
        server.close();
        callbackServer = null;
        reject(err);
      }
    });
  });

  // システムブラウザで認証ページを開く
  await shell.openExternal(authUrl);

  return tokenPromise;
}

/**
 * 認証コードをアクセストークンと交換する
 * @param {string} code - 認証コード
 * @param {string} clientId - クライアントID
 * @param {string} clientSecret - クライアントシークレット
 * @param {string} redirectUri - リダイレクトURI
 * @param {string} codeVerifier - PKCEのcode_verifier
 * @returns {Promise<object>} トークンオブジェクト
 */
function exchangeCodeForTokens(code, clientId, clientSecret, redirectUri, codeVerifier) {
  return new Promise((resolve, reject) => {
    const postData = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier
    }).toString();

    const tokenUrl = new URL(GOOGLE_TOKEN_URL);
    const options = {
      hostname: tokenUrl.hostname,
      path: tokenUrl.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    };

    // https モジュールを動的にロード
    const https = require('https');
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data.error) {
            reject(new Error(`トークン取得エラー: ${data.error} - ${data.error_description || ''}`));
            return;
          }
          resolve({
            access_token: data.access_token,
            refresh_token: data.refresh_token,
            expiry_date: Date.now() + data.expires_in * 1000,
            token_type: data.token_type,
            scope: data.scope
          });
        } catch (err) {
          reject(new Error(`トークンレスポンスの解析に失敗: ${err.message}`));
        }
      });
    });

    req.on('error', (err) => {
      reject(new Error(`トークンリクエストに失敗: ${err.message}`));
    });

    req.write(postData);
    req.end();
  });
}

/**
 * 認証済みの OAuth2 クライアントを取得する（トークン自動リフレッシュ付き）
 * @returns {Promise<object|null>} OAuth2クライアント、未認証の場合はnull
 */
async function getAuthClient() {
  const tokens = store.getEncryptedTokens();
  if (!tokens) {
    return null;
  }

  const settings = store.getSettings();
  const { clientId, clientSecret } = settings;

  if (!clientId || !clientSecret) {
    console.error('APIクレデンシャルが設定されていません');
    return null;
  }

  // OAuth2クライアントを作成
  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);

  // トークンをセット
  oauth2Client.setCredentials({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expiry_date: tokens.expiry_date,
    token_type: tokens.token_type
  });

  // トークンの有効期限を確認し、必要なら自動リフレッシュ
  if (tokens.expiry_date && Date.now() >= tokens.expiry_date - 60000) {
    try {
      const { credentials } = await oauth2Client.refreshAccessToken();
      // リフレッシュ後のトークンを保存
      const updatedTokens = {
        ...tokens,
        access_token: credentials.access_token,
        expiry_date: credentials.expiry_date,
        token_type: credentials.token_type
      };
      // refresh_tokenが返された場合は更新
      if (credentials.refresh_token) {
        updatedTokens.refresh_token = credentials.refresh_token;
      }
      store.saveEncryptedTokens(updatedTokens);
      oauth2Client.setCredentials(updatedTokens);
    } catch (err) {
      console.error('トークンのリフレッシュに失敗しました:', err.message);
      return null;
    }
  }

  // トークンリフレッシュイベントリスナーを登録
  oauth2Client.on('tokens', (newTokens) => {
    const currentTokens = store.getEncryptedTokens() || {};
    const merged = {
      ...currentTokens,
      access_token: newTokens.access_token,
      expiry_date: newTokens.expiry_date
    };
    if (newTokens.refresh_token) {
      merged.refresh_token = newTokens.refresh_token;
    }
    store.saveEncryptedTokens(merged);
  });

  return oauth2Client;
}

/**
 * 認証済みかどうかを確認する
 * @returns {boolean} 認証済みならtrue
 */
function isAuthenticated() {
  const tokens = store.getEncryptedTokens();
  return tokens !== null && !!tokens.access_token && !!tokens.refresh_token;
}

/**
 * ログアウトする（トークンをクリア）
 */
function logout() {
  store.clearTokens();
}

/**
 * 認証ユーザーのYouTubeチャンネル名を取得する
 * @param {object} authClient - OAuth2クライアント
 * @returns {Promise<string|null>} チャンネル名、取得できない場合はnull
 */
async function getUserInfo(authClient) {
  try {
    const client = authClient || await getAuthClient();
    if (!client) {
      return null;
    }
    const youtube = google.youtube({ version: 'v3', auth: client });
    const response = await youtube.channels.list({
      part: 'snippet',
      mine: true
    });

    if (response.data.items && response.data.items.length > 0) {
      return response.data.items[0].snippet.title;
    }
    return null;
  } catch (err) {
    console.error('ユーザー情報の取得に失敗しました:', err.message);
    return null;
  }
}

/**
 * 起動時にトークンを復元し、リフレッシュが必要なら実行する
 */
async function restoreTokens() {
  if (isAuthenticated()) {
    await getAuthClient();
  }
}

module.exports = {
  generatePKCE,
  startAuth,
  getAuthClient,
  isAuthenticated,
  logout,
  getUserInfo,
  restoreTokens
};
