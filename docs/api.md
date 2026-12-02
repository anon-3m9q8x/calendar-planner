# API 契約（Phase 1）

すべて `/api/v1` 配下。JSON UTF-8。本人UIは Cookie セッション（`sid`、Secure・HttpOnly・SameSite=Strict）。
日時は DB では timestamptz（UTC）＋ `tz`（初期 `Asia/Tokyo`）で保存し、API では Asia/Tokyo のローカル表記で返す。

## 共通
- 変更系（POST/PATCH/PUT/DELETE）は `X-Requested-With: fetch` ヘッダ必須、かつ `Origin` が `APP_ORIGIN` と一致すること。違えば 403。
- エラー: `{ "code": "...", "message": "日本語の説明", "requestId": "...", "fieldErrors": { "field": "説明" } }`
- 400 形式不正 / 401 未ログイン / 403 権限・CSRF / 404 なし / 409 版の競合 / 422 業務ルール違反（例 開始≧終了）/ 429
- 更新は `If-Match: <version>` 必須。版が違えば 409 `{code:"conflict", current:<最新の値>}`。
- 作成は `Idempotency-Key` ヘッダ任意。同じキーの再送は最初の結果を返す（24時間保持）。
- 書込のたびにユーザーの `changeSeq` を +1 する。

## 型
```
Event  { id, d:"YYYY-MM-DD", allDay:bool, s:"HH:MM"|null, e:"HH:MM"|null, t, p, cat, st, fixed:bool, notes, version:int, updatedAt }
Series { id, t, s, e, allDay, p, cat, st, fixed, notes, days:[0..6 (0=日)], from:"YYYY-MM-DD", until:"YYYY-MM-DD"|null,
         rrule:"FREQ=WEEKLY;BYDAY=MO,WE[;UNTIL=YYYYMMDD]"（サーバー生成・読取専用）,
         ex: { "YYYY-MM-DD": {cancelled:true} | {t?,s?,e?,p?,cat?,st?,fixed?,notes?,allDay?} }, version, updatedAt }
Place  { id, name, kind:"home"|"work"|"station"|"facility"|"other", address, isHome:bool }
Route  { id, a:"場所名", b:"場所名", mode:"電車"|"バス"|"徒歩"|"自転車"|"車"|"タクシー", min:int, tr:int, walk:int(m), fare:int|null, freq:int|null(分間隔), note }   ※ a↔b 双方向に使う。本人が手入力した移動枠。
Settings { depPrep:int, arrPrep:int, buffer:int, sort:"fast"|"cheap"|"tr"|"walk" }
```
- cat: work|study|life|meal|fun。st: tentative|confirmed|active|done|postponed|cancelled。
- 時刻指定は s < e（同日内）。終日は s,e = null。

## 認証
| | |
|---|---|
| GET /auth/state | `{registered, loggedIn}` |
| POST /auth/register/options `{setupToken?}` | パスキー登録オプション。資格情報が1件もない時は `setupToken` が環境変数 `SETUP_TOKEN` と一致する場合のみ。ログイン中は予備パスキー追加として可。それ以外 403 |
| POST /auth/register/verify `{response}` | 登録確定・ログイン状態にする |
| POST /auth/login/options | 認証オプション |
| POST /auth/login/verify `{response}` | ログイン |
| POST /auth/logout | セッション破棄 |

## データ
| | |
|---|---|
| GET /bootstrap | `{events, series, places, routes, settings, cursor}`（削除済みを除く全件。個人用なので件数は小さい前提） |
| GET /changes?cursor=n | `{changed:bool, cursor}` |
| POST /events | Event を作成 → 201 Event |
| PATCH /events/:id | 部分更新 → Event |
| DELETE /events/:id | 論理削除（deletedAt）→ 204 |
| POST /series | Series を作成（ex なし）→ 201 Series |
| PATCH /series/:id | 部分更新（days, until, from 含む）→ Series |
| PUT /series/:id/exceptions/:date | その回の例外を置き換え（`{cancelled:true}` か上書き項目）。If-Match は系列の version → Series |
| POST /series/:id/split `{date, patch}` | 元系列の until=date の前日、date から patch を当てた新系列を作る。date より後の取消例外は新系列へ移す → `{old, new}` |
| DELETE /series/:id | 論理削除 → 204 |
| POST /places, PATCH /places/:id, DELETE /places/:id | 場所 |
| POST /routes, PATCH /routes/:id, DELETE /routes/:id | 手入力の移動枠 |
| PUT /settings | Settings を置換 → Settings |
