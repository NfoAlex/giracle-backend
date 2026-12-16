# giracle-backend

Giracle のバックエンドサーバー。[Elysia](https://elysiajs.com/) (Bun) + [Drizzle ORM](https://orm.drizzle.team/) (bun:sqlite) 構成。

---

## 技術スタック

| 項目           | 内容                  |
| -------------- | --------------------- |
| ランタイム     | Bun                   |
| フレームワーク | Elysia v1.4           |
| ORM            | Drizzle ORM           |
| DB             | SQLite (`bun:sqlite`) |
| リンター       | Biome                 |

---

## 必要パッケージのインストール

Bunが必須です。Bunが入っているならこのリポジトリのディレクトリで次のコマンドを実行。

```bash
bun i
```

## Development 開発用実行

初回の実行ならDBのマイグレーション適用と初期データの挿入を行う。

```bash
bunx drizzle-kit migrate #DB構造の適用
bun ./src/db/seeds.ts #初期データの挿入
```

開発用に実行するなら

## 起動方法

```bash
bun dev
```

### Docker/Podman で起動する

`docker-compose.yml` で backend のみ起動します。フロントエンドと nginx は別リポジトリ giracle-frontend-solid 側の `compose.yaml` で起動し、こちらの backend と external ネットワーク `giracle-network` を共有します。

- 先にこのリポジトリで backend を起動して `giracle-network` を作成し、その後に giracle-frontend-solid 側で `docker compose up -d --build` を実行してください
- 公開ポートは giracle-frontend-solid 側の `.env` の `NGINX_PORT` で変更できます（既定 80）

```bash
docker compose up -d --build   # Podman の場合は podman compose up -d --build
```

- `.env` は任意ですが、本番では `RATE_LIMIT_ENABLED=true` を入れてください（未設定だとレート制限が無効で、ログインへの総当たりが無防備になります。`TRUST_PROXY=true` は compose 側で設定済みです）。VAPID 鍵は任意で、未設定なら Web Push が無効化されます
- 同一オリジン（nginx 経由）でフロントと API を配信する構成のため、`CORS_ORIGIN` は不要です
- DB とアップロードファイルは名前付きボリューム `giracle-db` / `giracle-storage` に保存されます（バックアップ対象。`docker compose down -v` で消えます）
- backend の 3000 番はデバッグ用に `127.0.0.1` 限定で公開しています。`TRUST_PROXY` を有効にする前提のため、外部から直接到達できる形にはしないでください
- nginx は 80 番平文のみです。インターネットに公開する場合は手前に TLS 終端（TLS 終端用リバースプロキシ等）を置き、80 番を直接公開しないでください（セッショントークンが平文で流れます）。LAN 内での運用に限定するのが基本です

更新は各リポジトリで `docker compose up -d --build` を再実行します（backend が再作成されても nginx は名前を再解決します）。

---


## ディレクトリ構成

```
giracle-backend/
├── src/
│   ├── index.ts              # エントリーポイント・サーバー起動
│   ├── init.ts               # 起動時初期処理 (STORAGE作成 / シード / Web Push / ServerConfig読み込み)
│   ├── ws.ts                 # WebSocket ハンドラ (ユーザー用)
│   ├── ws.ext.ts             # WebSocket ハンドラ (Bot用 /ext/ws)
│   ├── Middlewares.ts        # ミドルウェア定義
│   ├── Utils/                # 共通ユーティリティ
│   ├── db/                   # DB接続・スキーマ・シード (Drizzle)
│   │   ├── index.ts          # bun:sqlite + drizzle() インスタンス
│   │   ├── schema.ts         # テーブル定義 + relations + 型export
│   │   └── seeds.ts          # 初期データ投入
│   └── components/           # 機能モジュール
│       ├── Bot/
│       │   ├── bot.module.ts
│       │   └── bot.service.ts
│       ├── Channel/
│       │   ├── channel.module.ts   # ルーティング
│       │   └── channel.service.ts  # ビジネスロジック
│       ├── Ext/
│       │   └── ext.module.ts       # Bot用API (/ext)
│       ├── Message/
│       │   ├── message.module.ts
│       │   └── message.service.ts
│       ├── Notification/
│       │   ├── notification.module.ts
│       │   ├── notification.service.ts
│       │   └── types.ts
│       ├── Role/
│       │   ├── role.module.ts
│       │   └── role.service.ts
│       ├── Server/
│       │   ├── server.module.ts
│       │   └── server.service.ts
│       └── User/
│           ├── user.module.ts
│           └── user.service.ts
├── drizzle.config.ts         # drizzle-kit 設定
├── drizzle/                  # マイグレーションSQL (drizzle-kit generate の出力)
└── STORAGE/                  # アップロードファイル保存先
    ├── file/
    ├── icon/
    ├── banner/
    └── custom-emoji/
```

---

## モジュール構成

各コンポーネントは `*.module.ts`（ルーティング）と `*.service.ts`（ビジネスロジック）のペアで構成される。

### User モジュール (`/user`)

認証不要のルートと認証済みルートが混在する。

| メソッド | パス                        | 認証 | 権限         | 概要                                                                                                                                                                                                                                    |
| -------- | --------------------------- | ---- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PUT      | `/user/sign-up`             | ❌   | -            | ユーザー登録（サーバー設定 `RegisterAvailable` が false のときは 400 `User registration is disabled`）                                                                                                                                  |
| POST     | `/user/sign-in`             | ❌   | -            | サインイン（Cookie にトークンをセット）                                                                                                                                                                                                 |
| POST     | `/user/sign-out`            | ✅   | -            | サインアウト（Cookie 削除）                                                                                                                                                                                                             |
| GET      | `/user/verify-token`        | ✅   | -            | トークン有効性確認                                                                                                                                                                                                                      |
| GET      | `/user/get-online`          | ✅   | -            | オンラインユーザー一覧取得                                                                                                                                                                                                              |
| GET      | `/user/info/:id`            | ✅   | -            | ユーザー情報取得                                                                                                                                                                                                                        |
| GET      | `/user/list`                | ✅   | -            | ユーザー一覧取得（`length`（既定30・最大50）/ `cursorUserId` によるカーソルページネーション対応。`username`（前方一致）・`joinedChannel`（参加チャンネルでの絞り込み。空文字でいずれかのチャンネル参加者）対応。SYSTEM ユーザーは除外） |
| GET      | `/user/icon/:userId`        | ✅   | -            | アイコン画像取得                                                                                                                                                                                                                        |
| GET      | `/user/banner/:userId`      | ✅   | -            | バナー画像取得                                                                                                                                                                                                                          |
| POST     | `/user/change-icon`         | ✅   | -            | アイコン変更                                                                                                                                                                                                                            |
| POST     | `/user/change-banner`       | ✅   | -            | バナー変更                                                                                                                                                                                                                              |
| POST     | `/user/change-password`     | ✅   | -            | パスワード変更                                                                                                                                                                                                                          |
| POST     | `/user/profile-update`      | ✅   | -            | プロフィール更新（WS通知: `user::ProfileUpdate`）                                                                                                                                                                                       |
| GET      | `/user/session`             | ✅   | -            | セッション一覧取得                                                                                                                                                                                                                      |
| POST     | `/user/change-session-name` | ✅   | -            | セッション名変更                                                                                                                                                                                                                        |
| DELETE   | `/user/session`             | ✅   | -            | セッション削除                                                                                                                                                                                                                          |
| POST     | `/user/ban`                 | ✅   | `manageUser` | ユーザー BAN（WS通知: `user::ProfileUpdate`）                                                                                                                                                                                           |
| POST     | `/user/unban`               | ✅   | `manageUser` | ユーザー BAN 解除（WS通知: `user::ProfileUpdate`）                                                                                                                                                                                      |
| DELETE   | `/user`                     | ✅   | `manageUser` | ユーザー削除（論理削除。メッセージ等のデータは残る。WS通知: `user::Deleted`）                                                                                                                                                           |

---

### Channel モジュール (`/channel`)

| メソッド | パス                              | 認証 | 権限            | 概要                                                                                                 |
| -------- | --------------------------------- | ---- | --------------- | ---------------------------------------------------------------------------------------------------- |
| POST     | `/channel/join`                   | ✅   | -               | チャンネル参加（WS通知: `channel::Join`）                                                            |
| POST     | `/channel/leave`                  | ✅   | -               | チャンネル退出（WS通知: `channel::Left`）                                                            |
| GET      | `/channel/get-info/:channelId`    | ✅   | -               | チャンネル情報取得                                                                                   |
| GET      | `/channel/list`                   | ✅   | -               | チャンネル一覧取得                                                                                   |
| POST     | `/channel/get-history/:channelId` | ✅   | -               | メッセージ履歴取得（ページネーション対応）                                                           |
| GET      | `/channel/search`                 | ✅   | -               | チャンネル検索（`query` は大小を区別しない前方一致。`cursorChannelId` で継続取得。名前順で最大50件） |
| POST     | `/channel/invite`                 | ✅   | `manageChannel` | ユーザーをチャンネルへ招待（WS通知: `channel::Join`）                                                |
| POST     | `/channel/kick`                   | ✅   | `manageChannel` | ユーザーをチャンネルからキック（WS通知: `channel::Left`）                                            |
| POST     | `/channel/update`                 | ✅   | `manageChannel` | チャンネル情報更新（WS通知: `channel::UpdateChannel`）                                               |
| PUT      | `/channel/create`                 | ✅   | `manageChannel` | チャンネル作成                                                                                       |
| DELETE   | `/channel/delete`                 | ✅   | `manageChannel` | チャンネル削除                                                                                       |

---

### Message モジュール (`/message`)

| メソッド | パス                             | 認証 | 権限 | 概要                                                                  |
| -------- | -------------------------------- | ---- | ---- | --------------------------------------------------------------------- |
| GET      | `/message/:messageId`            | ✅   | -    | メッセージ単体取得                                                    |
| GET      | `/message/get-new`               | ✅   | -    | 新着メッセージ確認                                                    |
| GET      | `/message/read-time/get`         | ✅   | -    | 既読時刻取得                                                          |
| POST     | `/message/read-time/update`      | ✅   | -    | 既読時刻更新（WS通知: `message::ReadTimeUpdated`）                    |
| GET      | `/message/search`                | ✅   | -    | メッセージ検索                                                        |
| POST     | `/message/file/upload`           | ✅   | -    | ファイルアップロード（チャンネル参加を確認）                          |
| GET      | `/message/file/:fileId`          | ✅   | -    | ファイル取得（キャッシュ: 1週間、チャンネル閲覧権限を確認）           |
| DELETE   | `/message/delete`                | ✅   | -    | メッセージ削除（WS通知: `message::MessageDeleted`）                   |
| GET      | `/message/inbox`                 | ✅   | -    | 通知（inbox）一覧取得                                                 |
| POST     | `/message/inbox/read`            | ✅   | -    | 通知を既読（WS通知: `inbox::Deleted`）                                |
| POST     | `/message/inbox/clear`           | ✅   | -    | 全通知を既読（WS通知: `inbox::Clear`）                                |
| POST     | `/message/emoji-reaction`        | ✅   | -    | 絵文字リアクション追加（WS通知: `message::AddReaction`）              |
| GET      | `/message/who-reacted`           | ✅   | -    | リアクションしたユーザー取得                                          |
| DELETE   | `/message/delete-emoji-reaction` | ✅   | -    | 絵文字リアクション削除（WS通知: `message::DeleteReaction`）           |
| POST     | `/message/send`                  | ✅   | -    | メッセージ送信（WS通知: `message::SendMessage`、URLプレビュー生成）   |
| POST     | `/message/edit`                  | ✅   | -    | メッセージ編集（WS通知: `message::UpdateMessage`、URLプレビュー更新） |
| POST     | `/message/pin`                   | ✅   | -    | メッセージをピン留め（WS通知: `message::Pinned`）                     |
| DELETE   | `/message/pin`                   | ✅   | -    | ピン留めを解除（WS通知: `message::Unpinned`）                         |
| GET      | `/message/pin`                   | ✅   | -    | チャンネルのピン留め一覧（messageIdカーソル、ピン留め順）            |

---

### Role モジュール (`/role`)

| メソッド | パス            | 認証 | 権限         | 概要                                               |
| -------- | --------------- | ---- | ------------ | -------------------------------------------------- |
| GET      | `/role/search`  | ✅   | -            | ロール検索                                         |
| GET      | `/role/list`    | ✅   | -            | ロール一覧取得                                     |
| GET      | `/role/:roleId` | ✅   | -            | ロール情報取得                                     |
| PUT      | `/role/create`  | ✅   | `manageRole` | ロール作成（WS通知: `role::Created`）              |
| POST     | `/role/update`  | ✅   | `manageRole` | ロール更新（WS通知: `role::Updated`）              |
| POST     | `/role/link`    | ✅   | `manageRole` | ユーザーへロール付与（WS通知: `role::Linked`）     |
| POST     | `/role/unlink`  | ✅   | `manageRole` | ユーザーからロール剥奪（WS通知: `role::Unlinked`） |
| DELETE   | `/role/delete`  | ✅   | `manageRole` | ロール削除（WS通知: `role::Deleted`）              |

---

### Server モジュール (`/server`)

| メソッド | パス                          | 認証 | 権限           | 概要                                                                                                                    |
| -------- | ----------------------------- | ---- | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| GET      | `/server/config`              | ❌   | -              | サーバー設定取得                                                                                                        |
| GET      | `/server/banner`              | ❌   | -              | サーバーバナー画像取得                                                                                                  |
| GET      | `/server/custom-emoji`        | ✅   | -              | カスタム絵文字一覧取得                                                                                                  |
| GET      | `/server/custom-emoji/:code`  | ✅   | -              | カスタム絵文字取得（キャッシュ: 3日）                                                                                   |
| GET      | `/server/get-invite`          | ✅   | `manageServer` | 招待コード一覧取得                                                                                                      |
| PUT      | `/server/create-invite`       | ✅   | `manageServer` | 招待コード作成                                                                                                          |
| DELETE   | `/server/delete-invite`       | ✅   | `manageServer` | 招待コード削除                                                                                                          |
| POST     | `/server/change-info`         | ✅   | `manageServer` | サーバー基本情報変更（WS通知: `server::ConfigUpdate`）                                                                  |
| POST     | `/server/change-config`       | ✅   | `manageServer` | サーバー設定変更（WS通知: `server::ConfigUpdate`）。`BotEnabled` を `false` にすると接続中の Bot の WS も切断される     |
| POST     | `/server/change-banner`       | ✅   | `manageServer` | バナー画像変更                                                                                                          |
| PUT      | `/server/custom-emoji/upload` | ✅   | `manageEmoji`  | カスタム絵文字追加（WS通知: `server::CustomEmojiUploaded`）                                                             |
| DELETE   | `/server/custom-emoji/delete` | ✅   | `manageEmoji`  | カスタム絵文字削除（WS通知: `server::CustomEmojiDeleted`）                                                              |
| GET      | `/server/storage-usage`       | ✅   | `manageServer` | ストレージ使用量取得                                                                                                    |
| GET      | `/server/log`                 | ✅   | `manageServer` | リクエストログ取得（`targetDate` 必須。`cursorLogId` で継続取得。カーソルが対象日の範囲外の場合は 400）                 |
| GET      | `/server/log-group`           | ✅   | `manageServer` | リクエストログの日別集計取得（`type` / `userId` / `cursorLogDate` で絞り込み、`includeFirstLogs` で対象日のログを同梱） |

---

### Notification モジュール (`/notification`)

| メソッド | パス                              | 認証 | 権限 | 概要                                                    |
| -------- | --------------------------------- | ---- | ---- | ------------------------------------------------------- |
| GET      | `/notification/vapid-public-key`  | ❌   | -    | Web Push 用 VAPID 公開鍵取得（未設定時は 503）          |
| GET      | `/notification/config`            | ✅   | -    | 自分の通知設定取得                                      |
| POST     | `/notification/config`            | ✅   | -    | 自分の通知設定更新（enabled / mode）                    |
| POST     | `/notification/device/register`   | ✅   | -    | プッシュ通知端末の登録（platform: web / android / ios） |
| POST     | `/notification/device/unregister` | ✅   | -    | プッシュ通知端末の解除                                  |
| GET      | `/notification/muted-channels`    | ✅   | -    | ミュート中チャンネル一覧取得                            |
| POST     | `/notification/mute-channel`      | ✅   | -    | チャンネルをミュート                                    |
| POST     | `/notification/unmute-channel`    | ✅   | -    | チャンネルのミュート解除                                |

---

### Bot モジュール (`/bot`)

Bot はユーザーとして作成され、`BOT` ロールが付与される（既定ロールのため手動リンク不可）。
作成直後は未承認 (`isApproved=false`) で、`POST /server/bot/set-approve`（`manageServer`）で承認されるまで Bot API は使えない。

| メソッド | パス                 | 認証 | 権限           | 概要                                                                        |
| -------- | -------------------- | ---- | -------------- | --------------------------------------------------------------------------- |
| PUT      | `/bot`               | ✅   | -              | Bot 作成（名前は 32 文字まで。重複時は 400）                                |
| DELETE   | `/bot`               | ✅   | -              | 自分の Bot 削除（接続中の WS も切断）                                       |
| GET      | `/bot/list`          | ✅   | -              | 自分が作成した Bot 一覧（`query` で名前前方一致、`cursorBotId` で継続取得） |
| POST     | `/bot`               | ✅   | -              | 自分の Bot のユーザー情報更新（改名すると承認が取り消され WS も切断）       |
| POST     | `/bot/change-icon`   | ✅   | -              | 自分の Bot のアイコン変更（`botId` + `icon`）                               |
| GET      | `/bot/:remoteUserId` | ✅   | -              | Bot 管理情報取得（承認状態・作成者。`tokenCode` は含まない）                |
| GET      | `/bot/all`           | ✅   | `manageServer` | 全 Bot 一覧（新しい順。`query` / `cursorBotId`）                            |

---

### Ext モジュール (`/ext`)

外部アプリが Bot として操作するための API。認証は Cookie ではなく `Authorization` ヘッダに `tokenCode` を載せる。
`BotEnabled=false` のときは全て 400、未承認・作成者の BAN/削除時は 401 を返す。

| メソッド | パス                  | 認証      | 概要                                                            |
| -------- | --------------------- | --------- | --------------------------------------------------------------- |
| POST     | `/ext/message/send`   | Bot token | Bot としてメッセージ送信（WS 通知・Inbox 追加も通常送信と同じ） |
| POST     | `/ext/message/edit`   | Bot token | Bot 名義のメッセージ編集                                        |
| DELETE   | `/ext/message/delete` | Bot token | Bot 名義のメッセージ削除                                        |
| GET      | `/ext/user/:userId`   | Bot token | ユーザー情報取得                                                |
| WS       | `/ext/ws`             | Bot token | Bot 用 WebSocket（下記）                                        |

---

## WebSocket (`/ws`)

接続時に Cookie または `?token` クエリパラメータでトークン認証。

### 接続時の購読チャンネル

| WS チャンネル               | 対象                                                               |
| --------------------------- | ------------------------------------------------------------------ |
| `GLOBAL`                    | 全ユーザー共通イベント                                             |
| `user::{userId}`            | 該当ユーザー向けイベント                                           |
| `channel::{channelId}`      | 参加済みチャンネルのイベント                                       |
| `bot::channel::{channelId}` | Bot 用（`/ext/ws` のみ）。Bot 自身が閲覧できるチャンネルのイベント |

Cookie 認証のため `Origin` ヘッダが必須。`CORS_ORIGIN` 設定時はその一覧に一致する Origin のみ接続できる（未設定時は Origin の一致検査を行わない）。

### クライアント → サーバー シグナル

| signal | 概要                      |
| ------ | ------------------------- |
| `ping` | 疎通確認（`pong` を返す） |

### サーバー → クライアント シグナル一覧

| signal                        | 説明                               |
| ----------------------------- | ---------------------------------- |
| `user::Connected`             | ユーザー接続                       |
| `user::Disconnected`          | ユーザー切断                       |
| `user::ProfileUpdate`         | プロフィール更新 / BAN 状態変化    |
| `user::Deleted`               | ユーザー削除                       |
| `channel::Join`               | チャンネル参加                     |
| `channel::Left`               | チャンネル退出                     |
| `channel::UpdateChannel`      | チャンネル情報更新                 |
| `channel::Deleted`            | チャンネル削除                     |
| `message::SendMessage`        | 新規メッセージ                     |
| `message::UpdateMessage`      | メッセージ編集 / URLプレビュー更新 |
| `message::MessageDeleted`     | メッセージ削除                     |
| `message::ReadTimeUpdated`    | 既読時刻更新                       |
| `message::Pinned`             | ピン留め                           |
| `message::Unpinned`           | ピン解除                           |
| `message::AddReaction`        | リアクション追加                   |
| `message::DeleteReaction`     | リアクション削除                   |
| `inbox::Added`                | 通知追加（mention / reply）        |
| `inbox::Deleted`              | 通知既読                           |
| `inbox::Clear`                | 全通知クリア                       |
| `role::Created`               | ロール作成                         |
| `role::Updated`               | ロール更新                         |
| `role::Deleted`               | ロール削除                         |
| `role::Linked`                | ロール付与                         |
| `role::Unlinked`              | ロール剥奪                         |
| `server::ConfigUpdate`        | サーバー設定更新                   |
| `server::CustomEmojiUploaded` | カスタム絵文字追加                 |
| `server::CustomEmojiDeleted`  | カスタム絵文字削除                 |

---

## WebSocket (`/ext/ws`)

Bot 用 WebSocket。認証は `Authorization` ヘッダの `tokenCode`（Cookie は使わない）。
`BotEnabled=false`・未承認・作成者の BAN/削除時は接続できない。
接続時に `user::{botUserId}` と、Bot 自身が閲覧できる各チャンネルの `bot::channel::{channelId}` を購読する。

| signal                                             | 方向 | 説明                                 |
| -------------------------------------------------- | ---- | ------------------------------------ |
| `ping`                                             | 送信 | 疎通確認（`pong` を返す）            |
| `ERROR`                                            | 受信 | 接続拒否・切断理由（`data` に文言）  |
| `user::Connected` / `user::Disconnected`           | 受信 | Bot ユーザーの接続状態               |
| `message::SendMessage` / `message::UpdateMessage`  | 受信 | Bot が見られるチャンネルのメッセージ |
| `inbox::Added` / `inbox::Deleted` / `inbox::Clear` | 受信 | Bot 宛の通知                         |

---

## ミドルウェア

`src/Middlewares.ts` に Elysia プラグインとして定義。

| 名前                | 概要                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `CheckToken`        | Cookie の `token` を検証し `_userId` をコンテキストへ注入。トークンキャッシュ（5分）で DB 負荷軽減                              |
| `CheckRoleTerm`     | ルート定義時の `checkRoleTerm` オプションに指定したロール権限を `beforeHandle` で確認                                           |
| `RateLimiter`       | 未認証は接続元 IP（既定 `server.requestIP()`、`TRUST_PROXY=true` で `X-Real-IP`）ベース、認証済みはトークンベースでリクエスト数を制限。超過で 429。環境変数で閾値設定可 |
| `UrlPreviewControl` | メッセージ送信・編集後に URL を抽出し OGP 情報を DB 保存（1 メッセージ最大 10 件）。Twitter/X は fxTwitter へ変換。`bindUrlPreview: true` で有効化 |

### 権限（`checkRoleTerm`）の種類

| 権限名          | 対象操作                                 |
| --------------- | ---------------------------------------- |
| `manageServer`  | サーバー設定・招待コード・ストレージ管理 |
| `manageChannel` | チャンネル作成・更新・削除・招待・キック |
| `manageRole`    | ロール作成・更新・削除・付与・剥奪       |
| `manageUser`    | ユーザー BAN / BAN 解除                  |
| `manageEmoji`   | カスタム絵文字追加・削除                 |

> `manageServer` 権限を持つロールはすべての権限チェックを通過する。

---

## ユーティリティ (`src/Utils/`)

各ファイルは `src/Util.ts` の `Util` namespace 経由で参照する（`import { Util } from "../../Util"` → `Util.xxx(...)`）。個々のファイルへの直接 import は行わない。

| ファイル                    | `Util.` プロパティ名     | 概要                                                                                               |
| --------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------- |
| `SendSystemMessage.ts`      | `sendSystemMessage`      | システムメッセージ送信（WELCOME / CHANNEL_JOIN / CHANNEL_LEFT / CHANNEL_INVITED / CHANNEL_KICKED） |
| `SendPushNotification.ts`   | `sendPushNotification`   | Web Push 送信（VAPID 初期化・端末別送信・無効端末の自動削除）                                      |
| `CalculateReactionTotal.ts` | `calculateReactionTotal` | リアクション集計                                                                                   |
| `CalculateRoleLevel.ts`     | `calculateRoleLevel`     | ロールレベル計算                                                                                   |
| `CheckChannelVisibility.ts` | `checkChannelVisibility` | チャンネル閲覧権限チェック                                                                         |
| `CompareRoleLevelToRole.ts` | `compareRoleLevelToRole` | ロールレベル比較                                                                                   |
| `GetUserViewableChannel.ts` | `getUserViewableChannel` | ユーザーが閲覧可能なチャンネル一覧取得                                                             |
| `getUsersRoleLevel.ts`      | `getUsersRoleLevel`      | ユーザーのロールレベル取得                                                                         |

新しい Utils ファイルを追加した場合は `src/Util.ts` に import と namespace export を追記する。

---

## 環境変数

| 変数名                          | デフォルト                 | 概要                                                                                                                                                       |
| ------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | `file:./dev.db`            | ローカル SQLite ファイルパス(`file:` プレフィックス付き。`bun:sqlite` 採用のためリモート libsql 接続は不可)                                                |
| `CORS_ORIGIN`                   | -                          | CORS 許可オリジン                                                                                                                                          |
| `RATE_LIMIT_ENABLED`            | -                          | `"true"` でレート制限有効化                                                                                                                                |
| `RATE_LIMIT_ANONYMOUS_COUNT`    | `25`                       | 未認証の制限リクエスト数                                                                                                                                   |
| `RATE_LIMIT_ANONYMOUS_TIMEOUT`  | `60`                       | 未認証のウィンドウ幅（秒）                                                                                                                                 |
| `RATE_LIMIT_AUTHORIZED_COUNT`   | `200`                      | 認証済みの制限リクエスト数                                                                                                                                 |
| `RATE_LIMIT_AUTHORIZED_TIMEOUT` | `60`                       | 認証済みのウィンドウ幅（秒）                                                                                                                               |
| `TRUST_PROXY`                   | -                          | `"true"` で `X-Real-IP` を信頼する（nginx が `$remote_addr` で上書き）。backend に直接到達できないリバースプロキシ背後でのみ有効化                            |
| `BOT_RATE_LIMIT_ENABLED`        | -                          | `"true"` で Bot のレート制限有効化                                                                                                                         |
| `BOT_RATE_LIMIT_COUNT`          | `15`                       | Bot(`/ext/*`)の制限リクエスト数(Bot単位)                                                                                                                   |
| `BOT_RATE_LIMIT_TIMEOUT`        | `5`                        | Botのウィンドウ幅（秒）                                                                                                                                    |
| `VAPID_PUBLIC_KEY`              | -                          | Web Push 用 VAPID 公開鍵                                                                                                                                   |
| `VAPID_PRIVATE_KEY`             | -                          | Web Push 用 VAPID 秘密鍵                                                                                                                                   |
| `VAPID_SUBJECT`                 | `mailto:admin@example.com` | Web Push の subject (mailto: または https:)主目的はPush Service (FCM / Mozilla autopush / Apple push) の運営者がアプリサーバ運営者に連絡を取るための連絡先 |

### プッシュ通知 (Web Push) セットアップ

現状は Web のみ対応。Android(Flutter) / iOS(Swift) は将来対応予定。

1. VAPID キーを生成

   ```bash
   bunx web-push generate-vapid-keys
   ```

2. 出力を `.env` の `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` に設定

`VAPID_*` 未設定でもサーバーは起動するが、Web プッシュは無効化 (`/notification/vapid-public-key` が 503)。

---

## このプロジェクトを扱う人への注意点

### セキュリティ・本番運用

- **HTTPS 必須。** 認証トークンは Cookie（`httpOnly`）で扱う。TLS 終端の背後でのみ運用すること。平文 HTTP ではトークンが盗聴される。
- **セッショントークンは DB に SHA-256 ハッシュだけを保存する。** 生の値はクライアントの Cookie にしか存在しないため、DB が漏れてもセッションを再利用できない。全セッションの失効は `Token` テーブルの行削除で行う。
- **`CORS_ORIGIN` を必ず設定する。** 未設定だとオリジン制限が効かず、Cookie 認証と組み合わさると危険。本番では信頼するフロントエンドのオリジンを明示する。
- **レート制限はデフォルト無効。** `RATE_LIMIT_ENABLED=true` にしない限りログインの総当たりに無防備。本番では有効化する。
- **Botエンドポイント(`/ext/*`)のレート制限は`/ext`モジュール側の`BotRateLimiter`で、`BOT_RATE_LIMIT_ENABLED=true`のときだけ有効。** Botトークンごとに独立したバケットで数え、超過時は429のみ（トークン無効化・IPブロックはしない）。Bot用WebSocket(`/ext/ws`)も同じバケットをハンドラ内で消費する（超過時はERRORを送って切断）。`/ext`は共通`RateLimiter`より先に登録してあるため、共通側のIP制限・IPブロックはかからない（トークンが不正なリクエストも同様。認証で401になるだけで回数制限はない）。
- **未認証リクエストの IP 判定は既定で接続元ソケットの IP（`server.requestIP()`）。** `TRUST_PROXY=true` のときは nginx が設定する `X-Real-IP` を採用する（nginx は `$remote_addr` で必ず上書きするため、nginx 経由のリクエストでは偽装できない）。ただし backend に直接到達できる構成ではヘッダを自由に付けられる。`TRUST_PROXY` は backend を nginx からのみ到達可能にした構成でのみ有効化し、ホスト側のポート公開は `127.0.0.1` に限定すること。
- **パスワードの最小長は 4 文字と緩い。** 必要なら運用ポリシーやフロント側のバリデーションで補う。
- **URL プレビュー・サムネイルの取得は `src/Utils/FetchSafe.ts` に集約し、SSRF 対策を行う。** `http` / `https` 以外とユーザー情報付き URL を除外、生 IP 指定を除外、DNS 解決後の全アドレスが公開 IP であることを確認（内部 IP が 1 つでもあれば拒否）、解決先 IP に固定して接続（`Host` / TLS `servername` は元ホスト名）する。リダイレクトは自動追従せず hop ごとに再検証し、上限 3 hop・1 hop 5 秒・DNS 3 秒で打ち切る。
- **上記は完全な対策ではない。** TLS 終端側の検証や DNS の TTL 次第ではすり抜け得るため、内部ネットワークからの到達性が問題になる場合はプロキシ分離などの追加対策を検討すること。

### インフラ・データ

- **DB は SQLite (libsql)。** 高い同時書き込みには不向き。`dev.db`（`DATABASE_URL`）の定期バックアップ手順を用意すること。
- **`DATABASE_URL` は本番で明示指定する。** 未設定時は `file:./dev.db` にフォールバックする。
- **`STORAGE/` はユーザーがアップロードした画像・ファイルの実体。** ディレクトリ権限を絞り、バックアップ対象に含める。Web から直接配信できる場所には置かない。

### 開発・セットアップ

- **初回セットアップの順序を守る。** `bunx drizzle-kit migrate` → `bun ./src/db/seeds.ts` の順で実行する。シードで `ServerConfig` と `HOST` / `MEMBER` ロールが作られる。これらの投入前はサーバーが正常に動作しない。
- **最初に登録したユーザーが `HOST`（全権限）になる。** セットアップ直後の初回登録は必ず管理者本人が行うこと。`RegisterAvailable` の判定はこの例外より先に行われるため、登録を無効化した状態ではユーザーが 1 人もいなくても登録できない。
- **モジュールは `*.module.ts`（ルーティング＋バリデーション）と `*.service.ts`（ロジック）のペアで構成される。** 認証は `Middleware.CheckToken`、権限チェックはルート定義の `checkRoleTerm` オプションで付与する。
- **管理系ルートを追加するときは `checkRoleTerm` の付け忘れに注意する。** 指定しないと「認証さえ通れば誰でも実行可能」になる。
