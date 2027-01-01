import { beforeAll, describe, expect, it, mock } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";
import { imageSize } from "image-size";
import sharp from "sharp";
import { db, GIRACLE_SERVER_CONFIG } from "../src";
import { ServiceMessage } from "../src/components/Message/message.service";
import {
  channelJoins,
  channels,
  channelViewableRoles,
  inboxes,
  messageFileAttached,
  messagePinned,
  messageReactions,
  messages,
  messageUrlPreviews,
  messageUrlPreviewThumbnails,
  roleInfos,
  roleLinks,
  users,
} from "../src/db/schema";
import { cleanupThumbnail, FETCH, INIT, mockFetchFor } from "./util";

// open-graph-scraperをモック化（外部リクエスト不要。FetchSafe取得のHTMLで分岐）
// OGP用fetchスタブ（外部リクエスト不要）
// FetchSafeはIP直結+Hostヘッダで取得するため、元URLを復元して突き合わせる
// 未登録URLは空HTMLの200。Location付きが必要なテストはsafeFetchStubsに登録
const safeFetchStubs = new Map<
  string,
  { status: number; location?: string; body?: string }
>();
// biome-ignore lint/suspicious/noExplicitAny: fetchスタブの引数検査用
let lastSafeFetchInit: any;
const __originalFetch = globalThis.fetch;
const __originalLookup = Bun.dns.lookup;
Bun.dns.lookup = (async (hostname: string) =>
  hostname === "example.com" ||
  hostname === "example.org" ||
  hostname === "fxtwitter.com"
    ? [{ address: "93.184.216.34", family: 4, ttl: 0 }] // 実通信なし (fetchスタブ済み)
    : __originalLookup(hostname)) as typeof Bun.dns.lookup;
globalThis.fetch = (async (input: string | URL | Request, init?: any) => {
  lastSafeFetchInit = init;
  const raw = input.toString();
  // Hostヘッダから元URLを復元 (FetchSafeはIP直結で取得する)
  let key = raw;
  try {
    const u = new URL(raw);
    const hostHeader = new Headers(init?.headers).get("host");
    if (hostHeader) {
      key = `${u.protocol}//${hostHeader}${u.pathname}${u.search}`;
    }
  } catch {
    // パース失敗時は生文字列で突き合わせる
  }
  const stub = safeFetchStubs.get(key) ?? safeFetchStubs.get(raw);
  if (stub) {
    return new Response(stub.body ?? null, {
      status: stub.status,
      headers: {
        ...(stub.location ? { Location: stub.location } : {}),
        "Content-Type": "text/html",
      },
    });
  }
  // FetchSafe経由以外は素通し (サムネイル用mockFetchFor等と共存)
  if (!new Headers(init?.headers).get("host")) {
    return __originalFetch(input as string);
  }
  return new Response("<html><head></head><body>stub</body></html>", {
    status: 200,
    headers: { "Content-Type": "text/html" },
  });
}) as typeof fetch;

mock.module("open-graph-scraper", () => ({
  default: async (options: { html?: string }) => {
    const html = options.html ?? "";
    if (html.includes("ogs-error-marker")) {
      return {
        error: true,
        result: undefined,
      };
    }
    if (html.includes("fxtwitter-marker")) {
      return {
        error: false,
        result: {
          ogType: "website",
          ogTitle: "Test",
          ogDescription: "this is a tweet",
          favicon: "https://x.com/favicon.ico",
          ogImage: undefined,
          ogVideo: undefined,
        },
      };
    }

    return {
      error: false,
      result: {
        ogType: "website",
        ogTitle: "Mock OG Title",
        ogDescription: "Mock OG Description",
        favicon: "https://example.com/favicon.ico",
        ogImage: [{ url: "https://example.com/image.png" }],
        ogVideo: undefined,
      },
    };
  },
}));

beforeAll(async () => {
  await INIT();
});

describe("/message/:messageId", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/TESTMESSAGE1",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched message");
    expect(j.data.id).toBe("TESTMESSAGE1");
    expect(j.data.isPinned).toBeFalse();
  });

  it("存在しないメッセージ", async () => {
    const res = await FETCH({
      path: "/message/TESTMESSAGE999",
      method: "GET",
    });
    const t = await res.text();
    expect(t).toBe("Message not found");
    expect(res.status).toBe(404);
    expect(res.ok).toBeFalse();
  });

  it("見れないユーザーからの取得", async () => {
    const res = await FETCH({
      path: "/message/TESTMESSAGE3",
      method: "GET",
      useSecondaryUser: true,
    });
    const t = await res.text();
    expect(t).toBe("Message not found");
    expect(res.status).toBe(404);
    expect(res.ok).toBeFalse();
  });
});

//ここではまだ既読時間が無いため、すべて未読扱いになるはず
describe("/message/get-new :: 既読時間無し", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/get-new",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched news");
    expect(j.data.TESTCHANNEL1).toBeFalse();
  });

  it("正常 :: 第２ユーザーとして", async () => {
    const res = await FETCH({
      path: "/message/get-new",
      method: "GET",
      useSecondaryUser: true,
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched news");
    expect(j.data.TESTCHANNEL2).toBeFalse();
  });
});

describe("/message/read-time/update", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/read-time/update",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        readTime: new Date("2000-01-01T00:00:00Z"),
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Updated read time");
    expect(j.data.channelId).toBe("TESTCHANNEL1");
  });

  it("さらに過去に設定してみる", async () => {
    const res = await FETCH({
      path: "/message/read-time/update",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        readTime: new Date("1999-01-01T00:00:00Z"),
      },
    });
    const t = await res.text();
    expect(t).toBe("Read time is already newer");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });

  it("存在しないチャンネル", async () => {
    const res = await FETCH({
      path: "/message/read-time/update",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL999",
        readTime: new Date("2000-01-01T00:00:00Z"),
      },
    });
    const t = await res.text();
    expect(t).toBe("Channel not found");
    expect(res.status).toBe(404);
    expect(res.ok).toBeFalse();
  });
});

describe("/message/get-new :: 既読時間アリ", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/get-new",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched news");
    expect(j.data.TESTCHANNEL1).toBeTrue();
  });

  it("正常 :: 第２ユーザーとして", async () => {
    const res = await FETCH({
      path: "/message/get-new",
      method: "GET",
      useSecondaryUser: true,
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched news");
    expect(j.data.TESTCHANNEL2).toBeFalse();
  });
});

describe("/message/search", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/search?content=free",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Searched messages");
    expect(j.data).toBeArray();
    expect(j.data.length).toBe(1);
    expect(j.data[0].isPinned).toBeFalse();
  });

  it("正常 :: 全探索", async () => {
    const res = await FETCH({
      path: "/message/search",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Searched messages");
    expect(j.data).toBeArray();
    //他のテストにて参加チャンネルによる自動送信が含まれることがあるため
    expect(j.data.length).toBeGreaterThan(2);
  });

  it("正常 :: 単一チャンネル", async () => {
    const res = await FETCH({
      path: "/message/search?channelId=TESTCHANNEL1",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Searched messages");
    expect(j.data).toBeArray();
    expect(j.data.length).toBeGreaterThanOrEqual(1);
  });

  it("ワイルドカード文字(%)がリテラル扱いされる", async () => {
    //エスケープ無しだと%%%が全メッセージにマッチしてしまう
    const res = await FETCH({
      path: "/message/search?content=%25",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBeTrue();
    expect(j.data.length).toBe(0);
  });

  it("見れないユーザーからの検索", async () => {
    const res = await FETCH({
      path: "/message/search?channelId=TESTCHANNEL3",
      method: "GET",
      useSecondaryUser: true,
    });
    const t = await res.text();
    expect(t).toBe("You are not allowed to view this channel");
    expect(res.status).toBe(403);
    expect(res.ok).toBeFalse();
  });

  it("channelId未指定時は閲覧不可チャンネルのメッセージが除外される", async () => {
    const resExcluded = await FETCH({
      path: "/message/search?content=Secret",
      method: "GET",
      useSecondaryUser: true,
    });
    const jExcluded = await resExcluded.json();
    expect(resExcluded.ok).toBeTrue();
    expect(jExcluded.data.length).toBe(0);

    const resAllowed = await FETCH({
      path: "/message/search?content=Secret",
      method: "GET",
    });
    const jAllowed = await resAllowed.json();
    expect(resAllowed.ok).toBeTrue();
    expect(
      jAllowed.data.some((m: { id: string }) => m.id === "TESTMESSAGE3"),
    ).toBeTrue();
  });

  it("channelId未指定時は作成者・参加済み・複数ロール中1一致・manageServerの経路で閲覧できる", async () => {
    const marker = "SEARCH_VISIBILITY_MARKER";
    const roleIds = ["SEARCH_VIS_ROLE_A", "SEARCH_VIS_ROLE_B"];
    const channelIds = [
      "SEARCH_VIS_CH_CREATOR",
      "SEARCH_VIS_CH_JOINED",
      "SEARCH_VIS_CH_MULTI",
    ];
    const messageIds = [
      "SEARCH_VIS_MSG_CREATOR",
      "SEARCH_VIS_MSG_JOINED",
      "SEARCH_VIS_MSG_MULTI",
    ];

    await db.insert(roleInfos).values([
      {
        id: "SEARCH_VIS_ROLE_A",
        name: "Search Visibility Role A",
        createdUserId: "SYSTEM",
      },
      {
        id: "SEARCH_VIS_ROLE_B",
        name: "Search Visibility Role B",
        createdUserId: "SYSTEM",
      },
    ]);
    await db.insert(channels).values([
      {
        id: "SEARCH_VIS_CH_CREATOR",
        name: "Search Visibility Creator",
        description: "",
        createdUserId: "TESTUSER2",
      },
      {
        id: "SEARCH_VIS_CH_JOINED",
        name: "Search Visibility Joined",
        description: "",
        createdUserId: "SYSTEM",
      },
      {
        id: "SEARCH_VIS_CH_MULTI",
        name: "Search Visibility Multi",
        description: "",
        createdUserId: "SYSTEM",
      },
    ]);
    await db.insert(channelViewableRoles).values([
      { channelId: "SEARCH_VIS_CH_CREATOR", roleId: "SEARCH_VIS_ROLE_A" },
      { channelId: "SEARCH_VIS_CH_JOINED", roleId: "SEARCH_VIS_ROLE_A" },
      { channelId: "SEARCH_VIS_CH_MULTI", roleId: "SEARCH_VIS_ROLE_A" },
      { channelId: "SEARCH_VIS_CH_MULTI", roleId: "SEARCH_VIS_ROLE_B" },
    ]);
    await db.insert(channelJoins).values({
      userId: "TESTUSER2",
      channelId: "SEARCH_VIS_CH_JOINED",
    });
    await db.insert(messages).values([
      {
        id: "SEARCH_VIS_MSG_CREATOR",
        channelId: "SEARCH_VIS_CH_CREATOR",
        content: `${marker} creator`,
        userId: "SYSTEM",
      },
      {
        id: "SEARCH_VIS_MSG_JOINED",
        channelId: "SEARCH_VIS_CH_JOINED",
        content: `${marker} joined`,
        userId: "SYSTEM",
      },
      {
        id: "SEARCH_VIS_MSG_MULTI",
        channelId: "SEARCH_VIS_CH_MULTI",
        content: `${marker} multi`,
        userId: "SYSTEM",
      },
    ]);

    try {
      // ロール非保持のTESTUSER2は作成者・参加済みチャンネルのみヒットする
      const resBefore = await FETCH({
        path: `/message/search?content=${marker}`,
        method: "GET",
        useSecondaryUser: true,
      });
      const jBefore = await resBefore.json();
      expect(resBefore.ok).toBeTrue();
      expect(
        jBefore.data.map((m: { channelId: string }) => m.channelId).sort(),
      ).toEqual(["SEARCH_VIS_CH_CREATOR", "SEARCH_VIS_CH_JOINED"]);

      // 複数制限ロールのうち1つだけ付与するとSEARCH_VIS_CH_MULTIもヒットする
      await db.insert(roleLinks).values({
        userId: "TESTUSER2",
        roleId: "SEARCH_VIS_ROLE_B",
      });
      const resWithRole = await FETCH({
        path: `/message/search?content=${marker}`,
        method: "GET",
        useSecondaryUser: true,
      });
      const jWithRole = await resWithRole.json();
      expect(resWithRole.ok).toBeTrue();
      expect(
        jWithRole.data.map((m: { channelId: string }) => m.channelId).sort(),
      ).toEqual([...channelIds].sort());

      // manageServer保持のADMINUSERは未参加・非作成・制限ロール非保持でも全件ヒットする
      const resAdmin = await FETCH({
        path: `/message/search?content=${marker}`,
        method: "GET",
        useAdminUser: true,
      });
      const jAdmin = await resAdmin.json();
      expect(resAdmin.ok).toBeTrue();
      expect(
        jAdmin.data.map((m: { channelId: string }) => m.channelId).sort(),
      ).toEqual([...channelIds].sort());
    } finally {
      await db.delete(messages).where(inArray(messages.id, messageIds));
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER2"),
            eq(channelJoins.channelId, "SEARCH_VIS_CH_JOINED"),
          ),
        );
      await db
        .delete(channelViewableRoles)
        .where(inArray(channelViewableRoles.channelId, channelIds));
      await db
        .delete(roleLinks)
        .where(
          and(
            eq(roleLinks.userId, "TESTUSER2"),
            eq(roleLinks.roleId, "SEARCH_VIS_ROLE_B"),
          ),
        );
      await db.delete(channels).where(inArray(channels.id, channelIds));
      await db.delete(roleInfos).where(inArray(roleInfos.id, roleIds));
    }
  });
});

describe("/message/file/upload", async () => {
  it("存在しないファイル", async () => {
    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
      },
    });
    const t = await res.text();
    expect(t).toBe("File is required");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });

  it("正常", async () => {
    const formData = new FormData();
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const pngBuffer = Buffer.from(pngBase64, "base64");
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File([pngBuffer], "test.png", { type: "image/png" }),
    );

    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
    });
    const j = await res.json();
    expect(j.message).toBe("File uploaded");
    expect(j.data.fileId.id).toBeString();
  });

  it("未参加のチャンネルへアップロード", async () => {
    const formData = new FormData();
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const pngBuffer = Buffer.from(pngBase64, "base64");
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File([pngBuffer], "test.png", { type: "image/png" }),
    );

    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
      useSecondaryUser: true,
    });
    expect(res.ok).toBeFalse();
  });

  it("危険なファイル種別(text/html)は拒否される(格納型XSS対策)", async () => {
    const formData = new FormData();
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File(["<script>alert(1)</script>"], "evil.html", {
        type: "text/html",
      }),
    );

    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
    });
    const t = await res.text();
    expect(res.status).toBe(400);
    expect(t).toBe("File type is invalid");
  });

  it("ホワイトリスト内の非画像ファイルはアップロードできる", async () => {
    const formData = new FormData();
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File(["hello world"], "note.txt", { type: "text/plain" }),
    );

    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
    });
    const j = await res.json();
    expect(j.message).toBe("File uploaded");
    expect(j.data.fileId.id).toBeString();
  });

  it("HTMLを画像(image/png)と偽装しても保存されない", async () => {
    const formData = new FormData();
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File(["<script>alert(1)</script>"], "evil.png", {
        type: "image/png",
      }),
    );

    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
    });
    // sharp が画像として解釈できず、HTMLの生バイトは保存されず 400 で拒否される
    expect(res.ok).toBeFalse();
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("File type is invalid");
  });

  it("SVG(image/svg+xml)はWebPに再エンコードされスクリプトが無効化される", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>`;
    const formData = new FormData();
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File([svg], "evil.svg", { type: "image/svg+xml" }),
    );

    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
    });
    const j = await res.json();
    expect(j.message).toBe("File uploaded");
    const fileId = j.data.fileId.id;

    const getRes = await FETCH({
      path: `/message/file/${fileId}`,
      method: "GET",
    });
    // SVG として配信されず、WebP にラスタライズされる
    expect(getRes.headers.get("content-type")).toBe("image/webp");
  });

  it("HTMLをtext/plainと偽装しても実行可能な型で配信されない", async () => {
    const payload = "<script>alert(1)</script>";
    const formData = new FormData();
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File([payload], "evil.txt", { type: "text/plain" }),
    );

    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
    });
    const j = await res.json();
    expect(j.message).toBe("File uploaded");
    const fileId = j.data.fileId.id;

    const getRes = await FETCH({
      path: `/message/file/${fileId}`,
      method: "GET",
    });
    // HTMLとして解釈されないこと、ダウンロード扱いになることを確認
    const contentType = getRes.headers.get("content-type");
    expect(contentType?.startsWith("text/plain")).toBe(true);
    expect(getRes.headers.get("content-disposition")).toBe("attachment");
    expect(getRes.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await getRes.text();
    expect(body).toBe(payload);
  });
});

describe("/message/file/get", async () => {
  let TEST_FILEID_FOR_GET = "";
  let TEST_FILEID_FOR_PRIVATE_CHANNEL = "";
  beforeAll(async () => {
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const pngBuffer = Buffer.from(pngBase64, "base64");

    let j = null;

    const formData1 = new FormData();
    formData1.append("channelId", "TESTCHANNEL1");
    formData1.append(
      "file",
      new File([pngBuffer], "test.png", { type: "image/png" }),
    );
    const res1 = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData1,
    });
    j = await res1.json();
    TEST_FILEID_FOR_GET = j.data.fileId.id;
    j = null;

    // TESTCHANNEL3はTESTUSERも参加していないためファイルアップロードするためにわざわざ参加
    await db.insert(channelJoins).values({
      userId: "TESTUSER",
      channelId: "TESTCHANNEL3",
    });
    const formData2 = new FormData();
    formData2.append("channelId", "TESTCHANNEL3"); //プライベートであるTESTCHANNEL3指定
    formData2.append(
      "file",
      new File([pngBuffer], "test.png", { type: "image/png" }),
    );
    const res2 = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData2,
    });
    j = await res2.json();
    TEST_FILEID_FOR_PRIVATE_CHANNEL = j.data.fileId.id;
    await db
      .delete(channelJoins)
      .where(
        and(
          eq(channelJoins.userId, "TESTUSER"),
          eq(channelJoins.channelId, "TESTCHANNEL3"),
        ),
      );
  });

  it("正常", async () => {
    const res = await FETCH({
      path: `/message/file/${TEST_FILEID_FOR_GET}`,
      method: "GET",
    });
    const buf = await res.arrayBuffer();
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toBe("private, max-age=604800");
    expect(res.headers.get("content-disposition")).toBe("attachment");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(buf).toBeObject();
  });

  it("参加していなくても他チャンネルのファイルを見られる", async () => {
    const res = await FETCH({
      path: `/message/file/${TEST_FILEID_FOR_GET}`,
      method: "GET",
      useSecondaryUser: true,
    });
    expect(res.ok).toBeTrue();
  });

  it("プライベートチャンネルのファイルにアクセス", async () => {
    const res = await FETCH({
      path: `/message/file/${TEST_FILEID_FOR_PRIVATE_CHANNEL}`,
      method: "GET",
      useSecondaryUser: true,
    });
    expect(res.ok).toBeFalse();
  });
});

describe("/message/url-thumbnail", () => {
  it("GET: サムネイル取得成功", async () => {
    const testUrl = `https://example.com/thumbnail-${crypto.randomUUID()}.png`;
    const sampleImg = await Bun.file(
      "./STORAGE/icon/default.png",
    ).arrayBuffer();
    const restore = mockFetchFor(testUrl, sampleImg, "image/png");

    try {
      const res = await FETCH({
        path: `/message/url-thumbnail?targetUrl=${encodeURIComponent(testUrl)}`,
        method: "GET",
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/webp");
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=604800");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Content-Disposition")).toBe("attachment");

      // 未キャッシュ時のDB登録もここで確認する
      const record = db
        .select()
        .from(messageUrlPreviewThumbnails)
        .where(eq(messageUrlPreviewThumbnails.url, testUrl))
        .get();
      expect(record).not.toBeUndefined();

      await cleanupThumbnail(testUrl);
    } finally {
      restore();
    }
  });

  it("GET: サムネイル取得失敗時 400", async () => {
    const testUrl = `https://example.com/404-${crypto.randomUUID()}.png`;
    const restore = mockFetchFor(testUrl, "Not found", "text/plain", 404);

    try {
      const res = await FETCH({
        path: `/message/url-thumbnail?targetUrl=${encodeURIComponent(testUrl)}`,
        method: "GET",
      });
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("Failed to fetch thumbnail");
    } finally {
      restore();
    }
  });

  it("forFavicon=true時: 512px / 32pxに縮小されたwebpで保存される", async () => {
    const normalUrl = `https://example.com/normal-${crypto.randomUUID()}.png`;
    const faviconUrl = `https://example.com/favicon-${crypto.randomUUID()}.png`;
    const bigPng = await sharp({
      create: {
        width: 1024,
        height: 1024,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .png()
      .toBuffer();
    const restoreNormal = mockFetchFor(normalUrl, bigPng.slice(0), "image/png");
    const restoreFavicon = mockFetchFor(
      faviconUrl,
      bigPng.slice(0),
      "image/png",
    );

    try {
      const normal = await ServiceMessage.GetUrlThumbnail(normalUrl, false);
      if (!normal) throw new Error("normal must not be null");
      const favicon = await ServiceMessage.GetUrlThumbnail(faviconUrl, true);
      if (!favicon) throw new Error("favicon must not be null");

      const normalSize = imageSize(new Uint8Array(await normal.arrayBuffer()));
      const faviconSize = imageSize(
        new Uint8Array(await favicon.arrayBuffer()),
      );
      expect(normalSize.width).toBe(512);
      expect(normalSize.height).toBe(512);
      expect(faviconSize.width).toBe(32);
      expect(faviconSize.height).toBe(32);

      await cleanupThumbnail(normalUrl, normal);
      await cleanupThumbnail(faviconUrl, favicon);
    } finally {
      restoreFavicon();
      restoreNormal();
    }
  });

  it("非画像Content-Typeは取得しない", async () => {
    const testUrl = `https://example.com/html-${crypto.randomUUID()}.png`;
    //デコード自体は可能なPNGを text/html として返し、Content-Type判定だけを検証する
    const sampleImg = await Bun.file(
      "./STORAGE/icon/default.png",
    ).arrayBuffer();
    const restore = mockFetchFor(testUrl, sampleImg, "text/html", 200);

    try {
      const res = await FETCH({
        path: `/message/url-thumbnail?targetUrl=${encodeURIComponent(testUrl)}`,
        method: "GET",
      });
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("Failed to fetch thumbnail");

      const record = db
        .select()
        .from(messageUrlPreviewThumbnails)
        .where(eq(messageUrlPreviewThumbnails.url, testUrl))
        .get();
      expect(record).toBeUndefined();
    } finally {
      restore();
    }
  });

  it("上限超過ボディは取得しない", async () => {
    const testUrl = `https://example.com/huge-${crypto.randomUUID()}.png`;
    const controlUrl = `https://example.com/under-limit-${crypto.randomUUID()}.png`;
    //末尾にpaddingを足したPNG (デコードは可能)。Content-Lengthが付かないストリームで渡す
    const basePng = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 1, g: 2, b: 3 },
      },
    })
      .png()
      .toBuffer();
    const streamOf = (buffer: Buffer) =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(buffer));
          controller.close();
        },
      });
    const restoreHuge = mockFetchFor(
      testUrl,
      streamOf(Buffer.concat([basePng, Buffer.alloc(6 * 1024 * 1024)])),
      "image/png",
    );
    const restoreControl = mockFetchFor(
      controlUrl,
      streamOf(Buffer.concat([basePng, Buffer.alloc(1024 * 1024)])),
      "image/png",
    );

    try {
      //上限未満なら同じpadding付きPNGが200になる (400がデコード失敗由来でないことの対照)
      const controlRes = await FETCH({
        path: `/message/url-thumbnail?targetUrl=${encodeURIComponent(controlUrl)}`,
        method: "GET",
      });
      expect(controlRes.status).toBe(200);
      await cleanupThumbnail(controlUrl);

      const res = await FETCH({
        path: `/message/url-thumbnail?targetUrl=${encodeURIComponent(testUrl)}`,
        method: "GET",
      });
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("Failed to fetch thumbnail");
    } finally {
      restoreControl();
      restoreHuge();
    }
  });

  it("リダイレクト先が内部IP: 追従せずnull", async () => {
    const testUrl = `https://example.com/redirect-${crypto.randomUUID()}.png`;
    const evil = "http://169.254.169.254/latest/meta-data/";
    const fetched: string[] = [];
    // biome-ignore lint/suspicious/noExplicitAny: fetchスタブの引数検査用
    let fetchInit: any;
    const originalFetch = globalThis.fetch;
    const originalLookup = Bun.dns.lookup;
    Bun.dns.lookup = (async (hostname: string) =>
      hostname === "example.com"
        ? [{ address: "93.184.216.34", family: 4, ttl: 0 }] // 実通信なし (fetchスタブ済み)
        : originalLookup(hostname)) as typeof Bun.dns.lookup;
    globalThis.fetch = (async (input: string | URL | Request, init?: any) => {
      fetched.push(input.toString());
      fetchInit = init;
      // FetchSafeはIP直結URLに書き換えるためhost部分で判定する
      if (input.toString().includes("93.184.216.34")) {
        return new Response(null, {
          status: 302,
          headers: { Location: evil },
        });
      }
      return new Response("blocked", { status: 500 });
    }) as typeof fetch;

    try {
      const file = await ServiceMessage.GetUrlThumbnail(testUrl, false);
      expect(file).toBeNull();
      expect(fetched).not.toContain(evil);
      // 自動追従 (デフォルト) では検証前に内部へ飛ぶため manual 必須
      expect(fetchInit?.redirect).toBe("manual");
    } finally {
      globalThis.fetch = originalFetch;
      Bun.dns.lookup = originalLookup;
    }
  });

  it("SVG時: 変換せずsvgのまま保存される", async () => {
    const testUrl = `https://example.com/image-${crypto.randomUUID()}.svg`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"/>`;
    const restore = mockFetchFor(testUrl, svg, "image/svg+xml");

    try {
      const file = await ServiceMessage.GetUrlThumbnail(testUrl, false);
      if (!file) throw new Error("file must not be null");

      expect(await file.exists()).toBeTrue();
      expect(file.name?.endsWith(".svg")).toBeTrue();
      expect(await file.text()).toBe(svg);

      await cleanupThumbnail(testUrl, file);
    } finally {
      restore();
    }
  });
});

describe("/message/inbox", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/inbox",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched inbox");
    expect(j.data).toBeArray();
    expect(j.data.length).toBe(1);
    expect(j.data[0].messageId).toBe("TESTMESSAGE1");
  });
});

describe("/message/inbox/read", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/inbox/read",
      method: "POST",
      body: {
        messageId: "TESTMESSAGE1",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Inbox read");
    expect(j.data).toBe("TESTMESSAGE1");
  });

  it("存在しないメッセージId", async () => {
    const res = await FETCH({
      path: "/message/inbox/read",
      method: "POST",
      body: {
        messageId: "TESTMESSAGE999",
      },
    });
    const t = await res.text();
    expect(t).toBe("Inbox not found");
  });
});

describe("/message/inbox/clear", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/inbox/clear",
      method: "POST",
      useSecondaryUser: true,
    });
    const j = await res.json();
    expect(j.message).toBe("Inbox cleared");
  });
});

describe("/message/emoji-reaction", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/emoji-reaction",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        messageId: "TESTMESSAGE1",
        emojiCode: "robot",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message reacted.");
    expect(j.data.emojiCode).toBe("robot");
  });

  it("見れないメッセージへのリアクション", async () => {
    const res = await FETCH({
      path: "/message/emoji-reaction",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL3",
        messageId: "TESTMESSAGE3",
        emojiCode: "robot",
      },
      useSecondaryUser: true,
    });
    const t = await res.text();
    expect(t).toBe("Message not found");
  });

  it("同じメッセに同じリアクション", async () => {
    const res = await FETCH({
      path: "/message/emoji-reaction",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        messageId: "TESTMESSAGE1",
        emojiCode: "robot",
      },
    });
    const t = await res.text();
    expect(t).toBe("You already reacted this message");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });

  it("存在しないメッセージ", async () => {
    const res = await FETCH({
      path: "/message/emoji-reaction",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        messageId: "TESTMESSAGE999",
        emojiCode: "robot",
      },
    });
    const t = await res.text();
    expect(t).toBe("Message not found");
    expect(res.status).toBe(404);
    expect(res.ok).toBeFalse();
  });
});

describe("/message/who-reacted", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/who-reacted?messageId=TESTMESSAGE1&emojiCode=robot",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched reactions");
    expect(j.data).toBeArray();
    expect(j.data.length).toBeGreaterThan(0);
    expect(j.data[0]).toBe("TESTUSER");
  });

  it("ついていないリアクション", async () => {
    const res = await FETCH({
      path: "/message/who-reacted?messageId=TESTMESSAGE1&emojiCode=smile",
      method: "GET",
    });
    const j = await res.json();
    expect(j.message).toBe("Fetched reactions");
    expect(j.data).toBeArray();
    expect(j.data.length).toBe(0);
  });

  it("存在しないメッセージ", async () => {
    const res = await FETCH({
      path: "/message/who-reacted?messageId=TESTMESSAGE999&emojiCode=robot",
      method: "GET",
    });
    const t = await res.text();
    expect(t).toBe("Message not found or is private");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });
});

describe("/message/delete-emoji-reaction", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/delete-emoji-reaction",
      method: "DELETE",
      body: {
        channelId: "TESTCHANNEL1",
        messageId: "TESTMESSAGE1",
        emojiCode: "robot",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Reaction deleted");
    expect(j.data).toContainKey("channelId");
    expect(j.data).toContainKey("messageId");
    expect(j.data).toContainKey("emojiCode");
    expect(j.data.emojiCode).toBe("robot");
  });

  it("同じリアクションを消そうとしてみる（存在しない）", async () => {
    const res = await FETCH({
      path: "/message/delete-emoji-reaction",
      method: "DELETE",
      body: {
        channelId: "TESTCHANNEL1",
        messageId: "TESTMESSAGE1",
        emojiCode: "robot",
      },
    });
    const t = await res.text();
    expect(t).toBe("Reaction does not exist");
  });

  it("存在しないメッセージ", async () => {
    const res = await FETCH({
      path: "/message/delete-emoji-reaction",
      method: "DELETE",
      body: {
        channelId: "TESTCHANNEL1",
        messageId: "TESTMESSAGE999",
        emojiCode: "robot",
      },
    });
    const t = await res.text();
    expect(t).toBe("Message not found");
  });
});

let TEST__MESSAGE_ID = "";
describe("/message/send", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Hello, world!",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    expect(j.data).toContainKey("id");
    expect(j.data).toContainKey("channelId");
    expect(j.data).toContainKey("content");
    expect(j.data.content).toBe("Hello, world!");
    TEST__MESSAGE_ID = j.data.id;
  });

  it("存在しないメッセージへの返信", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Hello, world!",
        replyingMessageId: "TESTMESSAGE999",
      },
    });
    const t = await res.text();
    expect(t).toBe("Replying message not found");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });

  it("正常 :: 返信先がチャンネル未参加なら返信通知を作成しない", async () => {
    //返信先となるユーザー(TESTUSER2)をTESTCHANNEL1へ一時参加させてメッセージを投稿
    await db
      .insert(channelJoins)
      .values({ userId: "TESTUSER2", channelId: "TESTCHANNEL1" });

    let sentId: string | undefined;
    let repliedId: string | undefined;
    try {
      const sent = await FETCH({
        path: "/message/send",
        method: "POST",
        useSecondaryUser: true,
        body: { channelId: "TESTCHANNEL1", message: "unjoined target" },
      });
      expect(sent.ok).toBeTrue();
      sentId = (await sent.json()).data.id;

      //投稿後に返信先ユーザーをチャンネルから外す
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER2"),
            eq(channelJoins.channelId, "TESTCHANNEL1"),
          ),
        );

      const replied = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: "reply to unjoined",
          replyingMessageId: sentId,
        },
      });
      expect(replied.ok).toBeTrue();
      const repliedIdValue: string = (await replied.json()).data.id;
      repliedId = repliedIdValue;

      //未参加のユーザーへ返信通知は作られない
      const rows = await db
        .select()
        .from(inboxes)
        .where(
          and(
            eq(inboxes.userId, "TESTUSER2"),
            eq(inboxes.messageId, repliedIdValue),
          ),
        );
      expect(rows.length).toBe(0);
    } finally {
      //後始末(通知→メッセージの順でFKを満たす)
      if (repliedId)
        await db.delete(inboxes).where(eq(inboxes.messageId, repliedId));
      if (repliedId)
        await db.delete(messages).where(eq(messages.id, repliedId));
      if (sentId) await db.delete(messages).where(eq(messages.id, sentId));
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER2"),
            eq(channelJoins.channelId, "TESTCHANNEL1"),
          ),
        );
    }
  });

  it("正常 :: 返信は返信先の送信者へ返信通知を作成する", async () => {
    //返信者(TESTUSER2)はTESTCHANNEL1未参加のため一時的に参加させる
    await db
      .insert(channelJoins)
      .values({ userId: "TESTUSER2", channelId: "TESTCHANNEL1" });

    try {
      //返信先となるメッセージを作成
      const sent = await FETCH({
        path: "/message/send",
        method: "POST",
        body: { channelId: "TESTCHANNEL1", message: "reply target" },
      });
      const sentId = (await sent.json()).data.id;

      //別ユーザーで返信
      const replied = await FETCH({
        path: "/message/send",
        method: "POST",
        useSecondaryUser: true,
        body: {
          channelId: "TESTCHANNEL1",
          message: "reply body",
          replyingMessageId: sentId,
        },
      });
      expect(replied.status).toBe(200);
      const repliedId = (await replied.json()).data.id;

      //返信先の送信者(TESTUSER)へtype=replyの通知が1件作られているはず
      const rows = await db
        .select()
        .from(inboxes)
        .where(
          and(eq(inboxes.userId, "TESTUSER"), eq(inboxes.messageId, repliedId)),
        );
      expect(rows.length).toBe(1);
      expect(rows[0].type).toBe("reply");
      //チャンネル削除で通知も消えるよう、通知はチャンネルIdを保持する
      expect(rows[0].channelId).toBe("TESTCHANNEL1");

      //後続テストへ影響しないよう後始末(通知→メッセージの順でFKを満たす)
      await db.delete(inboxes).where(eq(inboxes.messageId, repliedId));
      await db.delete(messages).where(eq(messages.id, repliedId));
      await db.delete(messages).where(eq(messages.id, sentId));
    } finally {
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER2"),
            eq(channelJoins.channelId, "TESTCHANNEL1"),
          ),
        );
    }
  });

  it("正常 :: メンション相手と返信先が同一ユーザーの場合は通知が1件だけ", async () => {
    //返信者(TESTUSER2)はTESTCHANNEL1未参加のため一時的に参加させる
    await db
      .insert(channelJoins)
      .values({ userId: "TESTUSER2", channelId: "TESTCHANNEL1" });

    let sentId: string | undefined;
    let repliedId: string | undefined;
    try {
      //返信先となるメッセージ(TESTUSER2が送信)
      const sent = await FETCH({
        path: "/message/send",
        method: "POST",
        useSecondaryUser: true,
        body: {
          channelId: "TESTCHANNEL1",
          message: "mention and reply target",
        },
      });
      sentId = (await sent.json()).data.id;

      //同一ユーザーへメンションしつつ返信する
      //  InboxのPKは(messageId,userId)なのでmention行とreply行が衝突する
      const replied = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: "@<TESTUSER2> reply and mention",
          replyingMessageId: sentId,
        },
      });
      expect(replied.status).toBe(200);
      const repliedIdValue: string = (await replied.json()).data.id;
      repliedId = repliedIdValue;

      //通知は1件。type=mentionが優先される
      const rows = await db
        .select()
        .from(inboxes)
        .where(
          and(
            eq(inboxes.userId, "TESTUSER2"),
            eq(inboxes.messageId, repliedIdValue),
          ),
        );
      expect(rows.length).toBe(1);
      expect(rows[0].type).toBe("mention");
    } finally {
      //後始末(通知→メッセージの順でFKを満たす)
      if (repliedId)
        await db.delete(inboxes).where(eq(inboxes.messageId, repliedId));
      if (repliedId)
        await db.delete(messages).where(eq(messages.id, repliedId));
      if (sentId) await db.delete(messages).where(eq(messages.id, sentId));
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER2"),
            eq(channelJoins.channelId, "TESTCHANNEL1"),
          ),
        );
    }
  });

  it("制限を超える長さのメッセージ", async () => {
    //一時的
    const backup = structuredClone(GIRACLE_SERVER_CONFIG).MessageMaxLength;
    GIRACLE_SERVER_CONFIG.MessageMaxLength = 10;
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Hello, world! Is this too long?",
      },
    });
    expect(res.ok).toBeFalse();

    //戻す
    GIRACLE_SERVER_CONFIG.MessageMaxLength = backup;
  });

  it("空白のみ送信", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "",
      },
    });
    const t = await res.text();
    expect(t).toBe("Message is empty");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });

  it("同じユーザーに対し２回以上メンション", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "@<TESTUSER> @<TESTUSER> test",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    expect(res.status).toBe(200);

    const targetInbox = await db
      .select()
      .from(inboxes)
      .where(eq(inboxes.userId, "TESTUSER"));
    //上記テストで追加されたinbox1件だけになっているはず
    expect(targetInbox.length).toBe(1);
  });

  it("存在しないユーザーへのメンションはinboxに保存されない", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "@<GHOSTUSER999> hello",
      },
    });
    const j = await res.json();
    expect(res.ok).toBeTrue();
    expect(j.message).toBe("Message sent");

    //架空ユーザーのinboxデータが作られていないことを確認
    const ghostInbox = await db
      .select()
      .from(inboxes)
      .where(eq(inboxes.userId, "GHOSTUSER999"));
    expect(ghostInbox.length).toBe(0);
  });

  it("チャンネルに参加していないユーザーへのメンション", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "@<TESTUSER2> hello",
      },
    });
    const j = await res.json();
    expect(res.ok).toBeTrue();
    expect(j.message).toBe("Message sent");

    //第２ユーザーのInboxは上記の`/message/inbox/clear`で削除しているため0のはず
    const secondaryInbox = await db
      .select()
      .from(inboxes)
      .where(eq(inboxes.userId, "TESTUSER2"));
    expect(secondaryInbox.length).toBe(0);
  });

  it("チャンネル未参加ユーザーはメンション通知対象から除外される", async () => {
    //参加者(TESTUSER)と未参加者(TESTUSER2)の両方にメンションしたメッセージを保存
    const saved = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER",
        content: "@<TESTUSER> @<TESTUSER2> hi",
      })
      .returning();
    const messageSaved = saved[0];

    try {
      //通知対象(戻り値)は参加者のみで、未参加のTESTUSER2は含まれない
      const targets = await ServiceMessage.addToInbox(
        messageSaved.id,
        messageSaved.content,
        messageSaved.channelId,
      );
      expect(targets).toEqual(["TESTUSER"]);
    } finally {
      await db.delete(inboxes).where(eq(inboxes.messageId, messageSaved.id));
      await db.delete(messages).where(eq(messages.id, messageSaved.id));
    }
  });

  it("削除済みユーザーはメンション通知対象から除外される", async () => {
    //削除済みでもChannelJoin行は残るため、メンション対象から外れることを確認する
    await db
      .insert(channelJoins)
      .values({ userId: "TESTUSER2", channelId: "TESTCHANNEL1" })
      .onConflictDoNothing();
    await db
      .update(users)
      .set({ isDeleted: true })
      .where(eq(users.id, "TESTUSER2"));

    const saved = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER",
        content: "@<TESTUSER> @<TESTUSER2> hi",
      })
      .returning();
    const messageSaved = saved[0];

    try {
      const targets = await ServiceMessage.addToInbox(
        messageSaved.id,
        messageSaved.content,
        messageSaved.channelId,
      );
      //削除済みTESTUSER2は通知対象にならない
      expect(targets).toEqual(["TESTUSER"]);

      const deletedInbox = await db
        .select()
        .from(inboxes)
        .where(
          and(
            eq(inboxes.userId, "TESTUSER2"),
            eq(inboxes.messageId, messageSaved.id),
          ),
        );
      expect(deletedInbox.length).toBe(0);
    } finally {
      await db.delete(inboxes).where(eq(inboxes.messageId, messageSaved.id));
      await db.delete(messages).where(eq(messages.id, messageSaved.id));
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER2"),
            eq(channelJoins.channelId, "TESTCHANNEL1"),
          ),
        );
      await db
        .update(users)
        .set({ isDeleted: false })
        .where(eq(users.id, "TESTUSER2"));
    }
  });

  it("正常 :: URL含むメッセージ送信", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Check this out https://example.com",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    // afterResponseは非同期で動くため少し待つ
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.message).toBe("Fetched message");
    expect(getJ.data.MessageUrlPreview).toBeArray();
    expect(getJ.data.MessageUrlPreview.length).toBeGreaterThan(0);
    expect(getJ.data.MessageUrlPreview[0].url).toBe("https://example.com");
    expect(getJ.data.MessageUrlPreview[0].title).toBe("Mock OG Title");
  });

  it("IPアドレスのURL含むメッセージ送信", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Check this out http://1.2.3.4",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.message).toBe("Fetched message");
    expect(getJ.data.MessageUrlPreview).toBeArray();
    expect(getJ.data.MessageUrlPreview.length).toBe(0);
  });

  it("XのURL含むメッセージ送信", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Check this out https://twitter.com/TEST/status/00000000",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.message).toBe("Fetched message");
    expect(getJ.data.MessageUrlPreview).toBeArray();
    expect(getJ.data.MessageUrlPreview.length).toBe(1);
    expect(getJ.data.MessageUrlPreview[0].url).toBe(
      "https://fxtwitter.com/TEST/status/00000000",
    );
  });

  it("複数URL含むメッセージ送信", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "https://example.com https://example.org",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.MessageUrlPreview.length).toBe(2);
  });

  it("インラインコード内のURLはプレビューしない", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "`https://example.com` はサンプルです",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.MessageUrlPreview.length).toBe(0);
  });

  it("コードブロック内のURLはプレビューしない", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "```\nhttps://example.com\nhttps://example.org\n```",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.MessageUrlPreview.length).toBe(0);
  });

  it("コードスニペット外のURLのみプレビューする", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "`https://example.com` と https://example.org",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.MessageUrlPreview.length).toBe(1);
    expect(getJ.data.MessageUrlPreview[0].url).toBe("https://example.org");
  });

  it("同一URL重複記載メッセージ送信（Setによりdedupeされ1件のみ）", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "https://example.com https://example.com",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.MessageUrlPreview.length).toBe(1);
    expect(getJ.data.MessageUrlPreview[0].url).toBe("https://example.com");
  });

  it("ogsがエラーを返すURL含むメッセージ送信（プレビュー未挿入）", async () => {
    safeFetchStubs.set("https://example.com/ogs-error", {
      status: 200,
      body: "<html><head></head><body>ogs-error-marker</body></html>",
    });

    try {
      const res = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: "Check this out https://example.com/ogs-error",
        },
      });
      const j = await res.json();
      expect(j.message).toBe("Message sent");
      await Bun.sleep(500);

      const getRes = await FETCH({
        path: `/message/${j.data.id}`,
        method: "GET",
      });
      const getJ = await getRes.json();
      expect(getJ.data.MessageUrlPreview.length).toBe(0);
    } finally {
      safeFetchStubs.clear();
    }
  });

  // プレビュー保存前にメッセージが消えていると insertMany がFK制約違反で失敗する回帰テスト
  it("プレビュー保存前にメッセージが削除されてもクラッシュしない", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Check this out https://example.com",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");

    // afterResponse(setImmediate)より前に削除し、insertMany時に存在しない状態を作る
    await db.delete(messages).where(eq(messages.id, j.data.id));
    await Bun.sleep(500);

    expect(
      await db.query.messageUrlPreviews.findFirst({
        where: eq(messageUrlPreviews.messageId, j.data.id),
      }),
    ).toBeUndefined();
  });

  // HTML読み込み上限 (2MB) の境界。上限超過は失敗扱いでプレビューを作らない
  // 巨大HTML/gzip bombによるOOM対策の回帰テスト
  const HTML_BYTE_LIMIT = 2 * 1024 * 1024;
  for (const [label, bodySize, expectedCount] of [
    ["上限ちょうど", HTML_BYTE_LIMIT, 1],
    ["上限超過", HTML_BYTE_LIMIT + 1, 0],
  ] as const) {
    it(`HTML最大サイズ :: ${label}はプレビュー${expectedCount === 1 ? "作成" : "未作成"}`, async () => {
      const targetUrl = `https://example.com/limit-${bodySize}`;
      safeFetchStubs.set(targetUrl, {
        status: 200,
        body: "x".repeat(bodySize),
      });

      try {
        const res = await FETCH({
          path: "/message/send",
          method: "POST",
          body: {
            channelId: "TESTCHANNEL1",
            message: `Check this out ${targetUrl}`,
          },
        });
        const j = await res.json();
        await Bun.sleep(500);

        const getJ = await (
          await FETCH({ path: `/message/${j.data.id}`, method: "GET" })
        ).json();
        expect(getJ.data.MessageUrlPreview.length).toBe(expectedCount);
      } finally {
        safeFetchStubs.clear();
      }
    });
  }

  it("Twitter・IP・通常URL混在メッセージ送信（IPのみ除外・Twitterはfxtwitter変換）", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message:
          "https://twitter.com/TEST/status/00000000 http://1.2.3.4 https://example.com",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getRes = await FETCH({
      path: `/message/${j.data.id}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.MessageUrlPreview.length).toBe(2);
    const urls = getJ.data.MessageUrlPreview.map((p: { url: string }) => p.url);
    expect(urls).toContain("https://fxtwitter.com/TEST/status/00000000");
    expect(urls).toContain("https://example.com");
  });

  // 外部fetch増幅対策: 1メッセージあたりのプレビュー生成は10件まで
  // 11件以上のURLを含んでもメッセージ自体は全文保存される
  it("11件以上のURL含むメッセージ送信（保存は全文・プレビューは10件まで）", async () => {
    const urls = Array.from(
      { length: 12 },
      (_, i) => `https://example.com/many/${i}`,
    );
    const content = urls.join(" ");

    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: { channelId: "TESTCHANNEL1", message: content },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");
    await Bun.sleep(500);

    const getJ = await (
      await FETCH({ path: `/message/${j.data.id}`, method: "GET" })
    ).json();
    expect(getJ.data.content).toBe(content);

    const previewUrls = getJ.data.MessageUrlPreview.map(
      (p: { url: string }) => p.url,
    ).sort();
    expect(previewUrls).toEqual(urls.slice(0, 10).sort());
  });

  // SSRF対策: IPv4の異表記がプレビュー対象にならないこと
  const ssrfBlockedUrls = [
    "http://2130706433/", // 10進表記 = 127.0.0.1
    "http://0177.0.0.1/", // 8進表記 = 127.0.0.1
    "http://0x7f.1/", // 16進表記 = 127.0.0.1
    "http://127.1/", // 短縮表記 = 127.0.0.1
    "http://8.8.8.8/", // パブリックIPも一律スキップされる仕様
    "http://999.999.999.999/", // 範囲外の数値によるIP風不正URL (クラッシュしないことの確認)
  ];
  for (const blockedUrl of ssrfBlockedUrls) {
    it(`SSRF対策 :: ${blockedUrl} はプレビュー取得されない`, async () => {
      const res = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: `Check this out ${blockedUrl}`,
        },
      });
      expect(res.ok).toBeTrue();
      const j = await res.json();
      expect(j.message).toBe("Message sent");

      await Bun.sleep(500);

      const getRes = await FETCH({
        path: `/message/${j.data.id}`,
        method: "GET",
      });
      const getJ = await getRes.json();
      expect(getRes.ok).toBeTrue();
      expect(getJ.data.MessageUrlPreview.length).toBe(0);
    });
  }

  it("SSRF対策 :: OGP取得時にリダイレクト追従が無効化されている", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "Check this out https://example.com",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message sent");

    await Bun.sleep(500);

    expect(lastSafeFetchInit?.redirect).toBe("manual");
  });

  it("短縮URLは解決後の最終URLでプレビュー保存", async () => {
    const nonce = crypto.randomUUID();
    const shortUrl = `https://example.com/short-${nonce}`;
    const finalUrl = `https://example.com/final-${nonce}`;
    safeFetchStubs.set(shortUrl, { status: 302, location: finalUrl });

    try {
      const res = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: `Check this out ${shortUrl}`,
        },
      });
      const j = await res.json();
      expect(j.message).toBe("Message sent");
      await Bun.sleep(500);

      const getRes = await FETCH({
        path: `/message/${j.data.id}`,
        method: "GET",
      });
      const getJ = await getRes.json();
      expect(getJ.data.MessageUrlPreview.length).toBe(1);
      expect(getJ.data.MessageUrlPreview[0].url).toBe(finalUrl);
      // 追跡側もmanual
      expect(lastSafeFetchInit?.redirect).toBe("manual");
    } finally {
      safeFetchStubs.clear();
    }
  });

  it("fxtwitter変換済みは追跡せずそのまま取得", async () => {
    // fxtwitterは実在するとx.comへ302を返す。追跡除外の検証用に再現
    const fxtwitterUrl = "https://fxtwitter.com/TEST/status/00000000";
    // fxtwitterはOGP用HTMLを直接返す。追跡除外の検証用に200固定
    safeFetchStubs.set(fxtwitterUrl, {
      status: 200,
      body: "<html><head></head><body>fxtwitter-marker</body></html>",
    });

    try {
      const res = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: "Check this out https://twitter.com/TEST/status/00000000",
        },
      });
      const j = await res.json();
      expect(j.message).toBe("Message sent");
      await Bun.sleep(500);

      const getRes = await FETCH({
        path: `/message/${j.data.id}`,
        method: "GET",
      });
      const getJ = await getRes.json();
      expect(getJ.data.MessageUrlPreview.length).toBe(1);
      expect(getJ.data.MessageUrlPreview[0].url).toBe(fxtwitterUrl);
    } finally {
      safeFetchStubs.clear();
    }
  });

  it("リダイレクト先が内部IPならスキップ", async () => {
    const nonce = crypto.randomUUID();
    const shortUrl = `https://example.com/evil-${nonce}`;
    safeFetchStubs.set(shortUrl, {
      status: 302,
      location: "http://169.254.169.254/latest/meta-data/",
    });

    try {
      const res = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: `Check this out ${shortUrl}`,
        },
      });
      const j = await res.json();
      expect(j.message).toBe("Message sent");
      await Bun.sleep(500);

      const getRes = await FETCH({
        path: `/message/${j.data.id}`,
        method: "GET",
      });
      const getJ = await getRes.json();
      expect(getJ.data.MessageUrlPreview.length).toBe(0);
    } finally {
      safeFetchStubs.clear();
    }
  });

  it("リダイレクト上限超過でスキップ", async () => {
    const nonce = crypto.randomUUID();
    const hops = [0, 1, 2, 3, 4].map(
      (i) => `https://example.com/hop${i}-${nonce}`,
    );
    hops.forEach((hop, i) => {
      if (i < hops.length - 1) {
        safeFetchStubs.set(hop, { status: 302, location: hops[i + 1] });
      }
    });

    try {
      const res = await FETCH({
        path: "/message/send",
        method: "POST",
        body: {
          channelId: "TESTCHANNEL1",
          message: `Check this out ${hops[0]}`,
        },
      });
      const j = await res.json();
      expect(j.message).toBe("Message sent");
      await Bun.sleep(500);

      const getRes = await FETCH({
        path: `/message/${j.data.id}`,
        method: "GET",
      });
      const getJ = await getRes.json();
      expect(getJ.data.MessageUrlPreview.length).toBe(0);
    } finally {
      safeFetchStubs.clear();
    }
  });
});

describe("/message/send :: fileIds検証", async () => {
  //自分でアップロードした未添付ファイルのId(正常系用)
  let TEST_FILEID_OWN = "";
  beforeAll(async () => {
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const pngBuffer = Buffer.from(pngBase64, "base64");
    const formData = new FormData();
    formData.append("channelId", "TESTCHANNEL1");
    formData.append(
      "file",
      new File([pngBuffer], "attach-test.png", { type: "image/png" }),
    );
    const res = await FETCH({
      path: "/message/file/upload",
      method: "POST",
      body: formData,
    });
    const j = await res.json();
    TEST_FILEID_OWN = j.data.fileId.id;
  });

  it("存在しないfileIdを添付", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "file test",
        fileIds: ["FILE_NOT_EXIST"],
      },
    });
    const t = await res.text();
    expect(res.ok).toBeFalse();
    expect(res.status).toBe(400);
    expect(t).toBe("Attached file not found");
  });

  it("他ユーザーがアップロードしたファイルを添付", async () => {
    //TESTUSER2名義のファイル情報を直接作成
    const [foreignFile] = await db
      .insert(messageFileAttached)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER2",
        actualFileName: "foreign.png",
        savedFileName: "foreign.png",
        size: 1,
        type: "image/png",
      })
      .returning();

    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "file test",
        fileIds: [foreignFile.id],
      },
    });
    const t = await res.text();
    expect(res.ok).toBeFalse();
    expect(res.status).toBe(400);
    expect(t).toBe("Invalid file attachment");
  });

  it("既に他メッセージへ添付済みのファイルを添付", async () => {
    //添付済み(messageId設定済み)のファイル情報を直接作成
    const [attachedFile] = await db
      .insert(messageFileAttached)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER",
        actualFileName: "attached.png",
        savedFileName: "attached.png",
        size: 1,
        type: "image/png",
        messageId: "TESTMESSAGE1",
      })
      .returning();

    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "file test",
        fileIds: [attachedFile.id],
      },
    });
    const t = await res.text();
    expect(res.ok).toBeFalse();
    expect(res.status).toBe(400);
    expect(t).toBe("Invalid file attachment");
  });

  it("正常 :: 自分の未添付ファイルを添付", async () => {
    const res = await FETCH({
      path: "/message/send",
      method: "POST",
      body: {
        channelId: "TESTCHANNEL1",
        message: "file attach ok",
        fileIds: [TEST_FILEID_OWN],
      },
    });
    const j = await res.json();
    expect(res.ok).toBeTrue();
    expect(j.message).toBe("Message sent");
    expect(j.data.MessageFileAttached).toBeArray();
    expect(j.data.MessageFileAttached[0].id).toBe(TEST_FILEID_OWN);
  });
});

describe("/message/edit", async () => {
  it("正常", async () => {
    const res = await FETCH({
      path: "/message/edit",
      method: "POST",
      body: {
        messageId: TEST__MESSAGE_ID,
        channelId: "TESTCHANNEL1",
        message: "Hello, world! (edited)",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message edited");
    expect(j.data).toContainKey("id");
    expect(j.data).toContainKey("channelId");
    expect(j.data).toContainKey("content");
    expect(j.data.content).toBe("Hello, world! (edited)");
    expect(j.data.isEdited).toBeTrue();
  });

  it("正常 :: URLを含めた編集", async () => {
    const res = await FETCH({
      path: "/message/edit",
      method: "POST",
      body: {
        messageId: TEST__MESSAGE_ID,
        channelId: "TESTCHANNEL1",
        message: "Hello, world! https://example.com (edited with link)",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message edited");
    expect(j.data.isEdited).toBeTrue();
    // afterResponseは非同期で動くため少し待つ
    await Bun.sleep(1000);

    const getRes = await FETCH({
      path: `/message/${TEST__MESSAGE_ID}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.message).toBe("Fetched message");
    expect(getJ.data.MessageUrlPreview).toBeArray();
    expect(getJ.data.MessageUrlPreview.length).toBeGreaterThan(0);
    expect(getJ.data.MessageUrlPreview[0].url).toBe("https://example.com");
    expect(getJ.data.MessageUrlPreview[0].title).toBe("Mock OG Title");
  });

  it("URLを含む編集からURLなし編集への変更（既存プレビュー削除）", async () => {
    const res = await FETCH({
      path: "/message/edit",
      method: "POST",
      body: {
        messageId: TEST__MESSAGE_ID,
        channelId: "TESTCHANNEL1",
        message: "Hello, world! (no link anymore)",
      },
    });
    const j = await res.json();
    expect(j.message).toBe("Message edited");
    await Bun.sleep(1000);

    const getRes = await FETCH({
      path: `/message/${TEST__MESSAGE_ID}`,
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.MessageUrlPreview).toBeArray();
    expect(getJ.data.MessageUrlPreview.length).toBe(0);
  });

  it("空白にしてみる", async () => {
    const res = await FETCH({
      path: "/message/edit",
      method: "POST",
      body: {
        messageId: TEST__MESSAGE_ID,
        channelId: "TESTCHANNEL1",
        message: "",
      },
    });
    const t = await res.text();
    expect(t).toBe("Message is empty");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });

  it("空白のみにしてみる", async () => {
    const res = await FETCH({
      path: "/message/edit",
      method: "POST",
      body: {
        messageId: TEST__MESSAGE_ID,
        channelId: "TESTCHANNEL1",
        message: "   ",
      },
    });
    const t = await res.text();
    expect(t).toBe("Message is empty");
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
  });

  it("存在しないメッセージ", async () => {
    const res = await FETCH({
      path: "/message/edit",
      method: "POST",
      body: {
        messageId: "TESTMESSAGE999",
        channelId: "TESTCHANNEL1",
        message: "Try to edit non-existent message",
      },
    });
    const t = await res.text();
    expect(t).toBe("Message not found");
    expect(res.status).toBe(404);
    expect(res.ok).toBeFalse();
  });
});

describe("/message/pin", async () => {
  it("正常 :: ピン留めされていないメッセージは isPinned が false", async () => {
    const [target] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER",
        content: "not pinned",
      })
      .returning();

    const res = await FETCH({ path: `/message/${target.id}`, method: "GET" });
    const j = await res.json();
    expect(j.data.isPinned).toBeFalse();
  });

  it("正常 :: メッセージをピン留めする", async () => {
    const res = await FETCH({
      path: "/message/pin",
      method: "POST",
      body: { messageId: "TESTMESSAGE1" },
    });
    const j = await res.json();
    expect(res.status).toBe(200);
    expect(j.message).toBe("Message pinned");
    expect(j.data.messageId).toBe("TESTMESSAGE1");
    expect(j.data.channelId).toBe("TESTCHANNEL1");
    expect(j.data.pinnedBy).toBe("TESTUSER");

    const pinned = await db.query.messagePinned.findFirst({
      where: eq(messagePinned.messageId, "TESTMESSAGE1"),
    });
    expect(pinned).toBeDefined();
    expect(pinned?.channelId).toBe("TESTCHANNEL1");
  });

  it("同じメッセージのピン留めはできない", async () => {
    const res = await FETCH({
      path: "/message/pin",
      method: "POST",
      body: { messageId: "TESTMESSAGE1" },
    });
    const t = await res.text();
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
    expect(t).toBe("Already pinned");
  });

  it("正常 :: ピン留め済みメッセージは isPinned が true", async () => {
    const res = await FETCH({ path: "/message/TESTMESSAGE1", method: "GET" });
    const j = await res.json();
    expect(j.message).toBe("Fetched message");
    expect(j.data.isPinned).toBeTrue();
  });

  it("存在しないメッセージ", async () => {
    const res = await FETCH({
      path: "/message/pin",
      method: "POST",
      body: { messageId: "TESTMESSAGE999" },
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });

  it("正常 :: メッセージのピンを外す", async () => {
    const res = await FETCH({
      path: "/message/pin",
      method: "DELETE",
      body: { messageId: "TESTMESSAGE1" },
    });
    const j = await res.json();
    expect(res.status).toBe(200);
    expect(j.message).toBe("Message unpinned");
    expect(j.data.messageId).toBe("TESTMESSAGE1");

    //DBからピンが消えている
    expect(
      await db.query.messagePinned.findFirst({
        where: eq(messagePinned.messageId, "TESTMESSAGE1"),
      }),
    ).toBeUndefined();

    //取得結果のisPinnedもfalseに戻る
    const getRes = await FETCH({
      path: "/message/TESTMESSAGE1",
      method: "GET",
    });
    const getJ = await getRes.json();
    expect(getJ.data.isPinned).toBeFalse();
  });

  it("すでに外されたメッセージを再度外そうとする", async () => {
    const res = await FETCH({
      path: "/message/pin",
      method: "DELETE",
      body: { messageId: "TESTMESSAGE1" },
    });
    const t = await res.text();
    expect(res.status).toBe(400);
    expect(res.ok).toBeFalse();
    expect(t).toBe("Message is not pinned");
  });

  it("存在しないメッセージのピン解除", async () => {
    const res = await FETCH({
      path: "/message/pin",
      method: "DELETE",
      body: { messageId: "TESTMESSAGE999" },
    });
    expect(res.status).toBe(404);
    expect(res.ok).toBeFalse();
    expect(await res.text()).toBe("Not found");
  });

  it("閲覧できないチャンネルのメッセージはピン留めできない", async () => {
    const [target] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL3",
        userId: "TESTUSER",
        content: "private channel pin target",
      })
      .returning();

    const res = await FETCH({
      path: "/message/pin",
      method: "POST",
      body: { messageId: target.id },
      useSecondaryUser: true,
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");

    //ピンは作られていない
    expect(
      await db.query.messagePinned.findFirst({
        where: eq(messagePinned.messageId, target.id),
      }),
    ).toBeUndefined();
  });

  it("閲覧できないチャンネルのピンは解除できない", async () => {
    const [target] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL3",
        userId: "TESTUSER",
        content: "private channel pinned message",
      })
      .returning();

    const pinned = await FETCH({
      path: "/message/pin",
      method: "POST",
      body: { messageId: target.id },
    });
    expect(pinned.status).toBe(200);

    const res = await FETCH({
      path: "/message/pin",
      method: "DELETE",
      body: { messageId: target.id },
      useSecondaryUser: true,
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");

    //ピンは残っている
    expect(
      await db.query.messagePinned.findFirst({
        where: eq(messagePinned.messageId, target.id),
      }),
    ).toBeDefined();

    //後片付け
    const cleanup = await FETCH({
      path: "/message/pin",
      method: "DELETE",
      body: { messageId: target.id },
    });
    expect(cleanup.status).toBe(200);
  });
});

describe("GET /message/pin", async () => {
  //同一ファイル内の先行テストが TESTCHANNEL1 にピンを残しうるため、
  //全件一致ではなく自作メッセージの順序・包含だけを確認する
  const createMessage = async (content: string) => {
    const [row] = await db
      .insert(messages)
      .values({ channelId: "TESTCHANNEL1", userId: "TESTUSER", content })
      .returning();
    return row;
  };

  const pin = async (messageId: string) => {
    const res = await FETCH({
      path: "/message/pin",
      method: "POST",
      body: { messageId },
    });
    expect(res.status).toBe(200);
  };

  it("正常 :: ピン留め順で新しい順に返る", async () => {
    const contents = ["pin-list-oldest", "pin-list-middle", "pin-list-newest"];
    for (const content of contents) {
      const message = await createMessage(content);
      await pin(message.id);
    }

    //他チャンネルのピンが混入しないことを確認する(TESTUSERはTESTCHANNEL3を閲覧できる)
    const [other] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL3",
        userId: "TESTUSER",
        content: "pin-list-other-channel",
      })
      .returning();
    await pin(other.id);

    const res = await FETCH({
      path: "/message/pin?channelId=TESTCHANNEL1&fetchLength=30",
      method: "GET",
    });
    const j = await res.json();
    expect(res.status).toBe(200);
    expect(j.message).toBe("Fetched pinned messages");

    const mine = j.data.filter((m: { content: string }) =>
      contents.includes(m.content),
    );
    expect(mine.map((m: { content: string }) => m.content)).toEqual([
      "pin-list-newest",
      "pin-list-middle",
      "pin-list-oldest",
    ]);

    for (const item of mine) {
      expect(item.channelId).toBe("TESTCHANNEL1");
      expect(item.isPinned).toBeTrue();
      expect(item.pinnedBy).toBe("TESTUSER");
      expect(typeof item.pinnedAt).toBe("string");
    }

    expect(
      j.data.some(
        (m: { content: string }) => m.content === "pin-list-other-channel",
      ),
    ).toBeFalse();

    //後片付け
    const cleanup = await FETCH({
      path: "/message/pin",
      method: "DELETE",
      body: { messageId: other.id },
    });
    expect(cleanup.status).toBe(200);
  });

  it("正常 :: カーソルで継続取得できカーソル自身は含まれない", async () => {
    const contents = [
      "pin-cursor-oldest",
      "pin-cursor-middle",
      "pin-cursor-newest",
    ];
    for (const content of contents) {
      const message = await createMessage(content);
      await pin(message.id);
    }

    //直近にピン留めした1件がカーソルになる
    const pageOne = await FETCH({
      path: "/message/pin?channelId=TESTCHANNEL1&fetchLength=1",
      method: "GET",
    });
    const j1 = await pageOne.json();
    expect(pageOne.status).toBe(200);
    expect(j1.data).toHaveLength(1);
    expect(j1.data[0].content).toBe("pin-cursor-newest");
    const cursorMessageId = j1.data[0].id as string;

    const pageTwo = await FETCH({
      path: `/message/pin?channelId=TESTCHANNEL1&fetchLength=30&cursorMessageId=${cursorMessageId}`,
      method: "GET",
    });
    const j2 = await pageTwo.json();
    expect(pageTwo.status).toBe(200);
    expect(
      j2.data.some((m: { id: string }) => m.id === cursorMessageId),
    ).toBeFalse();
    expect(
      j2.data.some(
        (m: { content: string }) => m.content === "pin-cursor-middle",
      ),
    ).toBeTrue();
    expect(
      j2.data.some(
        (m: { content: string }) => m.content === "pin-cursor-oldest",
      ),
    ).toBeTrue();
  });

  it("異常 :: 閲覧できないチャンネルは404", async () => {
    const res = await FETCH({
      path: "/message/pin?channelId=TESTCHANNEL3",
      method: "GET",
      useSecondaryUser: true,
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Channel not found");
  });

  it("異常 :: 不正カーソルは404", async () => {
    const missing = await FETCH({
      path: "/message/pin?channelId=TESTCHANNEL1&cursorMessageId=NOTEXIST",
      method: "GET",
    });
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("Message cursor position not found");

    //他チャンネルのピンIDをカーソルに使っても存在確認の oracle にしない
    const target = await createMessage("pin-cursor-oracle");
    await pin(target.id);

    const list = await FETCH({
      path: "/channel/search?query=Random",
      method: "GET",
    });
    const listJ = await list.json();
    const other = (listJ.data as { id: string }[]).find(
      (c) => c.id !== "TESTCHANNEL1",
    );
    //可視チャンネルが1つしか無い場合はクロスチャンネル検証を省略する
    if (other === undefined) return;

    const cross = await FETCH({
      path: `/message/pin?channelId=${other.id}&cursorMessageId=${target.id}`,
      method: "GET",
    });
    expect(cross.status).toBe(404);
    expect(await cross.text()).toBe("Message cursor position not found");
  });

  it("正常 :: fetchLength で件数制限", async () => {
    const message = await createMessage("pin-list-limit-target");
    await pin(message.id);

    const res = await FETCH({
      path: "/message/pin?channelId=TESTCHANNEL1&fetchLength=1",
      method: "GET",
    });
    const j = await res.json();
    expect(res.status).toBe(200);
    expect(j.data).toHaveLength(1);
  });
});

describe("/message/delete", async () => {
  it("存在しないメッセージ", async () => {
    const res = await FETCH({
      method: "DELETE",
      path: "/message/delete",
      body: { messageId: "TESTMESSAGE999" },
    });
    const t = await res.text();
    expect(t).toBe("Message not found");
    expect(res.status).toBe(404);
    expect(res.ok).toBeFalse();
  });

  it("正常 :: 自分のメッセージを削除", async () => {
    const [target] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER",
        content: "delete me",
      })
      .returning();

    const res = await FETCH({
      method: "DELETE",
      path: "/message/delete",
      body: { messageId: target.id },
    });
    const j = await res.json();
    expect(j.message).toBe("Message deleted");
    expect(j.data).toBe(target.id);
    expect(res.ok).toBeTrue();

    const remain = await db.query.messages.findFirst({
      where: eq(messages.id, target.id),
    });
    expect(remain).toBeUndefined();
  });

  it("他人のメッセージ(manageServer無し)は403", async () => {
    const [target] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER2",
        content: "not yours",
      })
      .returning();

    const res = await FETCH({
      method: "DELETE",
      path: "/message/delete",
      body: { messageId: target.id },
    });
    const t = await res.text();
    expect(t).toBe("You are not owner of this message");
    expect(res.status).toBe(403);
    expect(res.ok).toBeFalse();

    //削除されず残っている
    const remain = await db.query.messages.findFirst({
      where: eq(messages.id, target.id),
    });
    expect(remain).toBeDefined();
  });

  it("正常 :: manageServer持ちは他人のメッセージも削除できる", async () => {
    //TESTUSER2にmanageServerロールを付与
    await db.insert(roleInfos).values({
      id: "TempManageServer",
      name: "Temp Manage Server",
      createdUserId: "SYSTEM",
      manageServer: true,
    });
    await db
      .insert(roleLinks)
      .values({ userId: "TESTUSER2", roleId: "TempManageServer" });

    const [target] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER",
        content: "deleted by admin",
      })
      .returning();

    const res = await FETCH({
      method: "DELETE",
      path: "/message/delete",
      body: { messageId: target.id },
      useSecondaryUser: true,
    });
    const j = await res.json();
    expect(j.message).toBe("Message deleted");
    expect(j.data).toBe(target.id);
    expect(res.ok).toBeTrue();

    //後始末
    await db.delete(roleLinks).where(eq(roleLinks.roleId, "TempManageServer"));
    await db.delete(roleInfos).where(eq(roleInfos.id, "TempManageServer"));
  });

  it("正常 :: 関連データ(inbox/リアクション/プレビュー/添付)も一緒に消える", async () => {
    const [target] = await db
      .insert(messages)
      .values({
        channelId: "TESTCHANNEL1",
        userId: "TESTUSER",
        content: "cascade target",
      })
      .returning();

    await db.insert(inboxes).values({
      type: "mention",
      messageId: target.id,
      channelId: target.channelId,
      userId: "TESTUSER",
    });
    await db.insert(messageReactions).values({
      channelId: "TESTCHANNEL1",
      userId: "TESTUSER2",
      emojiCode: "robot",
      messageId: target.id,
    });
    await db.insert(messageUrlPreviews).values({
      url: "https://example.com/cascade",
      type: "website",
      title: "cascade",
      messageId: target.id,
    });
    await db.insert(messageFileAttached).values({
      channelId: "TESTCHANNEL1",
      userId: "TESTUSER",
      actualFileName: "cascade.png",
      savedFileName: "cascade.png",
      size: 1,
      type: "image/png",
      messageId: target.id,
    });

    const res = await FETCH({
      method: "DELETE",
      path: "/message/delete",
      body: { messageId: target.id },
    });
    expect(res.ok).toBeTrue();

    expect(
      await db.query.messages.findFirst({
        where: eq(messages.id, target.id),
      }),
    ).toBeUndefined();
    expect(
      await db.query.inboxes.findFirst({
        where: eq(inboxes.messageId, target.id),
      }),
    ).toBeUndefined();
    expect(
      await db.query.messageReactions.findFirst({
        where: eq(messageReactions.messageId, target.id),
      }),
    ).toBeUndefined();
    expect(
      await db.query.messageUrlPreviews.findFirst({
        where: eq(messageUrlPreviews.messageId, target.id),
      }),
    ).toBeUndefined();
    expect(
      await db.query.messageFileAttached.findFirst({
        where: eq(messageFileAttached.messageId, target.id),
      }),
    ).toBeUndefined();
  });
});
