# カレンダー

予定・移動・準備・待機・自由時間を1本のタイムラインにまとめ、1日の予定が間に合うかを判定する個人用カレンダーです。仕様書のロードマップ Phase 1 まで実装しています。

## 構成
- `server/` Node.js（Express）＋ Prisma ＋ PostgreSQL。API は `/api/v1`（契約は `docs/api.md`）
- `public/` 画面（バニラJS、PWA）。`index.html` 本体、`api.js` 通信とパスキー、`edit.js` 編集フォーム、`drag.js` ドラッグ操作、`sw.js` アプリ殻のキャッシュ
- 本番: Render の Web サービス（`calendar-planner-app`）と PostgreSQL（`calendar-planner-db`、Singapore）

## 実装済み（Phase 1）
- パスキーでのログイン。最初に登録した本人だけが使え、初回登録にはサーバーの `SETUP_TOKEN` が必要
- 予定の登録・編集・削除（論理削除）、ドラッグでの時刻変更、繰り返し（この回だけ／以降／全体、例外の維持）
- 日・3日・週・月・年・一覧の6表示
- 端末間の同期（10秒ごとに差分を確認）、版による競合検出（409）、二重送信防止（Idempotency-Key）
- 場所と、本人が手入力した移動枠（手段・所要時間・乗換・運賃・運転間隔）による移動・準備・余裕の計算と警告、1本前／1本後
- PWA（インストール、オフライン時の表示）

## 未実装（Phase 2 以降）
- Google の場所検索・経路検索、Yahoo!乗換案内連携、乗換の詳細（番線など）
- 通知、空き時間の割当・最適化、実績・分析、AI入力、予算制御
- 外部アプリ・Google/Outlook/Apple との連携、受信箱
- オフライン中の変更の保存と再送、Google ログイン

## ローカルで動かす
```bash
npm install
cp .env.example .env   # DATABASE_URL などを設定
npm run build
npm start
```
