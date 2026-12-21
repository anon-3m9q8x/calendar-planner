# Cloudflare Workers での公開

## 構成
- Worker `calendar-planner`（`wrangler.jsonc`）。入口は `server/worker.js`。Express を Node 互換の HTTP サーバー（`cloudflare:node` の `httpServerHandler`）として動かす
- 静的ファイル（`public/`）は Workers の静的アセットで配信。`/api/*` と `/healthz` だけ Worker が処理し、それ以外で見つからないパスは `index.html`（SPA）。セキュリティヘッダとキャッシュ指定は `public/_headers`
- DB は Neon の PostgreSQL。Worker からは Hyperdrive（バインディング `HYPERDRIVE`）経由で、リクエストごとに接続して閉じる（`server/util.js` の `prisma` がリクエストごとのクライアントに振り分ける）
- 通知の定期処理は Cron Trigger（毎分）で `scheduled()` から呼ぶ
- WebAuthn のチャレンジと Google ログインの state は、サーバーのメモリではなく暗号化した短命 Cookie（`seal`/`unseal`、鍵は `APP_SECRET`）に持たせる

## シークレット
`wrangler secret put <名前>` で設定する: `APP_ORIGIN`, `RP_ID`, `SETUP_TOKEN`, `APP_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_MAPS_API_KEY`
（`NODE_ENV=production` は `wrangler.jsonc` の vars）

## デプロイ
```bash
npm ci
DATABASE_URL=<Neon の直結 URL> npm run migrate   # スキーマ変更があるとき
npm run deploy
```

## Render からの移行（2026-12）
1. Neon にプロジェクトを作り、`prisma migrate deploy` でテーブルを作る
2. `scripts/copy-db.cjs` で Render の DB から全テーブルをコピー（Render 側で one-off job として実行）
3. Hyperdrive を作って `wrangler.jsonc` に ID を書き、シークレットを入れてデプロイ
4. URL が変わるため、パスキーは新しい URL で登録し直す（`SETUP_TOKEN`）。Google ログインを使う場合は Google Cloud のリダイレクト URI に `<新しい URL>/api/v1/pub/google/callback` を追加する
