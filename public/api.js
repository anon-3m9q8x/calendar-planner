/* API クライアント（docs/api.md 準拠）。window.Api を公開する。 */
(function () {
  'use strict';
  var BASE = '/api/v1';

  function ApiError(status, body) {
    body = body || {};
    this.status = status;
    this.code = body.code || (status === 0 ? 'network' : 'http_' + status);
    this.message = body.message || (status === 0 ? '通信できませんでした。接続を確認してください。' : 'サーバーでエラーが発生しました（' + status + '）');
    this.fieldErrors = body.fieldErrors || null;
    this.requestId = body.requestId || null;
    this.current = body.current;
  }
  ApiError.prototype = Object.create(Error.prototype);

  var onUnauthorized = null, interceptor = null;
  var uuid = function () {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  };

  function req(method, path, body, opt) {
    opt = opt || {};
    var h = { 'Accept': 'application/json' };
    if (method !== 'GET') h['X-Requested-With'] = 'fetch';
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (opt.version != null) h['If-Match'] = String(opt.version);
    if (opt.idem) h['Idempotency-Key'] = opt.idem === true ? uuid() : opt.idem;
    if (opt.headers) Object.keys(opt.headers).forEach(function (k) { if (opt.headers[k] != null) h[k] = String(opt.headers[k]); });
    // オフライン送信待ち（offline.js）。変更系のみ。認証系と再送（direct）は対象外
    if (interceptor && method !== 'GET' && !opt.direct && path.indexOf('/auth/') !== 0) {
      var q = interceptor(method, path, body, h); if (q) return q;
    }
    return fetch(BASE + path, {
      method: method, credentials: 'same-origin', headers: h, cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 204) return null;
      return r.text().then(function (t) {
        var j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        if (!r.ok) {
          var err = new ApiError(r.status, j);
          if (r.status === 401 && !opt.noAuthRedirect && onUnauthorized) onUnauthorized(err);
          throw err;
        }
        return j;
      });
    }, function () { throw new ApiError(0, null); });
  }

  /* ---- base64url <-> ArrayBuffer ---- */
  function b64uToBuf(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  }
  function bufToB64u(b) {
    if (!b) return undefined;
    var u = new Uint8Array(b), s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function creationOptions(o) {
    var x = Object.assign({}, o);
    x.challenge = b64uToBuf(o.challenge);
    x.user = Object.assign({}, o.user, { id: b64uToBuf(o.user.id) });
    if (o.excludeCredentials) x.excludeCredentials = o.excludeCredentials.map(function (c) { return Object.assign({}, c, { id: b64uToBuf(c.id) }); });
    delete x.extensions; if (o.extensions) x.extensions = o.extensions;
    return x;
  }
  function requestOptions(o) {
    var x = Object.assign({}, o);
    x.challenge = b64uToBuf(o.challenge);
    if (o.allowCredentials) x.allowCredentials = o.allowCredentials.map(function (c) { return Object.assign({}, c, { id: b64uToBuf(c.id) }); });
    return x;
  }
  function credToJSON(c) {
    var r = c.response, out = {
      id: c.id, rawId: bufToB64u(c.rawId), type: c.type,
      clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
      authenticatorAttachment: c.authenticatorAttachment || undefined,
      response: { clientDataJSON: bufToB64u(r.clientDataJSON) }
    };
    if (r.attestationObject) {
      out.response.attestationObject = bufToB64u(r.attestationObject);
      if (r.getTransports) out.response.transports = r.getTransports();
    } else {
      out.response.authenticatorData = bufToB64u(r.authenticatorData);
      out.response.signature = bufToB64u(r.signature);
      if (r.userHandle) out.response.userHandle = bufToB64u(r.userHandle);
    }
    return out;
  }
  function webauthnFail(e) {
    var msg = e && e.name === 'NotAllowedError' ? 'パスキーの操作が取り消されたか、時間切れになりました。'
      : e && e.name === 'InvalidStateError' ? 'このパスキーはすでに登録されています。'
      : 'パスキーを使えませんでした（' + (e && e.name || 'エラー') + '）';
    throw new ApiError(400, { code: 'webauthn', message: msg });
  }

  var Api = {
    Error: ApiError,
    uuid: uuid,
    setUnauthorizedHandler: function (fn) { onUnauthorized = fn; },
    setInterceptor: function (fn) { interceptor = fn; },
    raw: function (method, p, b, headers) { return req(method, p, b, { direct: true, noAuthRedirect: true, headers: headers }); },
    get: function (p, o) { return req('GET', p, undefined, o); },
    post: function (p, b, o) { return req('POST', p, b === undefined ? {} : b, o); },
    patch: function (p, b, o) { return req('PATCH', p, b, o); },
    put: function (p, b, o) { return req('PUT', p, b, o); },
    del: function (p, o) { return req('DELETE', p, undefined, o); },

    authState: function () { return req('GET', '/auth/state', undefined, { noAuthRedirect: true }); },
    register: function (setupToken) {
      if (!window.PublicKeyCredential || !navigator.credentials) return Promise.reject(new ApiError(400, { code: 'webauthn', message: 'このブラウザはパスキーに対応していません。' }));
      return req('POST', '/auth/register/options', setupToken ? { setupToken: setupToken } : {}, { noAuthRedirect: true })
        .then(function (o) { return navigator.credentials.create({ publicKey: creationOptions(o) }).catch(webauthnFail); })
        .then(function (c) { return req('POST', '/auth/register/verify', { response: credToJSON(c) }, { noAuthRedirect: true }); });
    },
    login: function () {
      if (!window.PublicKeyCredential || !navigator.credentials) return Promise.reject(new ApiError(400, { code: 'webauthn', message: 'このブラウザはパスキーに対応していません。' }));
      return req('POST', '/auth/login/options', {}, { noAuthRedirect: true })
        .then(function (o) { return navigator.credentials.get({ publicKey: requestOptions(o) }).catch(webauthnFail); })
        .then(function (c) { return req('POST', '/auth/login/verify', { response: credToJSON(c) }, { noAuthRedirect: true }); });
    },
    logout: function () { return req('POST', '/auth/logout', {}, { noAuthRedirect: true }); },
    _b64: { toBuf: b64uToBuf, fromBuf: bufToB64u }
  };
  window.Api = Api;
})();
