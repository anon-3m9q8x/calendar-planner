# 機能モジュールの作り方（Phase 2〜4 共通）

## サーバー: server/mods/<name>.js
`export async function register(ctx)` を書く。server/index.js が起動時に server/mods/*.js をすべて読み込んで呼ぶ。
- `ctx.priv` … Express Router。/api/v1 配下・ログイン必須・CSRF 検査済み。`req.user.id`（＝ownerId）。他人のデータは必ず ownerId で絞る。
- `ctx.auth` … /api/v1/auth 配下に足すルーター（セッション読込済み、未ログイン可、CSRF 検査済み）。
- `ctx.pub` … /api/v1/pub 配下。セッション・CSRF なし。`req.rawBody`（Buffer）あり。外部アプリ・Webhook・OAuth コールバック用。
- `ctx.app` … Express 本体（OAuth のリダイレクト先など GET の画面遷移が要るとき）。
- `ctx.start(fn)` … listen 後に一度呼ばれる（定期処理の開始に使う。`setInterval(...).unref()`）。
- `ctx.prisma`, `ctx.HttpError(status, code, message, fieldErrors?)`, `ctx.APP_ORIGIN`, `ctx.isProd`。
- 共通処理は server/util.js（読むだけ。編集しない）。日時変換などはそこを参照。
- テーブルは prisma/schema.prisma に定義済み（PushSubscription, Notification, Connection, WebhookDelivery, ExternalMapping, Proposal, Actual, UsageCounter, GoogleIdentity）。スキーマは変更しない。足りなければ JSON 列（config, payload, User.settings）を使う。
- 書込のあとは `await prisma.user.update({where:{id:ownerId},data:{changeSeq:{increment:1}}})` で他端末に変更を知らせる（予定・実績など画面に出るデータを変えた時）。
- ログに予定本文・場所・トークン・秘密を出さない。外部APIキーなどはすべて環境変数。未設定なら機能を「未設定」として 503 `{code:"not_configured"}` を返し、画面側はその旨を表示する（落とさない）。

## 画面: public/<name>.js
index.html の本体の後に読み込まれる。`window.App` を使う（定義は index.html 末尾）。
- `App.ext.connect = () => html` / `App.ext.stats = () => html` … その画面の中身を返す。
- `App.ext.prefs.push(() => html)` … 設定画面にセクションを足す。
- `App.ext.travel = (r, d, toId) => html` … 予定詳細の「ここまでの移動」欄の末尾に足す。
- `App.render()` で再描画。`App.toast(text)`, `App.sheet(html)`, `App.closeAll()`, `App.reload()`（bootstrap 取り直し）。
- データ: `App.evOn(d)`, `App.find(d,id)`, `App.STORE`, `App.SERIES`, `App.PLC`, `App.RLIST`, `App.S`（設定）, `App.TODAY`, `App.NOW`（分）, `App.calc(d,toId)`, `App.blocks(d)`, `App.warnings(d)`, `App.util{m,f,esc,jd,addD}`, `App.head(title, sub)`（セクション見出しHTML）。
- 通信: `window.Api.get/post/patch/put/del(path, body, {headers})`（/api/v1 を前に付ける。CSRF ヘッダ自動。エラーは {status, code, message, fieldErrors}）。
- クリックは `document.addEventListener('click', ...)` の委譲で、自前の属性 `data-<name>="..."` を使う（data-act / data-ch は本体用なので使わない）。
- 見た目: 既存クラス（.row .rows .pill .pill.sm .pill.fill .btns .kv .sub .lbl .em .acc .bad .warn .ok .note .stmt .sec-h section）と CSS 変数（--bg --surface --fg --sub --line --mute --accent --accent-soft --warn --bad --ok）だけを使う。色の直書き禁止。文字は 14px（ラベル 12px）。状態は色だけでなく記号と文言でも示す。375px 幅で横にはみ出さない。タップ領域 44px 目安。
- CSP: script/style は 'self' と inline のみ、connect-src 'self'、img-src 'self' data:。外部の地図スクリプトや画像は直接読めないので、必要ならサーバー経由で取る。
