# 外部アプリ連携ガイド（開発者向け）

自作の学習サイト・家計簿などから、このカレンダーへ「予定の候補」や「実績」を送るための説明です。
外部から届いたものはすぐ予定にはならず、本人が受信箱で承認したときだけ反映されます。

## 1. 接続を作る
1. アプリの「連携・候補」→「接続を追加」で、名前・種類・権限（scope）を選んで作成。
2. **API トークン**と **Webhook 署名鍵**が一度だけ表示されます。外部アプリの**サーバー側**（環境変数など）に保存してください。
3. 再表示はできません。紛失したら「鍵の再発行」（古いものは即無効）。

scope: `proposals:write`（候補作成）/ `events:read`（予定の読取）/ `actuals:write`（実績の送信）

> **静的サイト（GitHub Pages 等）にトークンや署名鍵を埋め込まないでください。** 誰でも読めます。
> 送信は必ず自分のサーバー（またはサーバーレス関数）から行ってください。
> ブラウザから `GET /pub/events` などを呼ぶ場合は、接続に origin（例 `https://example.github.io`）を登録した場合のみ CORS が許可されます。

## 2. 認証
```
Authorization: Bearer cpt_xxxxxxxx
```
接続が「停止」なら 403 `paused`、scope 外は 403 `insufficient_scope`、無効なトークンは 401。最初の成功で状態が「検証中」→「稼働」になります。

## 3. API（すべて `/api/v1/pub` 配下）
### POST /proposals（proposals:write）
```json
{"externalId":"study-20261204-01","source":"aws-study","title":"AWS SAP学習",
 "start":"2026-12-04T19:00:00+09:00","end":"2026-12-04T21:00:00+09:00","timezone":"Asia/Tokyo",
 "category":"study","sourceUrl":"https://example.github.io/#home","place":"自宅","notes":"第3章","kind":"create"}
```
- `start`/`end` は ISO 8601（オフセット必須）。Asia/Tokyo で同じ日に収めてください（日またぎ不可）。終日は `"start":"2026-12-04"`。
- `category`: work | study | life | meal | fun
- `kind`: `create`（既定）| `update` | `cancel`。update/cancel は、その externalId の create が承認済みのときのみ（未承認なら 422 `unknown_target`）。
- 新規は 201。同じ内容の再送は 200 で既存の候補を返します（重複排除キー = 接続ID + externalId + kind + 内容ハッシュ）。

### GET /events?from=YYYY-MM-DD&to=YYYY-MM-DD（events:read）
単発と繰り返し（展開済み）を返します。最大 92 日。メモ（notes）は返しません。
`&work=1` を付けると、勤務時間も `work: {months:{"YYYY-MM":{s,e,hol}}, days:{"YYYY-MM-DD":{off}|{on}|{s,e}}}` で返します（期間内のみ。企業名は返しません。形は docs/api.md の「勤務時間」と同じ）。

### POST /actuals（actuals:write）
```json
{"externalId":"study-20261204-01","date":"2026-12-04","done":true,"start":"2026-12-04T19:05:00+09:00","end":"2026-12-04T20:50:00+09:00","cost":0,"note":"演習10問"}
```
受信箱に「実績」として入り、承認で記録されます。

## 4. Webhook 受信 `POST /api/v1/pub/webhooks/{connectionId}`
ヘッダ:
- `X-Calendar-Timestamp`: UNIX 秒（受信側時刻と 5 分以上ずれると 401）
- `X-Calendar-Signature`: `sha256=` + hex(HMAC-SHA256(署名鍵, timestamp + "." + 生の本文))

本文（envelope）:
```json
{"eventId":"evt-0001","type":"event.updated","occurredAt":"2026-12-03T10:00:00Z","schemaVersion":1,
 "originConnectionId":"<connectionId>","resourceId":"study-20261204-01","resourceVersion":2,
 "data":{"title":"AWS SAP学習","start":"2026-12-04T19:00:00+09:00","end":"2026-12-04T22:00:00+09:00","category":"study"}}
```
- type: `event.created`→create / `event.updated`→update / `event.deleted`→cancel / `actual.recorded`→実績
- 受理 202。同じ `eventId` は 200 `duplicate`（再送は安全）。`resourceVersion` が承認済みの版以下なら 200 `stale`（記録のみ）。
- 結果は画面の「Webhook ログ」で確認できます。

Node のサンプル:
```js
import crypto from 'node:crypto';
const secret = process.env.CALENDAR_WEBHOOK_SECRET; // サーバー側に保存
const body = JSON.stringify(envelope);              // 署名した文字列をそのまま送る
const ts = Math.floor(Date.now() / 1000).toString();
const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
await fetch(`https://<calendar-host>/api/v1/pub/webhooks/${connectionId}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Calendar-Timestamp': ts, 'X-Calendar-Signature': sig },
  body,
});
```

## 5. エラー形式
```json
{"code":"validation","message":"入力内容に誤りがあります","requestId":"...","fieldErrors":{"start":"ISO 8601（オフセット付き）で指定してください"}}
```
400 形式不正 / 401 認証・署名 / 403 停止中・scope・origin / 404 / 422 業務ルール / 503。

## 6. ファイル
- `GET /api/v1/export.ics`（ログイン中）: VTIMEZONE Asia/Tokyo、RRULE/EXDATE/RECURRENCE-ID、UID は `id@calendar-planner`。
- `POST /api/v1/import/ics`（text/calendar, 1MB まで）: 取り込まず候補として受信箱へ。RRULE は WEEKLY + BYDAY + UNTIL のみ対応（他は単発扱いで注記）。RECURRENCE-ID 付きの個別変更は対象外。
- `GET /api/v1/export.csv`: 先頭が `= + - @` のセルは `'` を前置（式注入対策）。

## 7. 未実装
- 送信 Webhook（このカレンダー → 外部アプリへの通知）、再送キュー・DLQ
- Google Calendar / Outlook / Apple Calendar の双方向同期（OAuth アプリ登録が必要。画面では「未接続・未実装」）
- OAuth 認可コード + PKCE による外部アプリ認可、TypeScript SDK、OpenAPI

## サーバーの環境変数
- `APP_SECRET`（本番必須）: 署名鍵の暗号化（AES-256-GCM）に使用。未設定だと起動ごとに一時鍵となり、再起動後は Webhook 検証ができなくなります（鍵の再発行で復旧）。
