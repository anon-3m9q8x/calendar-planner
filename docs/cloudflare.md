# Cloudflare Workers での公開

公開 URL: https://calendar-planner.calplanner-0315.workers.dev

## 構成
- Worker `calendar-planner`（`wrangler.jsonc`）。入口は `server/worker.js`。Express を Node 互換の HTTP サーバー（`cloudflare:node` の `httpServerHandler`）として動かす
- `/api/*` と `/healthz` は Express、それ以外は静的ファイル。静的ファイル（`public/`）は Workers KV（binding `STATIC`）に置き、`server/static.js` が返す（見つからないパスは `index.html`＝SPA。セキュリティヘッダもここで付ける）
  - Workers の「静的アセット」機能を使わないのは、この開発環境からはアセットのアップロード（専用の一時トークンを使う）ができないため
- DB は Render の PostgreSQL（`calendar-planner-db`）。Worker からは Hyperdrive（binding `HYPERDRIVE`）経由で、リクエストごとに接続して閉じる（`server/util.js` の `prisma` がリクエストごとのクライアントに振り分ける）。Render 側の DB の接続許可リストは 0.0.0.0/0（Hyperdrive の接続元 IP は固定されないため）
- 通知の定期処理は Cron Trigger（毎分）で `scheduled()` から呼ぶ
- WebAuthn のチャレンジと Google ログインの state は、サーバーのメモリではなく暗号化した短命 Cookie（`seal`/`unseal`、鍵は `APP_SECRET`）に持たせる

## シークレット
`wrangler secret put <名前>` で設定する: `APP_ORIGIN`, `RP_ID`, `SETUP_TOKEN`, `APP_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_MAPS_API_KEY`
（`NODE_ENV=production` は `wrangler.jsonc` の vars）

## デプロイ
```bash
npm ci
DATABASE_URL=<DB の外部接続 URL> npm run migrate   # スキーマ変更があるときだけ
npm run deploy   # prisma generate → public/ を KV に上げる → wrangler deploy
```

## 注意
- URL が変わったため、パスキーは新しい URL（RP ID）で登録し直す。旧 URL のパスキーは使えない
- Google ログインを使う場合は、Google Cloud の OAuth クライアントのリダイレクト URI に `https://calendar-planner.calplanner-0315.workers.dev/api/v1/pub/google/callback` を追加する
- DB を Render 以外（Neon など）に移すときは、`scripts/copy-db.cjs` で全テーブルをコピーできる
