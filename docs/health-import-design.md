# 外部記録の自動取り込み（HealthConnector → Sumtimer）設計

状態: v2（Opus 3体の敵対的レビューを反映し、ユーザーが方針を承認。変更点は 14 章）。
両リポジトリとも実装済み（Sumtimer は `functions/src/imports/` と設定画面、HealthConnector は `server/pb_hooks/sumtimer_push.pb.js`）。
対象リポジトリ: `sumtimer`（本体）、`../HealthConnector`（送信側）

## 1. 目的と前提

HealthConnector が Google Health API から PocketBase に貯めている睡眠・運動セッションを、
Sumtimer の記録（`records`）として自動で作成する。手入力の手間を減らすのが目的。

ユーザーが決めたこと:

- D1. **自動取り込み**。承認待ちの受信箱は作らない。
- D2. **運動はすべて取り込む**（自動検出の短いウォーキングも含む）。問題があれば後で絞る。
- D3. **過去分もさかのぼって取り込む**。
- D4. **すでに Sumtimer にある記録と重なるセッションは取り込まない**。
  手入力の睡眠と自動検出の睡眠は開始・終了が少しずれるが、重なりが大きければ既存の記録を優先する。

レビューで分かった前提（要確認）:

- **Sumtimer の記録はタイマーの終了でしか作られない**（`ongoing-store.ts:271`。ほかは JSON インポートだけ）。
  朝は「検出済みの睡眠が先に届き、あとからタイマーを止める」順になりやすい。
  D4 を「先にあるほうが勝つ」と読むと、タイマーを使った日は毎回二重になる。
- そこで D4 は **「手入力（タイマー）の記録は、できた順序に関係なく自動検出に勝つ」** と解釈する（6.2）。

レビュー後に確定したこと:

- D5. 手入力の記録があとからできた場合、重なる取り込み記録は自動で取り下げる（ユーザーが編集したものは除く）。
- D6. HealthConnector のプライバシー規則を改訂し、睡眠・運動の時刻などを Sumtimer へ送ることを明文で認める（8.3）。
- D7. 上流（Fitbit / Google Health）で消したセッションが Sumtimer に残ることは、初版では許容する（8.4）。

## 2. 全体構成

```
Google Health API
   │ 既存: pb_hooks/google_health_sync.pb.js（2分毎）
   ▼
PocketBase: sleep_session / exercise_session
   │ 新規: pb_hooks/sumtimer_push.pb.js（2分毎、変更行だけ）
   │ HTTPS POST + Authorization: Bearer <取り込みトークン>
   ▼
Sumtimer Cloud Functions（新規, asia-northeast2）
   ├ ingestExternalRecords（onRequest）: 受け取った内容を必ず台帳に残し、有効なら記録に反映
   ├ createImportToken / revokeImportToken（onCall）: 取り込みトークンの発行・失効
   ├ previewPendingImports / applyPendingImports（onCall）: 台帳の保留・スキップ分の再判定（プレビュー / 反映）
   ├ purgeImportedRecords（onCall）: 取り込み記録の一括取り消し
   └ supersedeImportsOnRecordCreated（Firestore トリガー）: 手入力の記録ができたら、重なる取り込み記録を取り下げる

実装は functions/src/imports/（model / validate / overlap / evaluate が Firestore に依存しない部分）。
   ▼
Firestore ──(既存の onSnapshot)──▶ Sumtimer の UI
```

設計の柱:

1. **push**（PocketBase → Sumtimer）。Sumtimer 側に PocketBase の認証情報（全健康データが読める）を置かない。
2. **台帳を受信箱として使う**。受け取ったセッションの元データを必ず台帳に残すので、
   設定前に届いた分・スキップした分・取り消した分を、送信側のカーソルを巻き戻さずに Sumtimer 側だけで再判定できる。
3. **汎用の取り込み API**。Sumtimer は複数ユーザーのアプリなので HealthConnector 専用にしない。

## 3. 取り込み API

`POST https://asia-northeast2-<project>.cloudfunctions.net/ingestExternalRecords`

```jsonc
{
  "version": 1,
  "source": "healthconnector",
  "items": [                           // 最大 50 件
    {
      "id": "gha_1234567890",          // ^[A-Za-z0-9_-]{1,128}$
      "kind": "sleep",                 // "sleep" | "exercise"
      "type": "walking",               // exercise のみ。^[a-z0-9_]{1,64}$
      "start": "2026-11-29T14:31:00Z", // Z またはオフセット付きの ISO-8601 のみ
      "end":   "2026-11-29T22:05:00Z",
      "title": "Walk",                 // 任意。200 文字で切る。記録の memo になる
      "deleted": false,
      "priority": 0                    // 任意、0〜9。同時に判定するとき大きいほうを先に判定する
    }
  ]
}
// 200: { "results": [ { "id": "gha_1234567890", "status": "imported" } ] }  // items と同じ順・同じ件数
```

### 検証（Firestore に触る前に行う）

- 形式: 上記の正規表現、日時の厳密な書式。`kind` が未知なら item 単位で `unsupported`。
- 範囲: `start >= 現在 − 10年`、`end <= 現在 + 10分`、`1秒 <= 長さ <= 24時間`。
- 外れた item は `rejected`（理由つき）。台帳 ID が作れて、まだ台帳にない item は台帳にも `rejected` として残す
  （すでに台帳にあるものは上書きしない）。
- `type` / `title` / `priority` が不正でもセッションは捨てない（`type` は小文字化し、読めなければ `other`）。
- 同じリクエスト内で同じ kind と id が重なったら、2件目以降は `rejected`。
- 種別ごとの入れ先は `Object.hasOwn` で引く（`constructor` などの継承プロパティを踏まない）。

### ステータスコード

| コード | 意味 | 送信側の動作 |
|---|---|---|
| 200 | 全 item に判定が付いた（スキップ・`rejected` を含む） | カーソルを進める（8.1 の例外あり） |
| 400 | リクエスト全体が読めない（JSON 不正、51 件以上、`version` 不明） | 止めてエラー表示。送信側の不具合 |
| 401 | トークン不正・失効、またはアカウント削除済み | 止めてエラー表示 |
| 503 | Firestore の一時的な失敗（ABORTED / UNAVAILABLE / DEADLINE_EXCEEDED / RESOURCE_EXHAUSTED） | 次の tick で同じ内容を再送 |

一時的でない例外は 5xx にせず、item 単位の `rejected` にする。
同じ入力で毎回失敗する item が送信を永久に止めないようにするため。

関数設定: `maxInstances: 2`、`timeoutSeconds: 60`、`memory: 512MiB`、`invoker: 'public'`（2nd gen の既定）。

### 認証（取り込みトークン）

- トークンは `st1.<uid>.<32バイトの乱数(base64url)>`。
  `users/{uid}/private/ingestToken` に `{ hash: sha256(token), createdAt, lastUsedAt }` を保存する。
  1ユーザー1トークンが構造で保証され、アカウント削除時に一緒に消える。
- 発行は `createImportToken`（onCall、要ログイン）。平文は発行時の1回だけ返す。再発行で古いものは無効。
- 取り込み関数は、形式（接頭辞・長さ・文字種）を読み取り前に確かめ、次に文書を1件読んでハッシュを比べる。
  uid はトークンからだけ得る。`lastUsedAt` の更新は1日1回まで。
- 漏れた場合にできること: 未編集の取り込み記録の作成・更新・削除だけ。
  手入力の記録、ユーザーが編集した取り込み記録、他ユーザーのデータには触れない。
  作れる記録は検証の範囲（過去10年〜現在、最長24時間）に限られる。

## 4. Firestore のデータモデル

### 4.1 連携設定 `users/{uid}/integrations/external`（本人が読み書き）

```ts
{
  enabled: boolean,                   // false の間、届いた item は台帳に pending で溜まる
  sleepAid: string | null,
  exerciseDefaultAid: string | null,  // 対応表にない運動種別の入れ先（D2）
  exerciseAids: { [type: string]: string },
}
```

### 4.2 取り込み台帳 `users/{uid}/imports/{sha256(source:kind:externalId)}`（Function だけが書く。本人は読める）

```ts
{
  source, kind, externalId,
  state: 'pending' | 'imported' | 'skipped_overlap' | 'skipped_unmapped'
       | 'removed_upstream' | 'user_deleted' | 'detached' | 'rejected',
  src: { type?, startMs, endMs, title?, deleted },   // 最後に受け取った内容（再判定の元データ）
  rid?: string,                                       // 作成した records の ID
  written?: { aid, startMs, endMs },                  // Function が最後に書いた内容
  conflictRid?: string,                               // skipped_overlap の相手
  reason?: string,                                    // rejected の理由
  updatedAt: Timestamp,
}
```

ID に `kind` を含めるのは、睡眠と運動で外部IDの数字部分が衝突しても混ざらないようにするため。

### 4.3 記録 `records/{rid}` への追加フィールド

```ts
ext?: { src: string, id: string, kind: 'sleep' | 'exercise' }  // 取り込み記録の目印
```

記録 ID は自動採番。取り込み記録は `subs` を持たない（開始〜終了の1区間）。睡眠中の覚醒は初版では除外しない。

### 4.4 ルール（既存の `match /users/{userId}` と同じ階層に並べる）

```
match /users/{userId}/integrations/{docId} { allow read, write: if isAuthenticated(userId); }
match /users/{userId}/imports/{itemId}     { allow read: if isAuthenticated(userId); }
// users/{userId}/private/** はルールなし（既定で拒否）
```

### 4.5 アカウント削除

`onDeleteUser` は最初にトークンを消し、そのあと `recursiveDelete(users/{uid})` でサブコレクションごと消す。
取り込み側はトランザクション内でトークンと `cache/{uid}` の存在を確かめ、なければ何も書かずに 401 を返す。

## 5. 取り込みアルゴリズム

**1リクエスト = 1トランザクション**（最大 50 件、書き込みは 101 件程度）。
台帳と記録をまとめて読み、`cache/{uid}` は1回だけ読み、cache の増減は1回の update にまとめる。
レスポンスは最後に成功した試行の結果から作る（トランザクションは再試行されるため）。

item ごとの判定は **上から順に最初に当たった規則** を使う（L = 台帳、R = `records/{L.rid}`）:

| # | 条件 | 動作 | status |
|---|---|---|---|
| 1 | 検証に失敗 | L = `rejected`（ID が有効な場合） | `rejected` / `unsupported` |
| 2 | L が `imported` で R が存在しない | L = `user_deleted` | `kept_user_delete` |
| 3 | L が `imported` で R が `L.written` と違う（aid / start / end / duration、または `subs` がある） | L = `detached` | `kept_user_edit` |
| 4 | L が `user_deleted` / `detached` | `L.src` だけ更新 | `kept_user_*` |
| 5 | item が `deleted` で L なし | 何もしない | `ignored` |
| 6 | item が `deleted` で L が `imported` | R を削除、cache 減算、L = `removed_upstream`、**R を相手に負けていた台帳を再判定** | `removed` |
| 7 | item が `deleted` でその他の L | L = `removed_upstream` | `removed` |
| 8 | L が `imported` で開始・終了が同じ | `L.src` だけ更新（種別・表示名の変化） | `unchanged` |
| 9 | L が `imported` で開始・終了が変わった | R の start/end/duration を更新、cache 差分 | `updated` |
| 10 | `enabled` が false | L = `pending` | `pending` |
| 11 | 入れ先のアクティビティが決まらない／存在しない／cache にない | L = `skipped_unmapped` | `skipped_unmapped` |
| 12 | 重複あり（6.1） | L = `skipped_overlap`（`conflictRid`） | `skipped_overlap` |
| 13 | それ以外 | R を作成、cache 加算、L = `imported` | `imported` |

補足:

- 規則 2〜4 が先なので、ユーザーが編集・削除した記録は上流の削除や更新でも変わらない。
- 規則 5〜7 が作成より先なので、削除済みセッションが再送されても復活しない。
- 終端は `user_deleted` と `detached` だけ。ほかは `reprocessImports` で再判定できる。
- 入れ先: sleep → `sleepAid`、exercise → `exerciseAids[type]` ?? `exerciseDefaultAid`。
  対応表の変更は既存の取り込み記録を移動しない。
- cache の更新は `new FieldPath('activities', aid, 'duration')` で行う（aid に `.` が含まれても壊れない）。
  更新・削除の経路でも `R.aid` が cache にあることを確かめる。
- 記録の memo は作成時に `title` を入れるだけで、以後は触らない。
- `activity.updated`（並び順用の最終利用時刻）は取り込みでは更新しない。

### `previewPendingImports` / `applyPendingImports`（onCall、要ログイン）

台帳の `pending` / `skipped_*` / `removed_upstream`（`src.deleted` でないもの）を、
`priority` の大きい順、次に `src.startMs` の古い順に、規則 10〜13 で再判定する。

- プレビュー: 何も書かず、範囲内の既存記録を一度に読んでメモリ上で、連携が有効だった場合の判定をする。
  kind 別・結果別の件数、運動の種別ごとの件数、期間を返す。
  同じ実行内で「作るはず」の記録どうしの重複も数える。
  **別カテゴリの記録と大きく重なる件数と例**も返す（過去の睡眠を別カテゴリで付けていた場合に気づけるように）。
- 反映: 50 件ずつトランザクションで反映する。時間切れ（40 秒）なら続きの位置を返し、
  クライアントがそれを渡して繰り返す。
- 設定画面の「有効化」は、プレビューを見せてから `enabled = true` にして反映を走らせる。
  これが D3（過去分）の入り口になる。

### `purgeImportedRecords`（onCall、要ログイン）

連携を無効にしたうえで、台帳の `imported` のうち未編集の記録を削除して cache を減算し、台帳を `pending` に戻す。
編集済みの記録は残して `detached` にする。
過去分の取り込み結果が意図と違ったときに、しきい値や入れ先を直してやり直すためのもの。
**過去分を流す前に必ず用意する**（既存の JSON エクスポート/インポートは記録を削除しないので、取り消し手段にならない）。

## 6. 重複判定（D4）

### 6.1 取り込み時（規則 12）

- 候補: 同じユーザーの記録のうち、**入れ先アクティビティと同じカテゴリ**のもの（手入力・取り込みを問わない）。
  別カテゴリは対象外（仕事のタイマー中の徒歩移動は並行する別の活動として両方残す）。
- 計測区間: 候補に `subs` があればその各区間、なければ start〜end。
- `covered` = item の区間と、候補すべての計測区間の和集合との共通部分。
- 次のどちらかなら重複としてスキップする:
  - (a) `covered >= 50% × item の長さ` … セッションの大半がすでに記録されている。
  - (b) ある候補 C について `item ∩ C >= 50% × C の実計測時間` かつ `covered >= 25% × item の長さ`
    … 既存の記録の大半がこのセッションで、セッションの相応の部分を占めている。
- 例:

| 既存 | 届いたセッション | 判定 |
|---|---|---|
| 睡眠 23:00–07:00 | 睡眠 23:20–06:50 | (a) 100% → スキップ |
| 睡眠 02:00–06:00（途中で自動終了） | 睡眠 23:10–07:00 | (b) 100% かつ 51% → スキップ |
| 休憩 22:30–23:30（睡眠と同カテゴリ） | 睡眠 23:00–07:00 | (a) 6%、(b) は 6% < 25% → 取り込む |
| ジム 18:00–19:00 | 徒歩 17:50–18:05 | (a) 33%、(b) 8% → 取り込む |
| ジム 18:00–19:00 | 徒歩 18:10–18:20 | (a) 100% → スキップ |
| 散歩 14:30–15:00 | ハイキング 10:00–16:00 | (a) 8% → 取り込む |

- 候補の取得: `uid == u && end > item.start && end <= item.end + 48h`（既存の uid+end インデックス）。
  48時間を超える長さの記録は候補から漏れる（許容する）。同じリクエスト内の item どうしはメモリ上で判定する。
- しきい値（50% / 25%）は定数。プレビューの結果を見て調整する。

### 6.2 手入力の記録があとからできた場合（`supersedeImportsOnRecordCreated`）

`records` の作成トリガー。`ext` のない記録（タイマーの終了、JSON インポート）ができたら:

1. 同じカテゴリで、時間が重なる `ext` 付きの記録を探す。
2. それぞれについて、台帳が `imported` で未編集（R が `L.written` と一致）であり、
   6.1 の判定（取り込みセッションを item、新しい手入力の記録を候補とする）で重複になるものを選ぶ。
3. 選んだ取り込み記録を削除し、cache を減算し、台帳を `skipped_overlap`（`conflictRid` = 手入力の記録）にする。

これで「検出済みの睡眠が先に入り、あとでタイマーを止める」順でも、残るのは手入力の記録だけになる。
タイマーの計測中は取り込み記録が一時的に並んで見える（計測中のタイマーは判定に使わない）。
ユーザーが編集した取り込み記録は取り下げない。

## 7. 既存クライアントとの整合

- `cache/{uid}.activities[aid]` の `duration` / `count` は、Function も同じトランザクションで増減する。
- `updateRecord` / `deleteRecord`（`record-store.ts`）は「読んでからバッチ書き込み」なので、
  Function の更新・削除とちょうど同時に走ると cache がずれ得る。**これは直さない**:
  Web SDK のトランザクションはオフラインで失敗するが、現在のバッチ書き込みはオフラインでも画面に反映されて後で送られる。
  まれな競合のためにその動作を失うのは見合わない。ずれた場合は既存の `recomputeCache` で直せる。
- `RecordView.vue:68-78` は保存時に開始・終了を常に書き戻す。ダイアログを開いている間に Function が時刻を
  更新すると古い時刻に戻り、`detached` になる。時刻は変更があったときだけ送るように直す。
- `WeeklyProgress.vue:41` は `idToActivity[aid].cid` を無条件に読む。アクティビティが消えた記録で落ちるので守る。
- 入れ先に設定されているアクティビティの削除は、設定を外すまで UI で止める。
- **月次レポートの上限**: `requestMonthRecords` は `end` 昇順の `limitToLast(300)` で、超えると月初側が黙って欠ける。
  睡眠 30 件 + 自動検出の運動 5 件/日 + 手入力で月 300 件に届く。**過去分を流す前に上限をなくす（またはページングする）**。

## 8. HealthConnector 側

### 8.1 `server/pb_hooks/sumtimer_push.pb.js`

- `cronAdd("sumtimer_push", "1-59/2 * * * *", ...)`。`gha_sync` とは別の cron にする
  （`gha_sync` は認可切れのとき早期に抜けるので、相乗りすると未送信分が滞る）。
- 送信先・トークン・カーソルは、superuser 専用の新コレクション `push_targets` の行 `id = "sumtimer"` に置く
  （`oauth_tokens` と同じ扱い。環境変数にしないのは、launchd の plist 再読み込みなしでトークンを替えられるように）。
  行がない、または `enabled` でなければ何もしない。
- カーソルは `{ target: <送信先URL>, sleep_session: {u, id}, exercise_session: {u, id} }`。
  `target` が現在の URL と違えば空に戻す（dev → 本番の切り替えで手作業が要らない）。
- **カーソルの保存は、行を読み直して同じトランザクションで書く。** tick の開始時に読んだ行をそのまま保存すると、
  送信中に管理画面で行った編集（`enabled` を外す、トークンや URL の差し替え）を古い内容で上書きして元に戻してしまう
  （初版の不具合。HealthConnector の `c8bdbbf` で修正）。
  - 読み直した行の `enabled`・トークンが変わっていたら、その tick は送信中のバッチで止め、次の tick が新しい設定で始める。
  - URL が変わっていたらカーソルを書かない（古い URL のものなので）。
  - 行が削除されていたら作り直さない。
- 問い合わせ: `(updated > U || (updated = U && id > I)) && updated < S` を `updated,id` 昇順で 50 行。
  - `U` は行から取った `updated` の文字列をそのまま使う。
  - `S`（現在 − 30秒）は PocketBase の保存書式 `YYYY-MM-DD HH:MM:SS.sssZ` で作る
    （SQLite は文字列比較で、`T` 区切りだと同じ日の全行に一致してしまう）。
- 送る日時は `new Date(String(v).replace(" ", "T")).toISOString()` で ISO に直す。`source_package` は送らない。
- `gha_` の行は `priority: 1`、旧 Android 由来の行は `priority: 0` で送る（8.4 の重複で `gha_` を残すため）。
- `$http.send` は例外を投げるので try/catch する。タイムアウトは 90 秒（Function の 60 秒より長く）。
  多重起動防止は `$app.store()` のタイムスタンプ方式（TTL 15 分）。
- カーソルを進める条件: 200 で、`results` の id が送った item と一致していること。
  **バッチの全件が `rejected` のときは進めない**（書式の不具合など系統的な問題とみなす）。一部だけなら進めて id を記録する。
- 1 tick あたり最大 5 リクエスト。tick ごとに status 別の件数をログに出す。

### 8.2 状態の見える化

- `sync_status` に行 `id = "sumtimer"`（`last_polled_at` / `last_error`、追加列 `last_success_at`）。
  `last_error` は 1000 文字で切る（列の上限は 5000 文字）。
- ダッシュボードに `SumtimerPushBanner` を追加した。`sumtimer` の行を読み、最後の成功から 10 分以上
  エラーが続いているとき、または一度も成功していないとき（設定の誤り）に表示する。
  行がなければ未設定とみなして何も出さない。
- 送信を無効にする（`enabled` を外す、行を消す）と、残っていたエラーを消す。バナーが出たままにならないようにするため。

### 8.3 送信前に直すこと（前提条件）

- **無変更判定の穴**: `syncExercise` は `title` と `active_calories_kcal` に `null` を渡すが、
  PocketBase は `""` / `0` で保存するので、`fieldUnchanged("", null)` が false になり毎 tick 保存し直される
  （`google_health_sync.pb.js:310-311, 882-885`。栄養では同じ問題を `:682-684` で回避済み）。
  このままだと該当行が 2 分ごとに再送される。`""` / `0` を渡すように直す。
- **プライバシー規則の改訂**（「必要なら」ではなく必須）。現状の記述と矛盾する:
  `docs/health-connect-dashboard.yaml` の「Send only daily_summary records, not raw high-frequency data」
  「User can clearly see what will be uploaded」「Google Sheets / BigQuery / Supabase への同期は対象外」、
  `server/CLAUDE.md` の「no unsolicited outbound calls」。
  送る項目（kind / start / end / type / title）、送信先、有効化の方法、送った内容の確認方法を明記する。

### 8.4 過去データの実態と扱い

- 旧 Android 由来の行（HC の ID）と `gha_` の行が、時刻が完全一致しない組で両方残っている期間がある（2026-04〜05 頃）。
  種別名の語彙も違う。Sumtimer 側の重複判定（同カテゴリ・`priority` の大きい順）で `gha_` でないほうがスキップされる。
- `gha_` の行は上流で削除されても soft delete されない（窓の突き合わせは栄養だけ）。
  **Fitbit / Google Health 側で消したセッションは Sumtimer に残る**。初版は既知の制約とし、Sumtimer 側で消してもらう。
- PocketBase の管理画面からの物理削除はカーソルに見えない。消すときは `deleted = true` にする。

## 9. Sumtimer クライアントの変更

- `RecordDocumentData.ext` の追加、記録表示に取り込みアイコン。
- 設定画面「外部連携」: 入れ先の選択、トークンの発行・再発行、プレビュー → 有効化、
  台帳の状態別件数（保留・スキップ・拒否）、「スキップ分を再判定」「取り込みを取り消す」。
- 7 章の修正（`updateRecord` / `deleteRecord`、`RecordView`、`WeeklyProgress`、月次上限、入れ先アクティビティの削除防止）。
- エミュレータ用ビルドで `connectFunctionsEmulator` を呼ぶ（現在は Firestore と Auth だけ）。
- i18n（ja-JP / en-US）。

## 10. 障害時の挙動

| 事象 | 挙動 |
|---|---|
| Function が落ちている / 503 / タイムアウト | カーソルが進まず、次の tick で再送（冪等） |
| 応答が途中で失われた | 再送。1リクエスト1トランザクションなので中途半端な状態は残らない |
| 設定前・無効化中に届いた | 台帳に `pending` で溜まる。有効化時に反映 |
| トークン再発行・失効 | 401。`sync_status` とダッシュボードのバナーに出る |
| 同じ入力で毎回失敗する item | `rejected` として 200。全件 `rejected` のバッチだけ送信側が止まる |
| Google の認可切れ（7日） | PocketBase に新しい行が来ないだけ。復旧後、睡眠は直近25件・運動は30日分が自動で入る |
| 自宅サーバーが数日つながらない | カーソルが止まり、復旧後に続きから送る |
| 入れ先のアクティビティが消えた | `skipped_unmapped`。設定画面に件数が出て、直してから再判定 |

## 11. テスト

- functions/ にテストランナー（Vitest）を入れ、CI の `check` で functions の lint・build・test を回す
  （現在 CI は functions をビルドするだけ）。
- 単体: 検証、規則表（5 章）、重複判定（6 章の例をそのままテストに）。Firestore に依存しない純粋関数に切り出す。
- 結合: `emulators:exec --only auth,firestore,functions` で、新規・再送・更新・削除・削除の再送・
  ユーザー編集後・ユーザー削除後・重複・`pending` → 反映・取り消し・手入力による取り下げ・cache の値。
- E2E: 設定画面でトークンを発行 → `http://localhost:5001/demo-sumtimer/asia-northeast2/ingestExternalRecords` へ POST
  → ダッシュボードに記録が出る。既存テストと同じユーザーを使うので、取り込み記録は後始末する。

## 12. 既知の制約と未決事項

- Q1. **しきい値**（6.1）: 50% / 25%・同カテゴリ。プレビューで実データを見て決める。
- L1. 上流で消したセッションは Sumtimer に残る（8.4、D7）。窓の突き合わせは後続で検討。
  先に PocketBase で `gha_` どうしの重なる行があるかを見て、上流が ID を付け替えるかを確かめる。
- L2. 計測中のタイマーは判定に使わないので、計測中は取り込み記録が並んで見える（終了時に解消）。
- L3. dev プロジェクトでの確認は、実データを送らず curl と合成データで行う。
- L4. 取り込み記録が増えると、日別バーで別カテゴリの記録に重なって描かれる（クリックしづらくなる可能性）。
- L5. **デプロイ前に確認**: Firestore トリガー（`supersedeImportsOnRecordCreated`）は、関数のリージョン
  （asia-northeast2）が Firestore データベースのロケーションと合っていないとデプロイできない。
  既存の関数に Firestore トリガーはないので、dev プロジェクトへの最初のデプロイで確かめる。

レビューの指摘のうち採用しなかったもの:

- 1日あたりの新規記録数の上限、レスポンスの status を粗くする案、Secret Manager を使った HMAC:
  トークンはユーザー自身の自宅サーバーにだけ置かれ、できることは 3 章の範囲に限られるので、複雑さに見合わないと判断。
- 取り込み時に計測中のタイマーを候補に含める案: 6.2 のトリガーで結果が収束するため不要。
- 未設定時に 409 を返してカーソルを止める案: 台帳に `pending` で残す方式に置き換えた（巻き戻しが要らない）。

## 13. 実装順

1. **Sumtimer の下準備**（取り込みと独立に価値がある）: 月次上限、`updateRecord` / `deleteRecord` のトランザクション化、
   `RecordView` と `WeeklyProgress` の修正、functions のテスト基盤と CI。
2. **Sumtimer の取り込み**: 型・ルール、検証と判定の純粋関数 + 単体テスト、`ingestExternalRecords`、トークン、
   `reprocessImports`、`purgeImports`、`onRecordCreated`、`onDeleteUser` の拡張、結合テスト。
3. **Sumtimer の UI**: 設定画面、記録のアイコン、i18n、E2E。dev にデプロイし、curl と合成データで確認。
4. **HealthConnector**: 無変更判定の修正、プライバシー規則の改訂、`push_targets` と `sync_status` のスキーマ、
   `sumtimer_push.pb.js`、バナー。
5. **本番**: 連携は無効のまま送信を開始（台帳に `pending` が溜まる）→ プレビューで件数と別カテゴリの重なりを確認
   → 有効化して反映 → 意図と違えば取り消してやり直す。
6. **後続**: 上流削除の突き合わせ、睡眠中の長い覚醒の扱い、運動の絞り込み。

## 14. v1 からの主な変更（レビュー反映）

| 変更 | きっかけになった指摘 |
|---|---|
| 手入力があとからできても手入力が勝つ（`onRecordCreated`） | 記録はタイマー終了でしか作られず、毎朝の順序で二重になる |
| 判定を優先順つきの規則表に。`deleted` を作成より先に判定 | 再送で削除済みセッションが復活する |
| 重複判定を「セッションがどれだけ覆われているか」基準に | 1時間の休憩が8時間の睡眠を止める |
| 台帳を受信箱に（`pending`、`reprocessImports`、プレビュー） | 設定前に過去分を使い切る／スキップが二度と再判定されない／dryRun を実行する手段がない |
| `purgeImports` を過去分の前に用意 | JSON エクスポートは取り消し手段にならない |
| 入力の事前検証と、エラーの一時的／恒久的の分類 | 恒久的に失敗する入力が 5xx になり送信が永久に止まる |
| 1リクエスト1トランザクション | cache 文書への連続書き込みと、長いリクエスト |
| トークンを `users/{uid}/private` に。削除はトークンから | アカウント削除でデータが残り、取り込みと競合する |
| 台帳 ID を `sha256(source:kind:id)` に | 睡眠と運動で ID が衝突し得る／区切り文字が安全でない |
| 月次上限を前提条件に格上げ | 過去分で過去の全月が一度に上限を超える |
| 送信側: 日時の書式、全件 `rejected` で停止、設定を DB の行に、バナー表示 | 書式の不一致で全履歴が素通りする／失敗が見えない |
| 送信側の前提条件: 無変更判定の修正、プライバシー規則の改訂 | 一部の運動行が 2 分ごとに再送される／現行の規則と矛盾する |
| テスト基盤（functions のランナー、CI、エミュレータ接続） | 現在の構成では計画したテストが動かない |
