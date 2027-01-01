# AGENTS.md — 開発エージェント向けガイド

Giracle（セルフホスト型チャットサービス）のバックエンド。プロジェクト概要・エンドポイント一覧・WS シグナル一覧・環境変数は [README.md](README.md) を参照。このファイルは **コードを書く際に必要なコンテキスト**（アーキテクチャの約束事・落とし穴）をまとめる。

## コマンド

```bash
bun i                      # 依存インストール（Bun 必須。npm/yarn は使わない）
bun run db:generate        # schema.ts 変更時にマイグレーションSQLを drizzle/ へ生成
bun run db:migrate         # マイグレーションを DB へ適用（初回セットアップ必須）
bun run db:seed            # シード投入（ServerConfig と HOST/MEMBER ロール。初回必須）
bun dev                    # 開発サーバー起動（--watch 付き、ポート 3000 固定）
NODE_ENV=test bun test     # テスト実行（後述。dev.db ではなく test.db を使う）
bunx biome check --write . # リント＋フォーマット（CI 相当のチェック）
```

- `db:*` は package.json の scripts（中身は `drizzle-kit generate` / `bun ./src/db/migrate.ts` / `bun ./src/db/seeds.ts`）。`db:migrate` は [src/db/migrate.ts](src/db/migrate.ts) で drizzle-orm の migrator を直接叩く（drizzle-kit migrate はエラー詳細を表示せず exit 1 するため）。`bun run db:baseline` は Prisma 時代の既存 DB に Drizzle を後付けする初回専用スクリプト（[src/db/baseline.ts](src/db/baseline.ts)）で、新規環境では使わない。Prisma 時代のスキーマと一致する `0014` までを適用済みとして記録し、それ以降は `db:migrate` に任せる。
- `npm test` に相当する package.json の `test` スクリプトは未設定（`exit 1` を返すダミー）。テストは必ず `bun test` を直接叩く。
- Swagger 定義は各ルートの `detail`（tags / description）から生成される。

### テスト

[test/](test/) に `bun:test` ベースの結合テストがある。`src/index.ts` の `app` を直接 `app.handle()` する形式で、HTTP サーバーは立てない。

- **必ず `NODE_ENV=test` を付けて実行する。** Bun が `.env.test` を読み込み `DATABASE_URL` が `file:./test.db` に切り替わる。付け忘れると開発用の `dev.db` が全削除される。
- [test/util.ts](test/util.ts) の `INIT()` が全テスト共通の前処理（migrate → 全テーブル削除 → seeds 投入 → `TESTUSER` / `TESTUSER2` とトークン作成）。各テストファイルの `beforeAll` で呼ぶ。多重呼び出しはフラグで抑止される。
- リクエストは `FETCH({ path, method, body })` ヘルパー経由（内部で `app.handle(new Request(...))`）。デフォルトで `TESTUSER` の Cookie が付く。`useSecondaryUser: true` で `TESTUSER2`、`excludeCredential: true` で未認証リクエストになる。
- `NODE_ENV=test` のとき index.ts の `.onError()` はエラーログを抑制する。
- 機能を追加したら対応するテストファイルに追記する。

## アーキテクチャの約束事

### db クライアントは src/index.ts からの import 一択

`db` インスタンスは [src/db/index.ts](src/db/index.ts) で `bun:sqlite` + `drizzle-orm/bun-sqlite` を使い生成され、[src/index.ts](src/index.ts) から re-export される。各 module / service / Utils は `import { db } from "../.."` のように **index.ts から相対 import** する（循環 import に見えるが意図された構成）。新しいインスタンスを作らないこと。

- 接続直後に `PRAGMA foreign_keys = ON;`（onDelete: cascade の動作に必須）と `PRAGMA journal_mode = WAL;` を実行している。
- DB のパスは環境変数 `DATABASE_URL`（`file:` プレフィックスは除去される。既定は `./dev.db`）。
- テーブル定義・relations・型 export は [src/db/schema.ts](src/db/schema.ts) にまとめてある。relational query (`db.query.<table>.findFirst/findMany`) を使うため `drizzle(sqlite, { schema })` で初期化されている。
- `db.query.*.findFirst` は該当なしで `undefined` を返す（Prisma の `null` とは異なるので `!== undefined` で判定する）。`update`/`delete` は対象0件でも例外を投げない（事前 `findFirst` か `.returning()` の行数で判定する）。

### モジュール構成: module（ルーティング）+ service（ロジック）

機能追加は `src/components/<Name>/` に以下のペアで作り、[src/index.ts](src/index.ts) の `app` に `.use()` で登録する。

- **`<name>.module.ts`** — `new Elysia({ prefix: "/<name>" })`。ルート定義・`t.Object` によるバリデーション・`response` スキーマ（成功/エラーの status ごとに定義。エラーは `t.Literal("...")` で文言まで固定）・Swagger 用 `detail` を持つ。レスポンス形式は `{ message: string, data?: ... }` が慣習。
- **`<name>.service.ts`** — `export namespace Service<Name> { ... }` にビジネスロジックを置く。エラーは Elysia の `throw status(4xx, "メッセージ")` で投げる。**service で投げる status とメッセージは module 側の `response` スキーマと一致させる**（ずれるとバリデーションエラーになる）。

グローバルエラーハンドラは index.ts の `.onError()`。`NODE_ENV=test` のときはエラーログを抑制する分岐がある。

### Query層: テーブル単位のDBアクセス（src/queries/）

テーブル操作は [src/queries/](src/queries/) に **1テーブル = 1ファイル**で集約する。module / service / Utils から `db` を直接操作せず、対応する Query 層を呼ぶ。未移行の箇所には `//TODO: <table>用のQuery層を作ったときに置き換える` を付ける（付け忘れると未移行として見えなくなる）。

- ファイル名 `<table>.query.ts`、`export namespace Query<TablePascal> { ... }`（例: [user.query.ts](src/queries/user.query.ts) の `QueryUser`）。
- 引数は単一の `query` オブジェクト（`QueryUser.getSingle({ userId })`）。`db` は `import { db } from ".."`、操作するテーブルの schema も同ファイルで import する。
- 単体取得は `getSingle`。列を絞る場合は用途名で分ける（`getSingleWithMinimum` = 存在確認・状態判定用の最小列、`getSingleName`、`getCursorUser`）。
- **Query 層の関数は同じ Query 層の別関数を参照しない。** 1関数=1テーブル操作に保ち、複数テーブルにまたがる合成は service / Util 層で行う。複数 Query から共有する WHERE 述語・サブクエリは [src/consts/query.ts](src/consts/query.ts) に置く（例: チャンネル可視判定の `getViewableChannelCondition` / `getViewableChannelIdsSubquery`。[GetUserViewableChannel.ts](src/Utils/GetUserViewableChannel.ts) は `QueryChannel.getAllViewableButOnlyIds` を呼ぶ薄いラッパー）。
- **`db.query.*.findMany` で `getViewableChannelCondition` 等のサブクエリ述語を使うときは、`where: (c) => ...` 形式で `channelColumns: c` を渡す。** `db.query.*.findMany` はテーブルに別名（例: `"channels"`）を自動付与するため、直参照の `channels.id` をサブクエリ内に埋め込むと `"Channel"."id"` と不一致になり SQLite エラーになる。ID 取得だけのようにリレーション展開が不要な場合は `db.select` を使えば別名問題が起きない。
- トランザクション内で使う処理は `fnInTx(tx, query)` 形式（`tx` が第1引数）。ファイル内に `type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];` をローカル定義し、受け取った `tx` だけを操作する（自分では `db.transaction` を張らない）。単一テーブルで完結する複数操作は Query 層内で `db.transaction` を張ってよい（[channelJoinOnDefault.query.ts](src/queries/channelJoinOnDefault.query.ts) の `replaceAll`、[channelViewableRole.query.ts](src/queries/channelViewableRole.query.ts) の `replaceByChannel`）。
- 複数テーブルにまたがる合成は service / Util 側で `db.transaction` を張り、各テーブルの `*InTx` を呼ぶ形にする（[channel.service.ts](src/components/Channel/channel.service.ts) の `Delete`、[message.service.ts](src/components/Message/message.service.ts) の `Delete`、[role.service.ts](src/components/Role/role.service.ts) の `Delete`）。
- 行為者が絡む挿入は引数名を `requestSender` にする（`createdUserId` 等へ詰める）。

### 認証・権限

- 認証必須ルート: module の先頭で `.use(Middleware.CheckToken)`。ハンドラでは `CheckToken: { _userId }` がコンテキストに注入される。トークンは 5 分キャッシュされる（[src/Middlewares.ts](src/Middlewares.ts)）ため、BAN 反映等に最大 5 分の遅延があり得る。
- **セッショントークンは DB に SHA-256 ハッシュ（`Token.tokenHash`）だけを保存する。** 生トークンはクライアントの Cookie にのみ存在するので、Cookie の値をそのまま DB と比較してはいけない（必ず [src/Utils/HashSessionToken.ts](src/Utils/HashSessionToken.ts) を通す）。キャッシュのキーもハッシュ。パスワードと違い乱数なので低速 KDF は使わない。
- 権限チェック: `.use(Middleware.CheckRoleTerm)` を併用し、ルートオプションに `checkRoleTerm: "manageChannel"` のように指定する（macro 実装）。権限は `manageServer` / `manageChannel` / `manageRole` / `manageUser` / `manageEmoji` の 5 種。`manageServer` は全チェックを通過する。
- **管理系ルートに `checkRoleTerm` を付け忘れると「ログイン済みなら誰でも実行可」になる。** 追加時は必ず確認。
- **macro と事前ミドルウェアの併用（二重処理の有無）**: `CheckRoleTerm`（内部で `.use(Middleware.CheckToken)`）や `ExtMiddleware.CheckPermission`（内部で `.use(CheckApiCode)`）のように macro 定義側で事前ミドルウェアを `.use()` していても、各 module 側で `.use(CheckToken).use(CheckRoleTerm)`（または `.use(CheckApiCode).use(CheckPermission)`）と併用して二重処理にはならない。Elysia の同一インスタンス/名前による重複排除に加え、`as: "scoped"` は孫モジュールへ自動伝播しないため。module 側の `.use(CheckToken)` はコンテキスト注入と検証実行に必須で、macro 側の `.use(CheckToken)` は macro 内の型解決に必要。

### WebSocket 通知

リアルタイム通知は Bun の pub/sub を使う。ハンドラのコンテキストにある `server` から publish する:

```ts
server?.publish(
  `channel::${channelId}`, // "GLOBAL" | `user::${userId}` | `channel::${channelId}`
  JSON.stringify({ signal: "message::SendMessage", data: ... }),
);
```

- signal 名は `対象::イベント名`（PascalCase）。新規 signal を追加したら README の一覧に追記する。
- ユーザーの購読チャンネルを増減させるときは [src/Utils/WSUserInstance.ts](src/Utils/WSUserInstance.ts) の `Util.wsUserInstance.subscribe(userId, wsChannel)` / `Util.wsUserInstance.unsubscribe(userId, wsChannel)` を使う。`Util.wsUserInstance.instances`（Map<userId, ws[]>）が複数端末の同時接続を管理している。
- URL プレビューはミドルウェア `UrlPreviewControl` が担当。メッセージ送信/編集ルートにルートオプション `bindUrlPreview: true` を付けると `afterResponse` で OGP 取得 → DB 保存 → `message::UpdateMessage` を publish する。

### 通知（Inbox / Web Push）

- メンション・リプライ時の通知は DB の `Inbox` + WS `inbox::Added` + Web Push（[src/Utils/SendPushNotification.ts](src/Utils/SendPushNotification.ts)）の 3 経路。
- Web Push は VAPID 鍵（環境変数）未設定でも起動する設計。送信前に `isWebPushReady()` で判定する。
- `/notification` モジュール（デバイス登録・通知設定・チャンネルミュート）のエンドポイントは README の一覧に記載済み。リクエスト/レスポンスの詳細は [notification.module.ts](src/components/Notification/notification.module.ts) を読む。

### Utils

横断的な処理は `src/Utils/` に 1 ファイル 1 機能（default export。補助関数のみ named export を併用する場合がある）で置く。

- チャンネルへのアクセス制御を伴う処理では `CheckChannelVisibility` / `GetUserViewableChannel` の再利用を優先する。

呼び出し側は個々のファイルを直接 import せず、[src/Util.ts](src/Util.ts) が re-export する `Util` namespace 経由で参照する（`import { Util } from "../../Util"` → `Util.sendSystemMessage(...)` のように使う）。プロパティ名は camelCase（例: `CheckChannelVisibility` → `Util.checkChannelVisibility`）。**新しい Utils ファイルを追加したら `src/Util.ts` に import + namespace export を追記すること。**

## DB（Drizzle / bun:sqlite）

- スキーマは [src/db/schema.ts](src/db/schema.ts)。
- スキーマ変更フロー: `src/db/schema.ts` 編集 → `bun run db:generate`（[drizzle/](drizzle/) にマイグレーションSQL生成）→ `bun run db:migrate`（DBへ適用）。型は生成物なしで `$inferSelect` / `$inferInsert` から推論する。
  - **`drizzle-kit push` は使わないこと。** 複合主キーを持つテーブル（ChannelJoin 等）で既存インデックスを正しく認識できず `index ... already exists` で失敗するバグが drizzle-kit v0.31.10 にある。generate + migrate は DB の現在状態を pull せず履歴ベースで差分適用するためこの問題を踏まない。
  - **既存テーブルへの列追加に `.default(sql\`...\`)`は使わない。** SQLite の`ALTER TABLE ADD COLUMN`は式デフォルト（括弧式・`CURRENT_*`）を許可しないため、drizzle-kit が生成した SQL の適用が`Cannot add a column with non-constant default`で失敗する（CREATE TABLE では許可されるため新規テーブルなら問題ない）。既存テーブルへ列を足す場合は`.$defaultFn(() => new Date())` を使う。もし生成済みマイグレーションがこの形になってしまったら、手で「ADD COLUMN（デフォルトなし）→ バックフィル UPDATE」に分割して直す（drizzle-orm は INSERT 時に sql デフォルトをクエリ側に埋め込むため DB 側デフォルトは不要）。
- SQLite なので高並列書き込みは不可。ヘビーな書き込みループを追加しない。
- シード（`src/db/seeds.ts`）投入前はサーバーが正常動作しない前提のコードが多い。

## コーディング規約

- リンター/フォーマッターは **Biome**（[biome.json](biome.json)）。ESLint/Prettier は導入しない。
- 定数は [src/Consts.ts](src/Consts.ts)（`NAME_MAX_LENGTH` 等）と [src/consts/consts.ts](src/consts/consts.ts)（`CONSTANT_VARIABLES`）が併存しているため、検索・追加時は両方確認する。
- 型は Drizzle の `$inferSelect` / `$inferInsert` を活用する。
- コメントは日本語。既存コードのコメント密度（処理ブロックごとに短い説明）に合わせる。
- `biome-ignore` を使う場合は既存同様に理由を書く（例: WS インスタンスの `any`）。
- バージョンが新しめな点に注意: **Elysia v1.4**（macro は object 形式、`resolve({ as: "scoped" }, ...)`）、**Drizzle ORM**（`drizzle-orm/bun-sqlite` は同期ドライバ。クエリは thenable なので `await` は可、`db.transaction()` のコールバック内では `await` 不可）。古い API の記憶で書かない。

## 変更時のチェックリスト

1. ルート追加 → `t.Object` バリデーション + `response` スキーマ + `detail` を必ず定義
2. 認証が必要か → `Middleware.CheckToken`、管理操作か → `checkRoleTerm`
3. 状態変化をクライアントへ通知するか → `server?.publish` の WS シグナル追加
4. README のエンドポイント表・WS シグナル表・環境変数表を更新
5. `test/` の対応するテストファイルにケースを追記し、`NODE_ENV=test bun test` を通す
6. `bunx biome check --write .` を通す
