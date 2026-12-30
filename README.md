# カレンダー

予定・移動・準備・待機・自由時間を1本のタイムラインにまとめ、1日の予定が間に合うかを判定する個人用カレンダーです。仕様書のロードマップ Phase 1 まで実装しています。

## 構成
- `server/` Express ＋ Prisma ＋ D1（SQLite）。API は `/api/v1`（契約は `docs/api.md`）。`app.js` 本体、`worker.js` Cloudflare Workers の入口、`index.js` Node（ローカル）の入口
- `public/` 画面（バニラJS、PWA）。`index.html` 本体、`api.js` 通信とパスキー、`edit.js` 編集フォーム、`drag.js` ドラッグ操作、`sw.js` アプリ殻のキャッシュ
- 本番: Cloudflare Workers（`calendar`、静的ファイルは Workers KV、通知の定期処理は Cron Trigger 毎分）＋ Cloudflare D1。GitHub の main に push すると Workers Builds が自動デプロイ。手順は `docs/cloudflare.md`

## 実装済み
- パスキーでのログイン（本人専用。初回登録にはサーバーの `SETUP_TOKEN` が必要）、Google ログイン（環境変数を設定し、設定画面で連携したアカウントのみ）
- 予定の登録・編集・複製・削除、ドラッグでの時刻変更、繰り返し（この回だけ／以降／全体）、6表示
- 端末間の同期、競合検出（409）、二重送信防止、オフライン中の変更の保存と再送（IndexedDB）
- 勤務時間（企業名と時間を月単位で登録、土日祝の一括休み、日ごとの休日出勤・休み・時間変更）。予定・終日とは別枠で表示
- 場所と手入力の移動枠による移動判定、1本前／1本後
- Google の経路検索（Routes API）と場所候補（Places API）。結果は保存せず表示のみ。月額予算で停止。Yahoo!乗換案内への導線
- 通知（Web Push とアプリ内通知）: 開始前・出発前・朝と翌日のまとめ・移動不足。時刻変更で旧通知を取消、静音時間
- 実績の記録、分析（時間配分・カテゴリ別・達成率・欠損率・交通費）、空き時間への TODO 割当と順序最適化の提案（承認制）
- 外部アプリ連携: 接続と API トークン、候補の受信箱（承認制）、署名付き Webhook 受信、ICS 書き出し・取込、CSV 書き出し（`docs/integrations.md`）

## 未実装・条件付き
- Google Calendar / Outlook / Apple Calendar との双方向同期（各社の OAuth アプリ登録が必要）、外部への送信 Webhook
- 番線・乗車位置・出口・混雑・遅延情報（Google の経路検索では提供されない。許諾済みの鉄道データが必要）
- AI による自然文・メール・画像からの予定抽出（現状は簡易な自然文解析のみ）、テンプレート、添付ファイル
- 自作サイト側（学習サイトなど）の API 改修

## 環境変数
Workers ではシークレット（`wrangler secret put`）として設定する。DB は D1 のバインディング `DB`（Node で動かすときだけ `DATABASE_URL=file:./dev.db`）。
`APP_ORIGIN`, `RP_ID`, `SETUP_TOKEN`, `NODE_ENV=production`, `APP_SECRET`（必須。Cookie とWebhook 署名鍵の暗号化）,
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`（通知）, `GOOGLE_MAPS_API_KEY`（経路検索）, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`（Google ログイン）

## ローカルで動かす
```bash
npm install
cp .env.example .env   # DATABASE_URL=file:./dev.db などを設定
npm run build && npx prisma db push
npm start              # Node で起動（http://localhost:3000）
```
Workers と同じ環境で試すときは `.dev.vars` に環境変数を書き、`npm run dev:worker`（http://localhost:8787。ローカルの D1 は `npx wrangler d1 migrations apply calendar --local` で作る）。
