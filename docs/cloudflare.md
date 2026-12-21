# Cloudflare Workers での公開

公開 URL: https://calendar.hibi-koyomi.workers.dev

## 構成
- Worker `calendar`（`wrangler.jsonc`）。入口は `server/worker.js`。Express を Node 互換の HTTP サーバー（`cloudflare:node` の `httpServerHandler`）として動かす
- `/api/*` と `/healthz` は Express、それ以外は静的ファイル。静的ファイル（`public/`）は Workers KV（binding `STATIC`）に置き、`server/static.js` が返す（見つからないパスは `index.html`＝SPA。セキュリティヘッダもここで付ける）
- DB は Cloudflare D1（binding `DB`、名前 `calendar`）。Prisma の D1 アダプタ。マイグレーションは `migrations/`（`wrangler d1 migrations apply calendar --remote`）
  - D1 は対話型トランザクションに対応していないため、`$transaction(async (tx) => ...)` は順に実行する（不可分ではない。競合は各処理の version 確認で検出）
- 通知の定期処理は Cron Trigger（毎分）で `scheduled()` から呼ぶ
- WebAuthn のチャレンジと Google ログインの state は、暗号化した短命 Cookie（`seal`/`unseal`、鍵は `APP_SECRET`）に持たせる

## デプロイ（GitHub 連携）
Cloudflare の Workers Builds で、GitHub の main への push ごとに自動でデプロイする。
- 設定: Workers & Pages → `calendar` → Settings → Builds → Connect（リポジトリ `calendar-planner`、本番ブランチ `main`）
- Deploy command: `npm run deploy`（prisma generate → public/ を KV に上げる → D1 マイグレーション → wrangler deploy）
- ビルドの API トークンは Cloudflare が用意する（Workers・KV・D1 の権限つき）

手元から出すときも `npm run deploy`（Workers・KV・D1 の Edit 権限つきの CLOUDFLARE_API_TOKEN が必要）。

## シークレット
`wrangler secret put <名前>`（またはダッシュボードの Settings → Variables and Secrets）で設定する:
`APP_ORIGIN`, `RP_ID`, `SETUP_TOKEN`, `APP_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_MAPS_API_KEY`
（`NODE_ENV=production` は `wrangler.jsonc` の vars）

## ローカル
`.dev.vars` に環境変数を書き、`npm run dev:worker`（ローカルの D1 は `npx wrangler d1 migrations apply calendar --local` で作る）。

## 注意
- パスキーは URL（RP ID）ごと。URL を変えたら登録し直す
- Google ログインのリダイレクト URI: `https://calendar.hibi-koyomi.workers.dev/api/v1/pub/google/callback`
