import fs from "node:fs/promises";
import { $ } from "bun";
import { count, eq, inArray } from "drizzle-orm";
import { app, reloadServerConfig } from "../src";
import { CONSTANT_VARIABLES } from "../src/consts/consts";
import { db } from "../src/db";
import {
  botManages,
  channelJoinOnDefaults,
  channelJoins,
  channelMutes,
  channels,
  channelViewableRoles,
  customEmojis,
  inboxes,
  invitations,
  messageFileAttached,
  messagePinned,
  messageReactions,
  messageReadTimes,
  messages,
  messageUrlPreviews,
  messageUrlPreviewThumbnails,
  notificationConfigs,
  notificationDevices,
  passwords,
  requestLog,
  roleInfos,
  roleLinks,
  serverConfigs,
  tokens,
  users,
} from "../src/db/schema";
import { Util } from "../src/Util";

let FLAG_INIT_COMPLETED = false;

//sharpのresizeを通せる最小PNG(1x1px)
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/**
 * アイコン/バナー変更テスト用のPNGファイル。
 */
export function pngFile(name = "icon.png") {
  return new File([Buffer.from(PNG_BASE64, "base64")], name, {
    type: "image/png",
  });
}

/**
 * 全テスト共通のDB初期化処理。
 */
export async function INIT() {
  if (FLAG_INIT_COMPLETED) return;
  FLAG_INIT_COMPLETED = true;

  // --- 01.auth: DBリセット + シード + ユーザー/トークン作成 ---
  await $`bun run db:migrate`;

  await db.delete(tokens);
  await db.delete(passwords);
  await db.delete(channelViewableRoles);
  await db.delete(channelJoins);
  await db.delete(channelMutes);
  await db.delete(channelJoinOnDefaults);
  await db.delete(messageFileAttached);
  await db.delete(notificationDevices);
  await db.delete(notificationConfigs);
  await db.delete(customEmojis);
  await db.delete(requestLog);
  await db.delete(inboxes);
  await db.delete(messageReadTimes);
  await db.delete(messageReactions);
  await db.delete(messageUrlPreviewThumbnails);
  await db.delete(messageUrlPreviews);
  await db.delete(messagePinned);
  await db.delete(messages);
  await db.delete(roleLinks);
  await db.delete(roleInfos);
  await db.delete(channels);
  await db.delete(invitations);
  await db.delete(users);
  await db.delete(botManages);
  await db.delete(serverConfigs);

  await fs.rm("./STORAGE/file/TESTCHANNEL1", { recursive: true, force: true }); //テストチャンネルのアップロードファイル削除
  await fs.rm("./STORAGE/thumbnail", { recursive: true, force: true });
  await $`bun run ./src/db/seeds.ts`;
  await reloadServerConfig(); //ServerConfigを初期化する

  await db.insert(users).values([
    { id: "TESTUSER", name: "testsystemuser", selfIntroduction: "" },
    { id: "TESTUSER2", name: "testsystemuser2", selfIntroduction: "" },
    { id: "ADMINUSER", name: "adminuser", selfIntroduction: "" },
    { id: "BOTUSER", name: "botuser", selfIntroduction: "" },
  ]);
  //DBにはハッシュのみ保存するため、フィクスチャは生トークンをsha256して入れる
  await db.insert(tokens).values([
    { userId: "TESTUSER", tokenHash: Util.hashSessionToken("TESTUSERTOKEN") },
    {
      userId: "TESTUSER",
      tokenHash: Util.hashSessionToken("TESTUSERTOKEN_FOR_SIGNOUT_TEST"),
    },
    {
      userId: "TESTUSER",
      tokenHash: Util.hashSessionToken("TESTUSERTOKEN_FOR_DELETION_TEST"),
    },
    {
      userId: "TESTUSER2",
      tokenHash: Util.hashSessionToken("TESTUSER2TOKEN"),
    },
    {
      userId: "TESTUSER2",
      tokenHash: Util.hashSessionToken("TESTUSER2TOKEN_EXPIRED"),
      expiresAt: new Date(Date.now() - 60 * 1000),
    },
    { userId: "ADMINUSER", tokenHash: Util.hashSessionToken("ADMINUSERTOKEN") },
  ]);
  await db
    .insert(invitations)
    .values({ inviteCode: "testinvite", createdUserId: "SYSTEM" });

  // --- 02.channel: チャンネル/メッセージ/ロール作成 ---
  await db.insert(channels).values([
    {
      id: "TESTCHANNEL1",
      name: "General",
      description: "General channel",
      createdUserId: "TESTUSER",
    },
    {
      id: "TESTCHANNEL2",
      name: "Random",
      description: "Random discussions",
      createdUserId: "TESTUSER",
    },
    {
      id: "TESTCHANNEL3",
      name: "Private Channel",
      description: "Private discussions",
      createdUserId: "TESTUSER",
    },
    {
      id: "TESTCHANNEL4",
      name: "Private Channel w/o users",
      description: "Private discussions",
      createdUserId: "SYSTEM",
    },
  ]);
  await db
    .insert(messages)
    .values({
      id: "TESTMESSAGE1",
      channelId: "TESTCHANNEL1",
      content: "Welcome to the General channel!",
      userId: "TESTUSER",
    })
    .onConflictDoNothing();
  await db
    .insert(messages)
    .values({
      id: "TESTMESSAGE2",
      channelId: "TESTCHANNEL2",
      content: "Feel free to chat here.",
      userId: "TESTUSER",
    })
    .onConflictDoNothing();
  await db
    .insert(messages)
    .values({
      id: "TESTMESSAGE3",
      channelId: "TESTCHANNEL3",
      content: "Secret message.",
      userId: "TESTUSER",
    })
    .onConflictDoNothing();
  await db.insert(channelJoins).values([
    { userId: "TESTUSER", channelId: "TESTCHANNEL1" },
    { userId: "TESTUSER2", channelId: "TESTCHANNEL2" },
  ]);
  await db.insert(roleInfos).values({
    id: "ChannelManage",
    name: "Channel Manage Role",
    createdUserId: "TESTUSER",
    manageChannel: true,
  });
  await db
    .insert(roleLinks)
    .values({ userId: "TESTUSER", roleId: "ChannelManage" });
  await db.insert(roleInfos).values({
    id: "ChannelPrivateViewer",
    name: "Channel Private Viewer Role",
    createdUserId: "TESTUSER",
  });
  await db
    .insert(roleLinks)
    .values({ userId: "TESTUSER", roleId: "ChannelPrivateViewer" });
  await db
    .insert(channelViewableRoles)
    .values({ channelId: "TESTCHANNEL3", roleId: "ChannelPrivateViewer" });
  // 無人のプライベートなチャンネル(TESTCHANNEL4)用
  await db.insert(roleInfos).values({
    id: "CompletePrivate",
    name: "Comple private role",
    createdUserId: "SYSTEM",
  });
  await db
    .insert(channelViewableRoles)
    .values({ channelId: "TESTCHANNEL4", roleId: "CompletePrivate" });
  await db.insert(roleLinks).values({ userId: "ADMINUSER", roleId: "HOST" });

  // --- 03.role: ロール管理権限付与 ---
  await db.insert(roleInfos).values({
    id: "RoleManage",
    name: "Role Manage Role",
    createdUserId: "TESTUSER",
    manageRole: true,
  });
  await db
    .insert(roleLinks)
    .values({ roleId: "RoleManage", userId: "TESTUSER" });

  // --- 04.message: メッセージ関連データ追加 ---
  await db.delete(messageReadTimes);
  await db.delete(messageReactions);
  await db.delete(messageUrlPreviews);
  await db.delete(messages).where(eq(messages.channelId, "TESTCHANNEL1"));

  await db
    .insert(messages)
    .values({
      id: "TESTMESSAGE1",
      channelId: "TESTCHANNEL1",
      content: "Welcome to the General channel!",
      userId: "TESTUSER",
    })
    .onConflictDoNothing();
  await db
    .insert(messages)
    .values({
      id: "TESTMESSAGE2",
      channelId: "TESTCHANNEL1",
      content: "Feel free to chat here.",
      userId: "TESTUSER",
    })
    .onConflictDoNothing();

  await db
    .insert(inboxes)
    .values({
      type: "message",
      messageId: "TESTMESSAGE1",
      channelId: "TESTCHANNEL1",
      userId: "TESTUSER",
    })
    .onConflictDoNothing();
  await db
    .insert(inboxes)
    .values({
      type: "message",
      messageId: "TESTMESSAGE1",
      channelId: "TESTCHANNEL1",
      userId: "TESTUSER2",
    })
    .onConflictDoNothing();

  // --- 05.bot: Bot管理情報を作成 ---
  await db
    .insert(botManages)
    .values({
      id: "BOTMANAGE",
      remoteUserId: "BOTUSER",
      tokenCode: "BOTMANAGETOKEN",
      createdBy: "TESTUSER",
    })
    .onConflictDoNothing();
}

export async function FETCH({
  path,
  method,
  body,
  useSecondaryUser = false,
  useAdminUser = false,
  excludeCredential = false,
}: {
  path: `/${string}`;
  method: "GET" | "POST" | "PUT" | "DELETE";
  // biome-ignore lint/suspicious/noExplicitAny: for test
  body?: any;
  useSecondaryUser?: boolean;
  useAdminUser?: boolean; // `useSecondaryUser`を上書きします
  excludeCredential?: boolean;
}): Promise<Response> {
  const tokenUsing = useAdminUser
    ? "ADMINUSERTOKEN"
    : useSecondaryUser
      ? "TESTUSER2TOKEN"
      : "TESTUSERTOKEN";
  const isFormData = body instanceof FormData;

  return await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      credentials: "include",
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        Cookie: excludeCredential ? "" : `token=${tokenUsing}`,
      },
      body: isFormData ? body : JSON.stringify(body),
    }),
  );
}

/**
 * 指定URLへのfetchだけ差し替える。戻り値は復元関数。
 */
export function mockFetchFor(
  testUrl: string,
  body: BodyInit,
  contentType: string,
  status = 200,
) {
  // テスト用に example.com を解決する公開IP (ブロック対象外)
  // FetchSafeの公開IP検証を通す必要があるため公開IP形式。fetchはスタブ済みで実通信は発生しない
  const MOCK_DNS_IP = "93.184.216.34";
  const originalFetch = globalThis.fetch;
  const originalLookup = Bun.dns.lookup;
  const target = new URL(testUrl);

  // FetchSafe経由のURL書き換えを再現するため、DNS解決とpinned URLの両方をモックする
  Bun.dns.lookup = (async (hostname: string) =>
    hostname === target.hostname
      ? [{ address: MOCK_DNS_IP, family: 4, ttl: 0 }]
      : originalLookup(hostname)) as typeof Bun.dns.lookup;

  const pinnedUrl = new URL(testUrl);
  pinnedUrl.hostname = MOCK_DNS_IP;

  globalThis.fetch = (async (input: string | URL | Request) =>
    input.toString() === testUrl || input.toString() === pinnedUrl.toString()
      ? new Response(body, {
          status,
          headers: { "Content-Type": contentType },
        })
      : originalFetch(input)) as typeof fetch;
  return () => {
    globalThis.fetch = originalFetch;
    Bun.dns.lookup = originalLookup;
  };
}

/**
 * 指定IDのダミーチャンネルを一括作成する。戻り値の cleanup() で関連参加情報とチャンネルを削除する。
 */
export async function createDummyChannels({
  ids,
  createdUserId = "SYSTEM",
}: {
  ids: string[];
  createdUserId?: string;
}) {
  if (ids.length > 0) {
    await db.insert(channels).values(
      ids.map((id) => ({
        id,
        name: id,
        description: "",
        createdUserId,
      })),
    );
  }

  return {
    cleanup: async () => {
      if (ids.length === 0) return;
      await db.delete(channelJoins).where(inArray(channelJoins.channelId, ids));
      await db.delete(channels).where(inArray(channels.id, ids));
    },
  };
}

/**
 * チャンネル参加数上限テスト用に、指定ユーザーが targetCount 件参加済みの状態と
 * 追加チャンネル・追加参加情報を用意する。戻り値の cleanup() で作成した行を削除する。
 */
export async function setupChannelLimitFixture({
  userId,
  prefix,
  targetCount = CONSTANT_VARIABLES.MAX_CHANNEL_JOIN_NUMBER - 1,
  extraChannelIds = [],
  extraJoins = [],
  createdUserId = "TESTUSER",
}: {
  userId: string;
  prefix: string;
  targetCount?: number;
  extraChannelIds?: string[];
  extraJoins?: { userId: string; channelId: string }[];
  createdUserId?: string;
}) {
  const currentCount =
    db
      .select({ count: count() })
      .from(channelJoins)
      .where(eq(channelJoins.userId, userId))
      .get()?.count ?? 0;
  const neededCount = targetCount - currentCount;
  if (neededCount < 0) {
    throw new Error(
      `user ${userId} already joined ${currentCount} channels (target: ${targetCount})`,
    );
  }

  const dummyChannelIds = Array.from(
    { length: neededCount },
    (_, i) => `${prefix}_${i}`,
  );
  const allChannelIds = [...dummyChannelIds, ...extraChannelIds];

  const { cleanup } = await createDummyChannels({
    ids: allChannelIds,
    createdUserId,
  });

  const joins = [
    ...dummyChannelIds.map((channelId) => ({ userId, channelId })),
    ...extraJoins,
  ];
  if (joins.length > 0) {
    await db.insert(channelJoins).values(joins);
  }

  return {
    dummyChannelIds,
    allChannelIds,
    cleanup,
  };
}

/**
 * 生成サムネイルのファイルとDB行を掃除する。
 */
export async function cleanupThumbnail(
  testUrl: string,
  file?: Bun.BunFile | null,
) {
  if (file) await file.delete().catch(() => {});
  const record = db
    .select()
    .from(messageUrlPreviewThumbnails)
    .where(eq(messageUrlPreviewThumbnails.url, testUrl))
    .get();
  if (record) {
    await Bun.file(`./STORAGE/thumbnail/${record.fileName}`)
      .delete()
      .catch(() => {});
    await db
      .delete(messageUrlPreviewThumbnails)
      .where(eq(messageUrlPreviewThumbnails.url, testUrl));
  }
}
