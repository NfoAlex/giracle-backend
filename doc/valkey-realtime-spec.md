# Valkey 併用・WS Pub/Sub 仕様

Giracle バックエンドに Valkey（Redis 互換）を導入し、WS 配信とキャッシュを複数プロセスで共有するための仕様。

- 対象: `src/valkey/`, `src/cache/`, `src/Utils/WSPublish.ts`, `src/ws.ts`, `src/ws.ext.ts`, `src/Middlewares.ts`, `src/index.ts`
- 前提: Bun 1.4.5 の `Bun.redis` を使用する。追加依存は入れない。
- 正は SQLite。Valkey は揮発してよい派生データとメッセージ中継のみを持つ。

---

## 1. 目的

1. 複数インスタンス間で WS シグナルを配信する。
2. presence（接続中ユーザー）とキックを全インスタンスで一貫させる。
3. ホットな読み取りクエリを Valkey に逃がす。
4. レート制限・ブロックIP判定をプロセス間で共有する。

## 2. 非目標

- SQLite の書き込みを Valkey に移さない。
- Valkey を永続ストア・ジョブキュー・Pub/Sub 以外の用途に使わない。
- Query 層にキャッシュ分岐を入れない（同期・1テーブル・Tx 前提を維持する）。
- 既存の `server.publish` の呼び出し箇所を減らすこと自体は目的にしない。全て `Util.wsPublish` 経由に置換する。

---

## 3. 全体構成

```mermaid
flowchart LR
  subgraph Instance_A
    HA[HTTP handler] --> SA[service / Util]
    SA --> CA[CacheX]
    CA -- miss --> QA[QueryX / SQLite]
    WA[WS /ws] --- BA[wsPublish]
    SA --> BA
  end
  subgraph Instance_B
    HB[HTTP handler] --> SB[service / Util]
    SB --> CB[CacheX]
    CB -- miss --> QB[QueryX / SQLite]
    WB[WS /ws] --- BB[wsPublish]
    SB --> BB
  end
  VA[(Valkey)]
  BA <--> VA
  BB <--> VA
  CA <--> VA
  CB <--> VA
```

- 各インスタンスは Valkey に 2 接続持つ。
  - command 接続: GET/SET/DEL/INCR/EVAL 用。
  - subscriber 接続: SUBSCRIBE 専用。購読中は他コマンドを実行できないため分離必須（`node_modules/bun-types/redis.d.ts:2715-2717`）。
- ローカル WS への配信は各インスタンスが担当する。Valkey はインスタンス間の中継のみ。

---

## 4. 設定

### 4.1 環境変数

`.env.sample` と README の環境変数表に追記する。

| 変数 | 既定値 | 概要 |
|---|---|---|
| `VALKEY_URL` | 未設定 | `redis://` / `rediss://`。**未設定なら Valkey 機能全体を無効化し、in-memory 実装で動く** |
| `VALKEY_NAMESPACE` | `giracle` | キー prefix。`${VALKEY_NAMESPACE}:v1:` を全キーに付ける |
| `INSTANCE_ID` | 起動時 UUID | WS エンベロープの origin。複数プロセスで必ず一意 |
| `VALKEY_SUBSCRIBER_URL` | `VALKEY_URL` | subscriber 接続だけ別エンドポイントにする場合のみ |
| `VALKEY_TLS` | - | `"true"` で `rediss://` を強制（URL に scheme が無い場合の補助） |

`NODE_ENV=test` のときは `VALKEY_URL` を無視し、常に in-memory 実装を使う。テスト間のキー汚染を防ぐため。

### 4.2 docker-compose.yml

`valkey` サービスを追加する。永続化はキャッシュ用途なので不要（AOF/RDB 無効）。

```yaml
  valkey:
    image: valkey/valkey:8-alpine
    restart: unless-stopped
    command: ["valkey-server", "--save", "", "--appendonly", "no", "--maxmemory-policy", "noeviction"]
    healthcheck:
      test: ["CMD", "valkey-cli", "ping"]
      interval: 10s
      timeout: 3s
      retries: 5
    networks:
      - giracle-network
```

`backend` に `depends_on: valkey: condition: service_healthy` と `VALKEY_URL: redis://valkey:6379` を追加する。`env_file` で上書き可能にする。

`maxmemory-policy` は `noeviction` を既定にする。データ量が小さく、TTL なしキー（server-config 等）を追い出されると復旧が面倒なため。`maxmemory` は運用側で設定する。

### 4.3 nginx（複数インスタンス時のみ）

現行の `nginx/default.conf` は `proxy_pass http://backend:3000` の単一 upstream。複数インスタンスにする場合は upstream を定義する。

```nginx
upstream giracle_backend {
    ip_hash;  # WS 接続を同一インスタンスに寄せる
    server backend1:3000;
    server backend2:3000;
}
```

WS の購読同期を実装しても、接続が毎回別インスタンスに飛ぶと再接続のたびに購読が張り直される。`ip_hash` か cookie スティッキーを併用する。単一インスタンス運用ではこの節は適用しない。

---

## 5. 接続層（`src/valkey/`）

### 5.1 公開 API

`src/valkey/client.ts` に閉じ込める。他ファイルから `Bun.redis` を直接触らない。

```ts
export namespace Valkey {
  export function enabled(): boolean;
  export function command(): RedisClient | null;
  export function publish(channel: string, message: string): Promise<void>;
  export function subscribe(channel: string, listener: (message: string) => void): Promise<void>;
  export function startBridge(server: PublishTarget): Promise<void>;
  export function close(): Promise<void>;
}

type PublishTarget = {
  publish(topic: string, data: string): number | boolean;
};
```

- `enabled()` は `VALKEY_URL` が設定され、接続確立済みなら true。
- `publish` は失敗しても throw しない。ログを 1 分に 1 回に抑えて継続する。
- `subscribe` は subscriber 接続にチャンネルを登録し、再接続時に再購読する。
- `startBridge` は `app.listen()` 後に呼ぶ。`server` は `app.server`。
- `SIGTERM` / `SIGINT` 受信時は、自インスタンスの presence 情報を Valkey から掃除したうえで `close()` を呼ぶ（再起動時の幽霊オンライン残存を防ぐ）。

### 5.2 再接続・接続オプション

- `Bun.redis` は既定で `autoReconnect: true`（最大 20 回リトライ）・`enableOfflineQueue: true` だが、`idleTimeout` 発火時は自動再接続しない（`node_modules/bun-types/redis.d.ts:10-35`）。
- 障害時の挙動を一本化し即フォールバック（7.5）を実現するため、以下のオプションを明示する。
  - `autoReconnect: false` — Bun 内蔵リトライと自前再接続の衝突を防ぎ、`onclose` 起点の再接続に統一する。
  - `enableOfflineQueue: false` — 切断中にコマンドがキューへ滞留してリクエストがハングするのを防ぎ、即エラーとしてフォールバックへ流す。
  - コマンドタイムアウト（目安 500ms〜1s）を設け、応答遅延時もフォールバックへ逃がす。
- バックオフ: 1s → 2s → 4s → … → 30s 上限。成功でリセット。
- 再接続後に以下を実行する。
  1. メモリに保持した購読チャンネルを全再送信する。
  2. 瞬断中の `config:updated` 取りこぼしを回収するため `reloadServerConfig()` を実行する。
  3. ローカル接続中ユーザーの presence を Valkey へ再登録する。
- 接続断中の `publish` はドロップ。ローカル配信は先に行うため、同一インスタンス内の通知は止まらない。

### 5.3 in-memory 実装

`VALKEY_URL` 未設定または `NODE_ENV=test` では以下を提供する。

- `Map` ベースの get/set/del/incr/expire、HASH（field 単位 TTL 含む）、SET 操作。
- プロセス内 EventEmitter による publish/subscribe。
- TTL は遅延評価（参照時に期限切れを削除）。

テストは実 Valkey を立てずにこの実装で通す。実 Valkey を使う結合テストは任意ジョブにする。

---

## 6. WS Pub/Sub

### 6.1 配信経路

現在の `server.publish(...)` / `ws.publish(...)` を `Util.wsPublish(server, topic, payload)` に置換する。

処理順:

1. ローカルの `server.publish(topic, payload)` を実行する。
2. Valkey の `ws:signal` チャンネルへエンベロープを publish する。
3. subscriber は受信したエンベロープの `origin` が自分なら捨て、他人ならローカルの `server.publish` を実行する。

ローカル先行にすることで、Valkey 障害時も単一インスタンス内の配信は継続する。全経由方式は採用しない。

### 6.2 エンベロープ

```json
{
  "v": 1,
  "origin": "instance-uuid",
  "topic": "channel::<uuid>",
  "payload": "{\"signal\":\"message::SendMessage\",\"data\":{}}"
}
```

- `payload` は現在の `JSON.stringify` 結果をそのまま文字列で入れる。二重エンコードを避ける。
- `topic` は既存の `GLOBAL` / `user::<id>` / `channel::<id>` / `bot::channel::<id>` をそのまま使う。
- 1 メッセージあたりのサイズ上限は 256 KiB。超過は送信せずログに残す（WS の maxPayload に合わせる）。

### 6.3 presence

現行の「ローカルで最初/最後の接続」判定と `ServiceUser.GetOnline` のローカル参照を廃止する。

- キー構成:
  - `${prefix}presence:<userId>`（HASH）: field = `INSTANCE_ID`、value = そのインスタンスの接続数。**キー全体ではなく Valkey 8 の `HEXPIRE` で field 単位に TTL 90s を付与する**（キー単位 `EXPIRE` だと、複数インスタンス接続中に片方がクラッシュしても生存側の延長で死んだ field が永久に残るため）。
  - `${prefix}presence:inst:<instanceId>`（SET、TTL 90s）: そのインスタンスに接続中の `userId` 一覧。
  - `${prefix}presence:instances`（HASH）: field = `INSTANCE_ID`、value = `"1"`、field 単位に `HEXPIRE 90`。
- 接続時: Lua で `HINCRBY presence:<userId> <instanceId> 1`・`HEXPIRE presence:<userId> 90 FIELDS 1 <instanceId>`・`SADD presence:inst:<instanceId> <userId>`・`EXPIRE presence:inst:<instanceId> 90`・`HSET`/`HEXPIRE presence:instances` を原子的に実行。`HVALS` 合計が 1 なら `user::Connected` を publish。
- 切断時: Lua で `HINCRBY ... -1`。0 以下になった field を `HDEL` し、`SREM presence:inst:<instanceId> <userId>`。合計が 0 なら `user::Disconnected` を publish。
- ハートビート: 30 秒ごとに自インスタンスの `presence:<userId>` 対象 field へ `HEXPIRE 90`、および `presence:inst:<instanceId>` へ `EXPIRE 90`、`presence:instances` の自 field へ `HEXPIRE 90` を更新する。プロセスクラッシュ時の幽霊接続を TTL で回収する。
- オンライン一覧取得（`ServiceUser.GetOnline`、`src/components/User/user.service.ts:183-190`）: `HKEYS presence:instances` で稼働中インスタンス一覧を取得し、各 `presence:inst:<instanceId>` の `SUNION` を返す。`SCAN` を不要とし、クラッシュしたインスタンス分も TTL 90s で自動的に一覧から外れる。
- 非同期競合対策: `open` の非同期処理（DB/Valkey 待機）中に `close` が発火した WS を検知する状態管理を持ち、`close` 済みなら `open` 側の presence 加算や購読登録を行わない（加算済みならロールバックする）。
- クラッシュ時の `user::Disconnected` 扱い: プロセスクラッシュによる TTL 失効では `user::Disconnected` が自動発行されない。初期段階ではリアルタイム通知の欠損を許容し、`GetOnline` と次回接続で整合させる（定期スイーパーによる補完は未決事項）。
- 正常終了（`SIGTERM` / `SIGINT`）時: 自インスタンスで接続中の全ユーザーについて `HDEL`（合計 0 になったユーザーへ `user::Disconnected` を publish）および `presence:inst:<instanceId>` / `presence:instances` の自 field を削除する。

対象ファイル: `src/ws.ts` の `open` / `close`、`src/ws.ext.ts` の `open` / `close`、`src/components/User/user.service.ts` の `GetOnline`。

### 6.4 制御メッセージ

`ws:control` チャンネルで全インスタンスに操作を配る。受信側は `origin` を問わず適用する（送信元は既にローカル適用済みなので `origin` 一致なら捨てる）。

| type | 引数 | 動作 |
|---|---|---|
| `kick` | `userId`, `reason` | 該当ユーザーのローカル WS を `ERROR` 送信して close |
| `kickBots` | `createdBy` | 作成者の Bot WS をローカルで切断 |
| `kickAllBots` | - | 全 Bot WS をローカルで切断 |
| `subscribe` | `userId`, `topic`, `bot` | 該当ユーザーのローカル WS を topic 購読 |
| `unsubscribe` | `userId`, `topic` | 該当ユーザーのローカル WS を topic 解除 |

エンベロープ:

```json
{ "v": 1, "origin": "instance-uuid", "type": "kick", "userId": "..." }
```

既存の `Util.wsUserInstance.disconnect(...)` はローカル処理として残し、`Util.wsKickUser(...)` が「ローカル実行 + control publish」を行う。

### 6.5 購読同期

通常ユーザーと Bot で購読基準が異なるため、同期対象を明確に分ける。

- **通常ユーザー（`channel::<id>`）**: 参加済みチャンネル（`ChannelJoin`）のみ購読する（`src/ws.ts:95-97`）。
  - チャンネル参加・退出・キック・チャンネル削除時の `Util.wsUserInstance.subscribe/unsubscribe` を `Util.wsSubscribe/wsUnsubscribe` に置換し、control 経由で全インスタンスへ配る。
  - ロール変更で閲覧可能チャンネルが増えても、未参加チャンネルは自動購読させない。
- **Bot（`bot::channel::<id>`）**: 閲覧可能チャンネル（`GetUserViewableChannel`）を購読する（`src/ws.ext.ts:118-121`）。
  - ロール付与/剥奪・ロール更新/削除・チャンネル閲覧ロール変更（`Channel.Update`）で Bot の可視チャンネルが変わった場合、差分の購読/解除を `bot: true` で control 経由配信する。
- WS 接続時の初期購読（`src/ws.ts:92-97` の `user.ChannelJoin` ループ、`src/ws.ext.ts:118-121` の `GetUserViewableChannel` ループ）は DB（キャッシュ層経由）から引く現行方式を維持する。Valkey に購読状態を永続化しない。

### 6.6 置換対象

- `src/components/**/*.module.ts` / `*.service.ts` の `server?.publish(...)`
- `src/Utils/SendMessageNotifications.ts`, `SendSystemMessage.ts`
- `src/Middlewares.ts` の OGP 更新 publish
- `src/ws.ts` / `src/ws.ext.ts` の `ws.publish(...)`

`grep -rn "\.publish(" src` で残りゼロを確認する。

---

## 7. キャッシュ層（`src/cache/`）

### 7.1 契約

1 ドメイン 1 ファイル、`export namespace CacheX`。Query 層と同じ配置規約に従う。

```ts
export namespace CacheX {
  export async function get(key: Query): Promise<Value | undefined>;
  export async function set(key: Query, value: Value): Promise<void>;
  export async function invalidate(key: Query): Promise<void>;
}
```

- 関数は cache-aside。呼び出し側（service / Util）が `Cache → miss なら Query → set` を組む。
- `*InTx` はキャッシュしない。Tx 内から呼ばない。
- 無効化は `db.transaction` の外（コミット後）でのみ呼ぶ。
- 値は JSON 文字列で保存する。Date は ISO 8601 文字列に変換し、読み出し時に `new Date()` する。
- キーは `src/valkey/keys.ts` に集約する。文字列連結を各所に書かない。

### 7.2 キー一覧

prefix は `${VALKEY_NAMESPACE}:v1:`。

| 用途 | キー | 値 | TTL | 無効化 |
|---|---|---|---|---|
| セッショントークン | `token:<sha256>` | JSON `{userId,isBanned,expiresAt}` | 300s | signout / BAN / Unban / ユーザー削除 / password変更 / session削除 / レート制限超過 |
| ユーザーのトークン索引 | `user-tokens:<userId>` | SET of sha256 | 900s | 同上。`token` 保存・再キャッシュ時に毎回 `SADD` + `EXPIRE 900` を更新 |
| レート制限（一般） | `rl:<sha256 or ip>` | カウンタ | ウィンドウ | 自然減衰 |
| レート制限（Bot） | `rl:bot:<botId>` | カウンタ | ウィンドウ | 自然減衰 |
| ブロックIP | `blocked:<ip>` | `"1"` / `"0"` | 60s | `upsertByAddress` 時に `"1"` を SET |
| サーバー設定 | `server-config` | JSON | なし | `updateInfo` / `updateConfig` 後に SET + publish |
| チャンネル閲覧ロール | `channel-viewable-roles:<channelId>` | JSON roleId[] | 60s | `replaceByChannel` / チャンネル削除 |
| ユーザー権限 | `perms:<userId>` | JSON `{ver,roleIds,powers}` | 60s | `perms-ver:<userId>` または `perms-ver:global` を INCR |
| ユーザー権限バージョン | `perms-ver:<userId>` | 整数 | なし | ロール付与/剥奪・ユーザー削除・Bot作成/削除で INCR |
| グローバル権限バージョン | `perms-ver:global` | 整数 | なし | ロール定義の更新/削除で 1 回 INCR（全ユーザーへのファンアウトを回避） |
| 参加情報 | `join:<channelId>:<userId>` | `"1"` | 60s | 参加/退出/キック/チャンネル削除/ユーザー削除 |
| 最終メッセージ日時 | `channel-last:<channelId>` | ISO 文字列（0件時は `""`） | なし（0件時は 60s） | 送信時 SET、メッセージ削除時は再計算または DEL、チャンネル削除時は DEL |
| 既読時間一覧 | `read:<userId>` | JSON 配列 | 60s | `upsert` / 退出 / キック / チャンネル削除 |
| presence（ユーザー別） | `presence:<userId>` | HASH instanceId→count | field 90s (`HEXPIRE`) | 接続/切断/ハートビート/終了時掃除 |
| presence（インスタンス別） | `presence:inst:<instanceId>` | SET of userId | 90s | 接続/切断/ハートビート/終了時掃除 |
| presence（稼働一覧） | `presence:instances` | HASH instanceId→`"1"` | field 90s (`HEXPIRE`) | 接続/ハートビート/終了時掃除 |

**キャッシュしないもの**: `getViewable` の配列丸ごと、`message.getHistory`、`inbox` 本体、`requestLog`、`customEmoji`、`invite`、`password`。可視チャンネル一覧は無効化条件が多いため、部品（join / viewable-roles / perms）を個別にキャッシュし、合成は毎回行う。なお、現行実装に未読件数（`unread`）機能は存在せず、`ServiceMessage.GetNew` のチャンネル別新着判定は `channel-last`・`read:<userId>`・`join` で賄う。

### 7.3 認可キャッシュ

- 読みは `MGET perms:<userId> perms-ver:<userId> perms-ver:global` の 1 往復。
- 値の `ver`（`${userVer}:${globalVer}` 形式）と現バージョンが一致しなければ miss として DB から再構築する。
- これにより「剥奪やロール変更が TTL 分遅れる」ことと、ロール更新/削除時（特に全ユーザー付与の `MEMBER`）の大量キー INCR ファンアウトを両方回避する。version を導入しないキャッシュは認可に使わない。
- 置換対象:
  - `CheckChannelVisibility.ts:33,42`（`getLinkByRoles` / `getManageServerLink`）
  - `GetUserViewableChannel.ts:14,21`（`getLinksByUser` / `getManageServerLink`）
  - `message.service.ts:360`（`getManageServerLink`）
  - `Middlewares.ts:240`（`getLinkByRoleTerm`）
  - `user.service.ts:21`（`holdsHostRole` の `getLinksByUser`）
  - `Utils/getUsersRoleLevel.ts:11`（`QueryUser.getSingleWithRoles` → `perms.powers` から算出。`CompareRoleLevelToRole.ts` もここ経由で自動的にキャッシュ化される）
- これらの呼び出しは現在 await なしの同期呼び出しを含む。キャッシュ層は async のため、呼び出し側に `await` を追加する。`GetUserViewableChannel` は `hasManageServer` の計算を async 化する。
- トークンキャッシュ置換時は `Middlewares.ts:271`（`RateLimiter` 内の `tokenCache.get` 直接参照）もキャッシュ層経由へ統一する。

### 7.4 レート制限

- `INCR` と初回 `PEXPIRE` を Lua で原子的に行い、返り値のカウントで判定する。
- 対象は以下の両系統とし、共通の Lua 実装で Valkey 化する。
  - 一般（`RateLimiter`、`Middlewares.ts:254-331`）: 匿名なら IP、認証済みならトークンハッシュをキー `rl:<sha256 or ip>` にする。
  - Bot（`BotRateLimiter` / `consumeBotBucket`、`Middlewares.ts:97-101, 334-343` および `ws.ext.ts:81`）: キー `rl:bot:<botId>` にする。`ws.ext.ts:81` の同期呼び出しは `await` 化する。
- Valkey 障害時はプロセス内 `Map` にフォールバックする。素通しにしない。
- ブロック判定は `blocked:<ip>` を先に読み、`"1"` なら 429 を返す（`"0"` なら DB を読まない）。`"1"` ヒット時の `QueryBlockedIPAddress.incrementByAddress`（SQLite 書き込み）を継続すると書き込み負荷削減効果が薄れるため、DB 加算を省くか非同期維持するかは未決事項で方針を確定する。

### 7.5 障害時ポリシー

| 種別 | Valkey 障害時 |
|---|---|
| 読み取りキャッシュ | Query へフォールバック（fail-open） |
| 認可キャッシュ | DB へフォールバック。権限を緩めない |
| レート制限 | ローカル Map へフォールバック |
| ブロックIP | DB へフォールバック |
| WS 配信 | ローカル配信のみ継続。他インスタンスへは届かない |
| presence | ローカル接続数のみで判定。再接続後に再構築 |

### 7.6 サーバー設定の伝播

- `updateInfo` / `updateConfig` 成功後に `server-config` を SET し、`config:updated` を publish する。
- 各インスタンスは `config:updated` を受けたら `reloadServerConfig()` を実行し、`GIRACLE_SERVER_CONFIG` を更新する。
- Valkey の瞬断・再接続時は通知を取りこぼす可能性があるため、再接続ハンドラ内でも `reloadServerConfig()` を実行する（5.2）。
- `ServiceServer.Config`（`server.service.ts:18`）のサーバー設定参照も `server-config` キャッシュ（または同期済みの `GIRACLE_SERVER_CONFIG`）と整合させる。
- 1 メッセージに設定全体を載せず、通知のみ送る。DB が正。

---

## 8. 実装ファイル

```
src/valkey/client.ts      接続・再接続・publish/subscribe
src/valkey/keys.ts        キー生成
src/valkey/memory.ts      in-memory 実装
src/Utils/WSPublish.ts    wsPublish / wsKickUser / wsSubscribe / wsUnsubscribe
src/cache/token.cache.ts
src/cache/rateLimit.cache.ts
src/cache/blockedIP.cache.ts
src/cache/serverConfig.cache.ts
src/cache/roleLink.cache.ts
src/cache/channelJoin.cache.ts
src/cache/channelViewableRole.cache.ts
src/cache/channelLastMessage.cache.ts
src/cache/messageReadTime.cache.ts
```

`src/Util.ts` に `wsPublish` 等を re-export する。Utils の追加規約に従う。

---

## 9. 移行手順

1. `src/valkey/` 接続層 + in-memory 実装 + テスト。`VALKEY_URL` 未設定で全テストが通ること。
2. `docker-compose.yml` / `.env.sample` / README 環境変数表を更新。
3. `Util.wsPublish` を追加し、`server.publish` / `ws.publish` を全置換。
4. presence を Valkey 化（`ws.ts` / `ws.ext.ts` / `user.service.ts` の `GetOnline`、および `SIGTERM` 掃除）。
5. 制御メッセージ（キック・購読同期：通常ユーザーと Bot を区別）を実装。
6. キャッシュ: token（`RateLimiter` 参照含む）→ rate limit（一般 + Bot）→ blockedIP → serverConfig の順。
7. 認可キャッシュ（`perms-ver:<userId>` + `perms-ver:global` 方式）→ join → channel-viewable-roles。
8. `channel-last` / read time。
9. 複数インスタンス化する場合のみ nginx upstream と `INSTANCE_ID` 固定を設定。

各段階で `VALKEY_URL` 未設定の状態でも動作すること。

---

## 10. テスト

- in-memory 実装を既定にする。実 Valkey は任意の結合ジョブでのみ使う。
- 単体:
  - キー生成と prefix。
  - TTL の遅延評価（キー単位および HASH field 単位）。
  - 権限 version（ユーザー単位・グローバル単位）の一致/不一致で DB フォールバックすること。
  - エンベロープの `origin` 自己抑制。
  - presence の 0→1 / 1→0 遷移、片系クラッシュ時の field TTL 回収、`open` 中切断の競合抑止。
  - レート制限 Lua のカウントとウィンドウ（一般・Bot 両方）。
- 結合（in-process の 2 インスタンス相当）:
  - A で publish した `message::SendMessage` が B のローカル購読者に届く。
  - A の `kick` が B の接続を閉じる。
  - 2 インスタンスに接続した同一ユーザーで `user::Connected` が 1 回だけ出て、`GetOnline` に重複なく含まれる。
  - A でロール変更・Unban・サーバー設定更新した際に B 側へ即反映される。
- 既存テスト: `NODE_ENV=test` で in-memory 固定のため、Valkey 未起動でも `bun test` が通ること。

---

## 11. 受け入れ条件

- `VALKEY_URL` 未設定で既存の全テストと全 API が動作する。
- Valkey 有効時、2 プロセス構成で以下を満たす。
  - メッセージ送信が別プロセスの WS クライアントに届く。
  - BAN / キックが別プロセスの接続を閉じる。
  - presence がプロセスをまたいで二重計上されず、`GetOnline` が全プロセスのオンラインユーザーを返す。
  - ログアウト・BAN・Unban したトークンが他プロセスでも 1 秒以内に反映される。
  - 一般・Bot 双方のレート制限がプロセス間で合算される。
  - サーバー設定変更が他プロセスに反映される。
- `grep -rn "\.publish(" src` の結果が `src/valkey/` と `src/Utils/WSPublish.ts` のみになる。
- `bunx biome check --write .` が通る。

---

## 12. 未決事項

- 複数インスタンス運用の有無。無い場合、WS pub/sub は実装しない（接続層とキャッシュのみ）。
- nginx のスティッキー方式（`ip_hash` か cookie か）。
- 認可キャッシュの TTL。version 方式を採るため TTL はバックストップであり、60s でよい想定。
- `maxmemory` と監視。`noeviction` で書き込み失敗を検知できるようにする。
- `Bun.redis` の pub/sub を実運用で使うかの最終判断。問題があれば `ioredis` へ差し替えるが、その場合も接続層の API は変えない。
- presence のハートビート間隔と TTL。30s / 90s は初期値で、WS の切断検知精度に合わせて調整する。
- presence のクラッシュによる TTL 失効時に `user::Disconnected` を補完発行する定期スイーパーを置くか。
- `blocked:<ip>` ヒット時に SQLite 側の `blockedCount` 加算を維持するか（監査優先 vs 書き込み負荷削減）。
