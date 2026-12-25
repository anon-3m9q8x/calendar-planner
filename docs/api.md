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
Event  { id, d:"YYYY-MM-DD", allDay:bool, s:"HH:MM"|null, e:"HH:MM"|null, t, p(到着場所), fp(出発場所。空なら直前の予定の場所から), url(http/https のみ・2000字以内・空可), cat, st, fixed:bool, notes, version:int, updatedAt }
Series { id, t, s, e, allDay, p, fp, url, cat, st, fixed, notes, days:[0..6 (0=日)], from:"YYYY-MM-DD", until:"YYYY-MM-DD"|null,
         rrule:"FREQ=WEEKLY;BYDAY=MO,WE[;UNTIL=YYYYMMDD]"（サーバー生成・読取専用）,
         ex: { "YYYY-MM-DD": {cancelled:true} | {t?,s?,e?,p?,fp?,url?,cat?,st?,fixed?,notes?,allDay?} }, version, updatedAt }
Place  { id, name, kind:"home"|"work"|"station"|"facility"|"other", address, isHome:bool }
Route  { id, a:"場所名", b:"場所名", mode:"電車"|"バス"|"徒歩"|"自転車"|"車"|"タクシー", min:int, tr:int, walk:int(m), fare:int|null, freq:int|null(分間隔), note }   ※ a↔b 双方向に使う。本人が手入力した移動枠。
DayTodo { id, d:"YYYY-MM-DD", title, done:bool, sort:int }   ※ 日付ごとの TODO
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
| GET /auth/passkeys | ログイン中のみ。登録済みパスキー `{items:[{id, createdAt, lastUsedAt, transports}]}` |
| DELETE /auth/passkeys/:id | ログイン中のみ。自分のパスキーを削除 → 204。他のパスキーも Google 連携も無い場合は 409（ログイン手段が無くなるため） |

## データ
| | |
|---|---|
| GET /bootstrap | `{events, series, places, routes, daytodos(60日前以降), settings, cursor}`（削除済みを除く全件。個人用なので件数は小さい前提） |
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
| GET /daytodos?from&to | 日付ごとの TODO → `{items:[DayTodo]}` |
| POST /daytodos `{d, title}` | 作成 → 201 DayTodo（1日100件まで） |
| PATCH /daytodos/:id `{title?, done?, d?}` | 更新 → DayTodo |
| DELETE /daytodos/:id | 削除 → 204 |
| GET /widget | ウィジェット用キーの状態 `{enabled, createdAt, lastUsed}` |
| POST /widget | キーを作成／作り直し → 201 `{token}`（平文はこの1回だけ。サーバーはハッシュのみ保存） |
| DELETE /widget | キーを無効化 → 204 |

### ウィジェット（/api/v1/pub、セッション不要・読み取り専用）
| | |
|---|---|
| GET /pub/widget | `Authorization: Bearer cpw_…`（または `?k=`）→ `{date, now, events, tomorrow, todos}`（日本時間の今日） |
| GET /pub/widget.html?k=cpw_… | 同じ内容の小さな HTML（10分ごとに自動更新）。Web ページ表示型のウィジェットアプリ用 |

## 記念日・誕生日（Anniversary）

毎年同じ月日に表示する項目。`/bootstrap` の `annivs` にも全件入る。

| 項目 | 型 | 説明 |
|---|---|---|
| id | string | |
| title | string | 名前（100文字まで） |
| kind | `birthday` \| `anniv` | 誕生日／記念日 |
| mo | int | 月（1〜12） |
| day | int | 日（1〜31。その月にない日は 422） |
| year | int \| null | 始まりの年（生まれた年など）。あると「◯歳」「◯周年」を表示 |

- `GET /anniversaries` … 全件（月日順）
- `POST /anniversaries` … 作成（title・mo・day 必須）
- `PATCH /anniversaries/:id` … 変更
- `DELETE /anniversaries/:id` … 削除

2月29日はうるう年以外は2月28日に表示する（クライアント側）。

## 勤務時間（work）

`/bootstrap` の `settings.work` で返る。`{ months: { "YYYY-MM": { s, e, hol, co? } }, days: { "YYYY-MM-DD": {off:true} | {on:true} | {s,e,co?} } }`

- `co` は企業名（50文字まで、空可）。`days` に `co` がなければ月の企業名を使う

- `months` は月ごとの基本。`hol: true` なら土日祝は休み。`days` は日ごとの指定で、`months` より優先（`on` は月の時間で勤務）
- `e` が `s` より前なら翌日までの勤務。祝日の判定はクライアント側
- `PUT /work` … `{ months?, days? }` の渡した月・日だけを差し替えて全体を返す。`null` で削除（月を消すとその月の `days` も消える）。一度に36か月・100日まで

## 印（mark）

- Event / Series / ex の `mark` は空文字（印なし）か、英小文字で始まる16文字以内のキー。
  既定の印：`plan`（予定＝未決）・`star`・`heart`・`flag`・`check`・`alert`・`question`。
- `PUT /settings/marks` … 印の一覧を保存する。`{ marks: [{ k, sym, label, color, hidden }] }`
  （40個まで、sym は1〜2文字、label は1〜20文字、color は `#rrggbb`）。`/bootstrap` の `settings.marks` で返る。
  空配列は「印なし」。一度も保存していない（`settings.marks` がない）ときは既定の一覧を使う。

## 前後の移動時間（tbs〜tbe / tas〜tae）

Event / Series / ex に、前の移動の時間帯 `tbs`〜`tbe` と後の移動の時間帯 `tas`〜`tae`（"HH:MM"、空文字＝登録なし。開始と終了は両方必要で、開始＜終了）。
以前の `tb` / `ta`（分）も読み取れる（時間帯が空のとき、開始の tb 分前〜開始、終了〜終了の ta 分後として扱う）。時間帯を保存するときは tb / ta を 0 にする。
移動の時間帯がほかの予定にかかると、画面で警告を出す（クライアント側）。

## 帰りの出発場所（rfp）

Event / Series / ex に `rfp`（帰りの出発場所、200文字まで。空＝予定の場所 `p` から）。行きの出発場所は従来どおり `fp`。

## 空き時間の予定（gp）

Event / Series / ex に `gp`（真偽値、既定 false）。true の予定は空き時間を埋めず、一覧ではその空き時間の行に「空き時間○分：予定○○」とまとめて表示する。空き時間のかんたん登録では true で作る。
