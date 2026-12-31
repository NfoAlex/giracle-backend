import { beforeAll, describe, expect, it } from "bun:test";
import { unlink } from "node:fs/promises";
import { and, eq, inArray } from "drizzle-orm";
import { app, db, GIRACLE_SERVER_CONFIG, NAME_MAX_LENGTH } from "../src";
import { ServiceUser } from "../src/components/User/user.service";
import {
  botManages,
  channelJoins,
  channels,
  channelViewableRoles,
  inboxes,
  messages,
  notificationDevices,
  passwords,
  roleInfos,
  roleLinks,
  tokens,
  users,
} from "../src/db/schema";
import { QueryUser } from "../src/queries/user.query";
import { Util } from "../src/Util";
import { FETCH, INIT } from "./util";

// sharpのresizeを通せる最小PNG(1x1px)
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
function pngFile(name = "icon.png") {
  return new File([Buffer.from(PNG_BASE64, "base64")], name, {
    type: "image/png",
  });
}

// change-password / profile-update / change-icon 等、副作用がありTESTUSERを汚したくないテスト専用ユーザー
let SUB_TOKEN = "";
let SUB_USER_ID = "";

// ban/unban テスト専用に使い捨てるユーザー
let BAN_TARGET_TOKEN = "";
let BAN_TARGET_USER_ID = "";

/** 指定ユーザーをTESTUSERと同じロール構成にして同レベルにする。戻り値で元に戻す */
async function makeSameLevel(userId: string) {
  const links = await db.query.roleLinks.findMany({
    where: eq(roleLinks.userId, "TESTUSER"),
  });
  await db
    .insert(roleLinks)
    .values(links.map((link) => ({ roleId: link.roleId, userId })));

  return () => db.delete(roleLinks).where(eq(roleLinks.userId, userId));
}

async function subFetch({
  path,
  method,
  body,
  isFormData = false,
  token = SUB_TOKEN,
}: {
  path: `/${string}`;
  method: "GET" | "POST" | "PUT" | "DELETE";
  // biome-ignore lint/suspicious/noExplicitAny: for test
  body?: any;
  isFormData?: boolean;
  token?: string;
}) {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        Cookie: `token=${token}`,
      },
      body: isFormData ? body : JSON.stringify(body),
    }),
  );
}

async function signUpAndSignIn(username: string) {
  await app.handle(
    new Request("http://localhost/user/sign-up", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        password: username,
        inviteCode: "testinvite",
      }),
    }),
  );
  const signInRes = await app.handle(
    new Request("http://localhost/user/sign-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: username }),
    }),
  );
  const j = await signInRes.json();
  const token =
    signInRes.headers.get("set-cookie")?.match(/token=([^;]+)/)?.[1] ?? "";
  return { token, userId: j.data.userId as string };
}

beforeAll(async () => {
  await INIT();

  ({ token: SUB_TOKEN, userId: SUB_USER_ID } =
    await signUpAndSignIn("usertestsub"));
  ({ token: BAN_TARGET_TOKEN, userId: BAN_TARGET_USER_ID } =
    await signUpAndSignIn("usertestbantarget"));

  // ban/unban確認用にTESTUSERへ manageUser 権限ロールを付与
  await db.insert(roleInfos).values({
    id: "UserManage",
    name: "User Manage Role",
    createdUserId: "TESTUSER",
    manageUser: true,
  });
  await db
    .insert(roleLinks)
    .values({ roleId: "UserManage", userId: "TESTUSER" });
});

describe("/user/get-online", () => {
  it("正常", async () => {
    const res = await FETCH({ path: "/user/get-online", method: "GET" });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data).toBeArray();
  });
});

describe("/user/list", () => {
  // cursorUserIdのテスト用
  let middleUserId = "";

  it("未認証 :: 401", async () => {
    const res = await FETCH({
      path: "/user/list",
      method: "GET",
      excludeCredential: true,
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
  });

  it("正常", async () => {
    const res = await FETCH({ path: "/user/list", method: "GET" });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.length).toBeGreaterThan(0);
    middleUserId = j.data[Math.floor(j.data.length / 2)].id;
  });

  it("正常 :: username検索", async () => {
    const res = await FETCH({
      path: "/user/list?username=testsystemuser",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.length).toBeGreaterThanOrEqual(2);
  });

  it("正常 :: joinedChannel検索", async () => {
    const res = await FETCH({
      path: "/user/list?joinedChannel=TESTCHANNEL1",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.some((u: { id: string }) => u.id === "TESTUSER")).toBe(true);
    expect(j.data.some((u: { id: string }) => u.id === "TESTUSER2")).toBe(
      false,
    );
  });

  it("正常 :: 複合検索", async () => {
    const res = await FETCH({
      path: "/user/list?joinedChannel=TESTCHANNEL2&username=testsys",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    // console.log("06.user.test :: /user/list : j", j);
    expect(j.data.some((u: { id: string }) => u.id === "TESTUSER2")).toBe(true);
    expect(j.data.some((u: { id: string }) => u.id === "TESTUSER1")).toBe(
      false,
    );
  });

  it("正常 :: 検索とlength指定の併用", async () => {
    const res = await FETCH({
      path: "/user/list?username=&length=1",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.length).toBe(1);
  });

  it("% injection 検索", async () => {
    const res = await FETCH({
      path: "/user/list?username=%user2",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.length).toBe(0);
  });

  it("_ injection 検索 :: ワイルドカードとして扱われない", async () => {
    const res = await FETCH({
      path: "/user/list?username=test_ystemuser",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    // _ が1文字のワイルドカードとして扱われるなら testsystemuser がヒットしてしまう
    expect(j.data.length).toBe(0);
  });

  it("前方一致のみ :: 後方一致ではヒットしない", async () => {
    const res = await FETCH({
      path: "/user/list?username=systemuser",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    // testsystemuser / testsystemuser2 はどちらも「systemuser」から始まらない
    expect(j.data.length).toBe(0);
  });

  it("username空文字・SYSTEM除外", async () => {
    const resFiltered = await FETCH({
      path: "/user/list?username=",
      method: "GET",
    });
    const resAll = await FETCH({ path: "/user/list", method: "GET" });
    const jf = await resFiltered.json();
    const ja = await resAll.json();
    expect(resFiltered.ok).toBe(true);
    // 空文字はフィルタ無しと同覧
    expect(jf.data.length).toBe(ja.data.length);
    // 検索結果・全件いずれにもSYSTEMは含まれない
    expect(jf.data.some((u: { id: string }) => u.id === "SYSTEM")).toBe(false);
    expect(ja.data.some((u: { id: string }) => u.id === "SYSTEM")).toBe(false);
  });

  it("正常 :: joinedChannel空文字 :: いずれかのチャンネル参加者のみヒット", async () => {
    const res = await FETCH({
      path: "/user/list?joinedChannel=",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    // TESTUSER(TESTCHANNEL1参加)・TESTUSER2(TESTCHANNEL2参加)はヒット
    expect(j.data.some((u: { id: string }) => u.id === "TESTUSER")).toBe(true);
    expect(j.data.some((u: { id: string }) => u.id === "TESTUSER2")).toBe(true);
    // どのチャンネルにも参加していないユーザー(usertestsub-renamed等)はヒットしない
    expect(j.data.some((u: { id: string }) => u.id === SUB_USER_ID)).toBe(
      false,
    );
    expect(
      j.data.some((u: { id: string }) => u.id === BAN_TARGET_USER_ID),
    ).toBe(false);
  });

  it("存在しないチャンネル指定 :: 200で空配列", async () => {
    const res = await FETCH({
      path: "/user/list?joinedChannel=NOTEXISTCHANNEL",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data).toBeArray();
    expect(j.data.length).toBe(0);
  });

  it("権限がないチャンネルで検索", async () => {
    const res = await FETCH({
      path: "/user/list?joinedChannel=TESTCHANNEL4",
      method: "GET",
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(403);
    expect(t).toBe(
      "You can't search this channel due to visibility restrictions",
    );
  });

  it("正常 :: 閲覧権限ロール所持者は非参加チャンネルも検索可", async () => {
    // TESTUSERは ChannelPrivateViewer ロールで TESTCHANNEL3 が閲覧可能
    const res = await FETCH({
      path: "/user/list?joinedChannel=TESTCHANNEL3",
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    // TESTCHANNEL3 には誰も参加していないため空
    expect(j.data).toBeArray();
    expect(j.data.length).toBe(0);
  });

  it("正常 :: username検索とカーソルページネーションの併用", async () => {
    // ページネーション無しのフル結果を取得(username=testsystemuser は TESTUSER / TESTUSER2 の2件)
    const resFull = await FETCH({
      path: "/user/list?username=testsystemuser",
      method: "GET",
    });
    const jFull = await resFull.json();
    expect(resFull.ok).toBe(true);
    expect(jFull.data.length).toBe(2);

    // length=1 で1件ずつ取得し、連結してフル結果と一致することを検証
    const collected: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 2; i++) {
      const res = await FETCH({
        path: `/user/list?username=testsystemuser&length=1${
          cursor ? `&cursorUserId=${cursor}` : ""
        }`,
        method: "GET",
      });
      const j = await res.json();
      expect(res.ok).toBe(true);
      for (const u of j.data) {
        collected.push(u.id);
      }
      cursor = j.data.at(-1)?.id;
      if (j.data.length < 1) break;
    }

    // 重複なく・漏れなくフル結果と一致
    expect(collected.length).toBe(2);
    expect(new Set(collected).size).toBe(2);
    expect(collected).toEqual(jFull.data.map((u: { id: string }) => u.id));
  });

  it("並び順 :: createdAt昇順・同一秒ならid昇順", async () => {
    const res = await FETCH({ path: "/user/list?length=50", method: "GET" });
    const j = await res.json();
    expect(res.ok).toBe(true);
    for (let i = 0; i < j.data.length - 1; i++) {
      const cur = j.data[i];
      const next = j.data[i + 1];
      expect(
        cur.createdAt < next.createdAt ||
          (cur.createdAt === next.createdAt && cur.id < next.id),
      ).toBe(true);
    }
  });

  it("レスポンス構造 :: RoleLink と ChannelJoin を含む", async () => {
    const res = await FETCH({ path: "/user/list", method: "GET" });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.length).toBeGreaterThan(0);
    for (const u of j.data) {
      expect(typeof u.id).toBe("string");
      expect(typeof u.name).toBe("string");
      expect(u.RoleLink).toBeArray();
      for (const link of u.RoleLink) {
        expect(typeof link.roleId).toBe("string");
      }
      // GetUserList 追加: 参加チャンネル(ChannelJoin)が閲覧権限でフィルタされて返る
      expect(u.ChannelJoin).toBeArray();
      for (const cj of u.ChannelJoin) {
        expect(typeof cj.channelId).toBe("string");
      }
    }
    // 閲覧者(TESTUSER)から見て、公開チャンネルの参加が正しく含まれること
    const testUser = j.data.find((u: { id: string }) => u.id === "TESTUSER");
    expect(testUser).toBeDefined();
    expect(
      testUser.ChannelJoin.some(
        (c: { channelId: string }) => c.channelId === "TESTCHANNEL1",
      ),
    ).toBe(true);
    const testUser2 = j.data.find((u: { id: string }) => u.id === "TESTUSER2");
    expect(testUser2).toBeDefined();
    // TESTCHANNEL2 は public なので TESTUSER からも閲覧可能
    expect(
      testUser2.ChannelJoin.some(
        (c: { channelId: string }) => c.channelId === "TESTCHANNEL2",
      ),
    ).toBe(true);
    // どのチャンネルにも参加していないユーザー(sub/banTarget)は空配列になる
    const subUser = j.data.find((u: { id: string }) => u.id === SUB_USER_ID);
    if (subUser) {
      expect(subUser.ChannelJoin.length).toBe(0);
    }
  });

  it("ChannelJoin :: プライベートチャンネル参加は権限に応じてフィルタされる", async () => {
    // SUB_USER をプライベートチャンネル TESTCHANNEL3 に一時参加させる
    await db
      .insert(channelJoins)
      .values({ channelId: "TESTCHANNEL3", userId: SUB_USER_ID })
      .onConflictDoNothing();
    try {
      // TESTUSER は ChannelPrivateViewer ロールを持ち TESTCHANNEL3 を閲覧可能 -> ChannelJoin に含まれる
      const resViewer = await FETCH({
        path: "/user/list?length=50",
        method: "GET",
      });
      const jViewer = await resViewer.json();
      expect(resViewer.ok).toBe(true);
      const subFromViewer = jViewer.data.find(
        (u: { id: string }) => u.id === SUB_USER_ID,
      );
      expect(subFromViewer).toBeDefined();
      expect(
        subFromViewer.ChannelJoin.some(
          (c: { channelId: string }) => c.channelId === "TESTCHANNEL3",
        ),
      ).toBe(true);

      // TESTUSER2 は TESTCHANNEL3 を閲覧不可 -> ChannelJoin に含まれない
      const resNoView = await FETCH({
        path: "/user/list?length=50",
        method: "GET",
        useSecondaryUser: true,
      });
      const jNoView = await resNoView.json();
      expect(resNoView.ok).toBe(true);
      const subFromNoView = jNoView.data.find(
        (u: { id: string }) => u.id === SUB_USER_ID,
      );
      expect(subFromNoView).toBeDefined();
      expect(
        subFromNoView.ChannelJoin.some(
          (c: { channelId: string }) => c.channelId === "TESTCHANNEL3",
        ),
      ).toBe(false);
    } finally {
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.channelId, "TESTCHANNEL3"),
            eq(channelJoins.userId, SUB_USER_ID),
          ),
        );
    }
  });

  it("ChannelJoin :: 検索結果でも閲覧可能なチャンネルのみにフィルタされる", async () => {
    // SUB_USER を一時的に TESTCHANNEL3 に参加させ、joinedChannel 検索と ChannelJoin フィルタの整合を確認
    await db
      .insert(channelJoins)
      .values({ channelId: "TESTCHANNEL3", userId: SUB_USER_ID })
      .onConflictDoNothing();
    try {
      // TESTUSER からは joinedChannel=TESTCHANNEL3 で SUB_USER がヒットし、ChannelJoin にも TESTCHANNEL3 が含まれる
      const res = await FETCH({
        path: "/user/list?joinedChannel=TESTCHANNEL3",
        method: "GET",
      });
      const j = await res.json();
      expect(res.ok).toBe(true);
      expect(j.data.some((u: { id: string }) => u.id === SUB_USER_ID)).toBe(
        true,
      );
      const sub = j.data.find((u: { id: string }) => u.id === SUB_USER_ID);
      expect(
        sub.ChannelJoin.some(
          (c: { channelId: string }) => c.channelId === "TESTCHANNEL3",
        ),
      ).toBe(true);
    } finally {
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.channelId, "TESTCHANNEL3"),
            eq(channelJoins.userId, SUB_USER_ID),
          ),
        );
    }
  });

  it("length範囲外 :: 500", async () => {
    const over = await FETCH({ path: "/user/list?length=51", method: "GET" });
    expect(over.ok).toBe(false);
    expect(over.status).toBe(500);

    // 下限未満
    const under = await FETCH({ path: "/user/list?length=0", method: "GET" });
    expect(under.ok).toBe(false);
    expect(under.status).toBe(500);
  });

  it("正常 :: cursorUserId指定", async () => {
    const res = await FETCH({
      path: `/user/list?cursorUserId=${middleUserId}`,
      method: "GET",
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.length).toBeGreaterThanOrEqual(1);
  });

  it("存在しないcursorUserId", async () => {
    const res = await FETCH({
      path: "/user/list?cursorUserId=NOTEXIST",
      method: "GET",
    });
    expect(res.status).toBe(404);
  });

  it("cursorUserId=SYSTEM :: カーソルとして使用不可", async () => {
    const res = await FETCH({
      path: "/user/list?cursorUserId=SYSTEM",
      method: "GET",
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(404);
  });

  it("cursorUserId空文字 :: 500(バリデーションエラー)", async () => {
    const res = await FETCH({
      path: "/user/list?cursorUserId=",
      method: "GET",
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(t).toContain("somethin went wrong :(");
  });

  it("正常 :: 閲覧可能チャンネルが50件を超えてもChannelJoinの可視フィルタが正しく効く", async () => {
    const fillerIds = Array.from(
      { length: 54 },
      (_, i) => `U_OVER50_CH_${String(i + 1).padStart(3, "0")}`,
    );
    const publicId = "ZZZ_U_OVER50_PUBLIC";
    const privateId = "ZZZ_U_OVER50_PRIVATE";
    const allIds = [...fillerIds, publicId, privateId];

    await db.insert(channels).values(
      allIds.map((id) => ({
        id,
        name: id,
        description: "",
        createdUserId: "SYSTEM",
      })),
    );
    await db.insert(channelViewableRoles).values({
      channelId: privateId,
      roleId: "CompletePrivate",
    });
    await db.insert(channelJoins).values([
      { userId: "TESTUSER", channelId: publicId },
      { userId: "TESTUSER", channelId: privateId },
    ]);

    try {
      const res = await FETCH({
        path: "/user/list?username=testsystemuser",
        method: "GET",
        useSecondaryUser: true,
      });
      const j = await res.json();
      expect(res.ok).toBe(true);
      const targetUser = j.data.find(
        (u: { id: string }) => u.id === "TESTUSER",
      );
      expect(targetUser).toBeDefined();
      const joinedIds = targetUser.ChannelJoin.map(
        (c: { channelId: string }) => c.channelId,
      );
      expect(joinedIds).toContain(publicId);
      expect(joinedIds).not.toContain(privateId);
    } finally {
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER"),
            inArray(channelJoins.channelId, [publicId, privateId]),
          ),
        );
      await db
        .delete(channelViewableRoles)
        .where(eq(channelViewableRoles.channelId, privateId));
      await db.delete(channels).where(inArray(channels.id, allIds));
    }
  });
});

describe("/user/icon & /user/banner", () => {
  it("アイコン未設定 :: デフォルト画像が返る", async () => {
    const res = await FETCH({
      path: `/user/icon/${SUB_USER_ID}`,
      method: "GET",
    });
    expect(res.ok).toBe(true);
  });

  it("バナー未設定 :: 404", async () => {
    const res = await FETCH({
      path: `/user/banner/${SUB_USER_ID}`,
      method: "GET",
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(t).toBe("User banner not found");
  });

  it("userIdにパストラバーサル :: STORAGE外のファイルを返さない", async () => {
    const probePath = "./STORAGE/traversal_probe.png";
    await Bun.write(probePath, "TRAVERSAL_PROBE_MARKER");
    try {
      const iconRes = await FETCH({
        path: "/user/icon/..%2Ftraversal_probe",
        method: "GET",
      });
      const iconText = await iconRes.text();
      expect(iconRes.status).toBe(200);
      expect(iconText).not.toContain("TRAVERSAL_PROBE_MARKER");

      const bannerRes = await FETCH({
        path: "/user/banner/..%2Ftraversal_probe",
        method: "GET",
      });
      const bannerText = await bannerRes.text();
      expect(bannerRes.status).toBe(404);
      expect(bannerText).not.toContain("TRAVERSAL_PROBE_MARKER");

      //Windowsのバックスラッシュ区切りも拒否される
      const backslashRes = await FETCH({
        path: "/user/icon/..%5Ctraversal_probe",
        method: "GET",
      });
      expect(await backslashRes.text()).not.toContain("TRAVERSAL_PROBE_MARKER");
    } finally {
      await unlink(probePath).catch(() => {});
    }
  });
});

describe("/user/change-icon", () => {
  it("正常", async () => {
    const formData = new FormData();
    formData.append("icon", pngFile());
    const res = await subFetch({
      path: "/user/change-icon",
      method: "POST",
      body: formData,
      isFormData: true,
    });
    expect(res.ok).toBe(true);

    const iconRes = await FETCH({
      path: `/user/icon/${SUB_USER_ID}`,
      method: "GET",
    });
    expect(iconRes.ok).toBe(true);
  });

  it("不正なファイル形式", async () => {
    const formData = new FormData();
    formData.append(
      "icon",
      new File(["hello"], "test.txt", { type: "text/plain" }),
    );
    const res = await subFetch({
      path: "/user/change-icon",
      method: "POST",
      body: formData,
      isFormData: true,
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(t).toBe("File type is invalid");
  });
});

describe("/user/change-banner", () => {
  it("正常", async () => {
    const formData = new FormData();
    formData.append("banner", pngFile());
    const res = await subFetch({
      path: "/user/change-banner",
      method: "POST",
      body: formData,
      isFormData: true,
    });
    expect(res.ok).toBe(true);

    const bannerRes = await FETCH({
      path: `/user/banner/${SUB_USER_ID}`,
      method: "GET",
    });
    expect(bannerRes.ok).toBe(true);
  });

  it("不正なファイル形式", async () => {
    const formData = new FormData();
    formData.append(
      "banner",
      new File(["hello"], "test.txt", { type: "text/plain" }),
    );
    const res = await subFetch({
      path: "/user/change-banner",
      method: "POST",
      body: formData,
      isFormData: true,
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(t).toBe("File type is invalid");
  });
});

describe("/user/change-password", () => {
  it("現在のパスワードが間違っている", async () => {
    const res = await subFetch({
      path: "/user/change-password",
      method: "POST",
      body: { currentPassword: "wrongpassword", newPassword: "newpassword" },
    });
    const j = await res.json();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(j.message).toBe("Current password is incorrect");
  });

  it("正常", async () => {
    const res = await subFetch({
      path: "/user/change-password",
      method: "POST",
      body: { currentPassword: "usertestsub", newPassword: "usertestsubnew" },
    });
    expect(res.ok).toBe(true);

    // 新しいパスワードでサインインできることを確認
    const signInRes = await app.handle(
      new Request("http://localhost/user/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "usertestsub",
          password: "usertestsubnew",
        }),
      }),
    );
    expect(signInRes.ok).toBe(true);
  });

  it("パスワード変更で他セッションが無効化される", async () => {
    // 別セッションを用意（現在のパスワードで再サインイン）
    const secondSignInRes = await app.handle(
      new Request("http://localhost/user/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "usertestsub",
          password: "usertestsubnew",
        }),
      }),
    );
    const secondToken =
      secondSignInRes.headers.get("set-cookie")?.match(/token=([^;]+)/)?.[1] ??
      "";
    expect(secondToken).not.toBe("");

    // 別セッションが有効であることを事前確認
    const preVerify = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: secondToken,
    });
    expect(preVerify.ok).toBe(true);

    // パスワード変更（SUB_TOKEN=現在のセッション）
    const res = await subFetch({
      path: "/user/change-password",
      method: "POST",
      body: {
        currentPassword: "usertestsubnew",
        newPassword: "usertestsubnew2",
      },
    });
    expect(res.ok).toBe(true);

    // 他セッション（secondToken）が無効化されていることを確認
    const postVerify = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: secondToken,
    });
    expect(postVerify.ok).toBe(false);
    expect(postVerify.status).toBe(401);

    // 現在のセッション（SUB_TOKEN）は引き続き有効
    const currentVerify = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: SUB_TOKEN,
    });
    expect(currentVerify.ok).toBe(true);
  });
});

describe("/user/profile-update", () => {
  it("正常", async () => {
    const res = await subFetch({
      path: "/user/profile-update",
      method: "POST",
      body: { name: "usertestsub-renamed", selfIntroduction: "自己紹介文" },
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.name).toBe("usertestsub-renamed");
    expect(j.data.selfIntroduction).toBe("自己紹介文");
  });

  it("nameが長すぎる", async () => {
    const res = await subFetch({
      path: "/user/profile-update",
      method: "POST",
      body: { name: "a".repeat(NAME_MAX_LENGTH + 1) },
    });
    expect(res.ok).toBe(false);
  });

  it("既存ユーザーと名前が重複", async () => {
    const res = await subFetch({
      path: "/user/profile-update",
      method: "POST",
      body: { name: "testsystemuser2" },
    });
    const t = await res.text();
    expect(res.status).toBe(400);
    expect(t).toBe("User already exists");
  });

  it("nameが空欄", async () => {
    const res = await subFetch({
      path: "/user/profile-update",
      method: "POST",
      body: { name: "" },
    });
    expect(res.ok).toBe(false);
  });
});

describe("/user/info/:id", () => {
  it("正常 :: 自分", async () => {
    const res = await FETCH({ path: "/user/info/TESTUSER", method: "GET" });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.data.id).toBe("TESTUSER");
    expect(j.data.ChannelJoin).toBeDefined();
  });

  it("正常 :: 他人から見てTESTCHANNEL3は見れないはず", async () => {
    //TESTUSERに一時的に参加させる
    await db
      .insert(channelJoins)
      .values({ channelId: "TESTCHANNEL3", userId: "TESTUSER" });

    try {
      const res = await FETCH({
        path: "/user/info/TESTUSER",
        method: "GET",
        useSecondaryUser: true,
      });
      const j = await res.json();
      expect(res.ok).toBe(true);
      expect(j.data.id).toBe("TESTUSER");
      expect(
        j.data.ChannelJoin.some(
          (c: { channelId: string }) => c.channelId === "TESTCHANNEL3",
        ),
      ).toBeFalse();
    } finally {
      //脱退させる
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.channelId, "TESTCHANNEL3"),
            eq(channelJoins.userId, "TESTUSER"),
          ),
        );
    }
  });

  it("存在しないユーザー", async () => {
    const res = await FETCH({
      path: "/user/info/NOTEXISTUSER999",
      method: "GET",
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(404);
    expect(t).toBe("User not found");
  });

  it("正常 :: 閲覧可能チャンネルが50件を超えてもChannelJoinの可視フィルタが正しく効く", async () => {
    const fillerIds = Array.from(
      { length: 54 },
      (_, i) => `U_OVER50_INFO_CH_${String(i + 1).padStart(3, "0")}`,
    );
    const publicId = "ZZZ_U_OVER50_INFO_PUBLIC";
    const privateId = "ZZZ_U_OVER50_INFO_PRIVATE";
    const allIds = [...fillerIds, publicId, privateId];

    await db.insert(channels).values(
      allIds.map((id) => ({
        id,
        name: id,
        description: "",
        createdUserId: "SYSTEM",
      })),
    );
    await db.insert(channelViewableRoles).values({
      channelId: privateId,
      roleId: "CompletePrivate",
    });
    await db.insert(channelJoins).values([
      { userId: "TESTUSER", channelId: publicId },
      { userId: "TESTUSER", channelId: privateId },
    ]);

    try {
      const res = await FETCH({
        path: "/user/info/TESTUSER",
        method: "GET",
        useSecondaryUser: true,
      });
      const j = await res.json();
      expect(res.ok).toBe(true);
      const joinedIds = j.data.ChannelJoin.map(
        (c: { channelId: string }) => c.channelId,
      );
      expect(joinedIds).toContain(publicId);
      expect(joinedIds).not.toContain(privateId);
    } finally {
      await db
        .delete(channelJoins)
        .where(
          and(
            eq(channelJoins.userId, "TESTUSER"),
            inArray(channelJoins.channelId, [publicId, privateId]),
          ),
        );
      await db
        .delete(channelViewableRoles)
        .where(eq(channelViewableRoles.channelId, privateId));
      await db.delete(channels).where(inArray(channels.id, allIds));
    }
  });
});

describe("/user/ban & /user/unban", () => {
  it("自分自身をBANしようとする", async () => {
    const res = await FETCH({
      path: "/user/ban",
      method: "POST",
      body: { userId: "TESTUSER" },
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(t).toBe("You can't ban yourself");
  });

  it("HOSTロール保持者をBANしようとする", async () => {
    const res = await FETCH({
      path: "/user/ban",
      method: "POST",
      body: { userId: "ADMINUSER" },
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(t).toBe("You can't ban HOST");
  });

  it("同レベルのユーザーをBANしようとする", async () => {
    const restore = await makeSameLevel(SUB_USER_ID);

    try {
      const res = await FETCH({
        path: "/user/ban",
        method: "POST",
        body: { userId: SUB_USER_ID },
      });
      expect(res.ok).toBe(false);
      expect(res.status).toBe(400);

      //同レベル相手はBANされていない
      const target = await db.query.users.findFirst({
        where: eq(users.id, SUB_USER_ID),
      });
      expect(target?.isBanned).toBe(false);
    } finally {
      await restore();
    }
  });

  it("権限がない人によるBAN", async () => {
    const res = await FETCH({
      path: "/user/ban",
      method: "POST",
      body: { userId: BAN_TARGET_USER_ID },
      useSecondaryUser: true,
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(t).toBe("Role level not enough");
  });

  it("正常 :: BANしてサインインできなくなることを確認", async () => {
    //BAN前に対象ユーザーのトークンでアクセスしてキャッシュに乗せておく
    //(BAN時のキャッシュ無効化が無いと最大5分間アクセスできてしまう)
    const preBanRes = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: BAN_TARGET_TOKEN,
    });
    expect(preBanRes.ok).toBe(true);

    const res = await FETCH({
      path: "/user/ban",
      method: "POST",
      body: { userId: BAN_TARGET_USER_ID },
    });
    expect(res.ok).toBe(true);

    //BAN直後に対象ユーザーのトークンが即時無効化されていることを確認
    const postBanRes = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: BAN_TARGET_TOKEN,
    });
    expect(postBanRes.ok).toBe(false);
    expect(postBanRes.status).toBe(401);

    const signInRes = await app.handle(
      new Request("http://localhost/user/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "usertestbantarget",
          password: "usertestbantarget",
        }),
      }),
    );
    const j = await signInRes.json();
    expect(signInRes.ok).toBe(false);
    expect(signInRes.status).toBe(401);
    expect(j.message).toBe("User is banned");
  });

  it("正常 :: UNBANしてサインインできるようになることを確認", async () => {
    const res = await FETCH({
      path: "/user/unban",
      method: "POST",
      body: { userId: BAN_TARGET_USER_ID },
    });
    expect(res.ok).toBe(true);

    const signInRes = await app.handle(
      new Request("http://localhost/user/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "usertestbantarget",
          password: "usertestbantarget",
        }),
      }),
    );
    expect(signInRes.ok).toBe(true);
  });

  it("正常 :: UNBAN直後に旧トークンが即時復活することを確認（BANキャッシュ無効化）", async () => {
    //BAN中に verify-token を行ったことで BAN_TARGET_TOKEN には isBanned: true のキャッシュが乗っている
    //UNBAN時のキャッシュ無効化が無いと最大5分間「User is banned」で弾かれてしまう
    const postUnbanRes = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: BAN_TARGET_TOKEN,
    });
    expect(postUnbanRes.ok).toBe(true);
  });

  it("自分自身をUNBANしようとする", async () => {
    const res = await FETCH({
      path: "/user/unban",
      method: "POST",
      body: { userId: "TESTUSER" },
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(t).toBe("You can't unban yourself");
  });

  it("正常 :: BAN時に作成者のBot WS接続も切断されること（Util.wsUserInstance.disconnectBotsCreatedBy）", async () => {
    //BotのWSインスタンスはremoteUserIdキーで保持されるため、
    //作成者Idへのdisconnectでは切れない。BAN後もBotが受信し続けるのを防ぐ
    await db.insert(botManages).values({
      id: "BANBOT1",
      remoteUserId: "BOTUSER",
      createdBy: BAN_TARGET_USER_ID,
      tokenCode: "BANBOTTOKEN",
    });

    const closed: string[] = [];
    //WSUserInstanceが要求する最小インターフェースを満たす構造的ダミー
    Util.wsUserInstance.instances.set("BOTUSER", [
      {
        send: () => {},
        close: () => {
          closed.push("BOTUSER");
        },
        subscribe: () => {},
        unsubscribe: () => {},
      },
    ]);

    const res = await FETCH({
      path: "/user/ban",
      method: "POST",
      body: { userId: BAN_TARGET_USER_ID },
    });
    expect(res.ok).toBe(true);
    expect(closed).toEqual(["BOTUSER"]);
    expect(Util.wsUserInstance.instances.has("BOTUSER")).toBe(false);

    //後続テストへ影響させないよう解除する
    const unbanRes = await FETCH({
      path: "/user/unban",
      method: "POST",
      body: { userId: BAN_TARGET_USER_ID },
    });
    expect(unbanRes.ok).toBe(true);
    await db.delete(botManages).where(eq(botManages.id, "BANBOT1"));
  });

  it("正常 :: BAN時に既存のWS接続が切断されること（Util.wsUserInstance.disconnect）", () => {
    //BAN後もWS接続が生き残ると新着メッセージを受け取り続けてしまう
    const closed: string[] = [];
    const fakeWs = (id: string) =>
      ({
        send: () => {},
        close: () => {
          closed.push(id);
        },
        // biome-ignore lint/suspicious/noExplicitAny: 生のWSインスタンスを模したダミーのため
      }) as any;

    Util.wsUserInstance.instances.set("WS_DISCONNECT_TEST_USER", [
      fakeWs("ws1"),
      fakeWs("ws2"),
    ]);

    Util.wsUserInstance.disconnect("WS_DISCONNECT_TEST_USER");

    expect(closed).toEqual(["ws1", "ws2"]);
    expect(Util.wsUserInstance.instances.has("WS_DISCONNECT_TEST_USER")).toBe(
      false,
    );

    //未接続ユーザーでもエラーにならない
    expect(() =>
      Util.wsUserInstance.disconnect("NOT_CONNECTED_USER"),
    ).not.toThrow();
  });

  it("正常 :: WSインスタンス削除がラッパー再生成に追従すること（Util.wsUserInstance.remove）", () => {
    //Elysiaはopen/closeごとにElysiaWSラッパーをnewし直すため、close時のwsはopen時のwsと別オブジェクト。
    //生のServerWebSocket(raw)が同一なら削除対象として扱わないと、切断後もインスタンスが残り続ける
    const raw1 = { id: "raw1" };
    const raw2 = { id: "raw2" };
    const fakeWs = (raw: unknown) => ({
      send: () => {},
      close: () => {},
      subscribe: () => {},
      unsubscribe: () => {},
      raw,
    });

    Util.wsUserInstance.add("WS_REMOVE_TEST_USER", fakeWs(raw1));
    Util.wsUserInstance.add("WS_REMOVE_TEST_USER", fakeWs(raw2));

    //open時とは別オブジェクトだがrawが同一 → 削除される
    Util.wsUserInstance.remove("WS_REMOVE_TEST_USER", fakeWs(raw1));
    const remaining = Util.wsUserInstance.instances.get("WS_REMOVE_TEST_USER");
    expect(remaining?.length).toBe(1);
    expect(remaining?.[0].raw).toBe(raw2);

    Util.wsUserInstance.remove("WS_REMOVE_TEST_USER", fakeWs(raw2));
    expect(Util.wsUserInstance.instances.has("WS_REMOVE_TEST_USER")).toBe(
      false,
    );

    //raw未定義のダミーは参照一致でのみ削除する（別接続を誤って消さないため）
    const dummyA = fakeWs(undefined);
    Util.wsUserInstance.add("WS_REMOVE_TEST_USER", dummyA);
    Util.wsUserInstance.remove("WS_REMOVE_TEST_USER", fakeWs(undefined));
    expect(
      Util.wsUserInstance.instances.get("WS_REMOVE_TEST_USER")?.length,
    ).toBe(1);
    Util.wsUserInstance.remove("WS_REMOVE_TEST_USER", dummyA);
    expect(Util.wsUserInstance.instances.has("WS_REMOVE_TEST_USER")).toBe(
      false,
    );
  });

  it("正常 :: トークン行が無いcloseでもraw一致でuserIdを引いて削除すること（Util.wsUserInstance.removeByInstance）", () => {
    //close時にトークン行が消えている(サインアウト直後等)場合、userIdをトークンから引けない。
    //raw一致で削除しないとインスタンスが残り、user::Disconnectedが飛ばずオンライン表示が固定化する
    const raw = { id: "rawSignOut" };
    const raw2 = { id: "rawRemaining" };
    const fakeWs = (raw: unknown) => ({
      send: () => {},
      close: () => {},
      subscribe: () => {},
      unsubscribe: () => {},
      raw,
    });

    Util.wsUserInstance.add("WS_BYINSTANCE_TEST_USER", fakeWs(raw));
    Util.wsUserInstance.add("WS_BYINSTANCE_TEST_USER", fakeWs(raw2));

    //open時とは別オブジェクトだがrawが同一
    expect(Util.wsUserInstance.removeByInstance(fakeWs(raw))).toBe(
      "WS_BYINSTANCE_TEST_USER",
    );
    expect(
      Util.wsUserInstance.instances.get("WS_BYINSTANCE_TEST_USER")?.length,
    ).toBe(1);

    //最後の1本を消すとエントリごと消える
    expect(Util.wsUserInstance.removeByInstance(fakeWs(raw2))).toBe(
      "WS_BYINSTANCE_TEST_USER",
    );
    expect(Util.wsUserInstance.instances.has("WS_BYINSTANCE_TEST_USER")).toBe(
      false,
    );

    //raw未定義は同一性判定不可のため見つからない扱い
    const dummy = fakeWs(undefined);
    Util.wsUserInstance.add("WS_BYINSTANCE_TEST_USER", dummy);
    expect(Util.wsUserInstance.removeByInstance(fakeWs(undefined))).toBe(
      undefined,
    );
    expect(
      Util.wsUserInstance.instances.get("WS_BYINSTANCE_TEST_USER")?.length,
    ).toBe(1);
    Util.wsUserInstance.instances.delete("WS_BYINSTANCE_TEST_USER");
  });
});

//削除対象ユーザーが作成したBot(削除時に一緒に片付くことを確認する)
const DEL_TARGET_BOT_ID = "DEL_TARGET_BOT";

describe("/user/delete", () => {
  let DEL_TARGET_TOKEN = "";
  let DEL_TARGET_USER_ID = "";

  beforeAll(async () => {
    ({ token: DEL_TARGET_TOKEN, userId: DEL_TARGET_USER_ID } =
      await signUpAndSignIn("usertestdelete"));

    //削除後も残るべきメッセージを作る
    const channel = await db.query.channels.findFirst({
      columns: { id: true },
    });
    if (channel === undefined) throw new Error("seed channel not found");
    await db.insert(messages).values({
      content: "delete target message",
      userId: DEL_TARGET_USER_ID,
      channelId: channel.id,
    });
  });

  it("権限がない人による削除", async () => {
    const res = await FETCH({
      path: "/user",
      method: "DELETE",
      body: { userId: DEL_TARGET_USER_ID },
      useSecondaryUser: true,
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("Role level not enough");
  });

  it("自分自身を削除しようとする", async () => {
    const res = await FETCH({
      path: "/user",
      method: "DELETE",
      body: { userId: "TESTUSER" },
    });
    expect(res.ok).toBe(false);
    expect(await res.text()).toBe("You can't delete yourself");
  });

  it("HOSTロール保持者を削除しようとする", async () => {
    const res = await FETCH({
      path: "/user",
      method: "DELETE",
      body: { userId: "ADMINUSER" },
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("You can't delete SYSTEM or HOST");
  });

  it("同レベルのユーザーを削除しようとする", async () => {
    const restore = await makeSameLevel(SUB_USER_ID);

    try {
      const res = await FETCH({
        path: "/user",
        method: "DELETE",
        body: { userId: SUB_USER_ID },
      });
      expect(res.ok).toBe(false);
      expect(res.status).toBe(400);

      //同レベル相手は削除されていない
      const target = await db.query.users.findFirst({
        where: eq(users.id, SUB_USER_ID),
      });
      expect(target?.isDeleted).toBe(false);
    } finally {
      await restore();
    }
  });

  it("存在しないユーザーを削除しようとする", async () => {
    const res = await FETCH({
      path: "/user",
      method: "DELETE",
      body: { userId: "NOT_EXISTING_USER" },
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("User not found");
  });

  it("正常 :: 論理削除してデータが残りセッションが無効化されることを確認", async () => {
    //削除で後始末される対象を作る(端末・Inbox・Bot・画像)
    await db.insert(notificationDevices).values({
      token: "DEL_TARGET_DEVICE",
      platform: "web",
      userId: DEL_TARGET_USER_ID,
    });
    const targetMessage = await db.query.messages.findFirst({
      where: eq(messages.userId, DEL_TARGET_USER_ID),
    });
    if (targetMessage === undefined)
      throw new Error("target message not found");
    await db.insert(inboxes).values({
      messageId: targetMessage.id,
      channelId: targetMessage.channelId,
      userId: DEL_TARGET_USER_ID,
      type: "mention",
    });
    await db.insert(users).values({
      id: DEL_TARGET_BOT_ID,
      name: "del target bot",
      selfIntroduction: "",
      isBot: true,
    });
    await db.insert(botManages).values({
      remoteUserId: DEL_TARGET_BOT_ID,
      createdBy: DEL_TARGET_USER_ID,
      tokenCode: "DEL_TARGET_BOT_TOKEN",
    });
    await Bun.write(`./STORAGE/icon/${DEL_TARGET_USER_ID}.png`, pngFile());
    await Bun.write(`./STORAGE/banner/${DEL_TARGET_USER_ID}.png`, pngFile());
    const activeUsersBefore = await db.$count(
      users,
      eq(users.isDeleted, false),
    );

    const res = await FETCH({
      path: "/user",
      method: "DELETE",
      body: { userId: DEL_TARGET_USER_ID },
    });
    expect(res.ok).toBe(true);

    //ユーザー行は残り、論理削除フラグが立っている
    const deletedUser = await db.query.users.findFirst({
      where: eq(users.id, DEL_TARGET_USER_ID),
    });
    expect(deletedUser?.isDeleted).toBe(true);
    //要求された保証：メッセージは残る
    expect(
      await db.query.messages.findFirst({
        where: eq(messages.userId, DEL_TARGET_USER_ID),
      }),
    ).not.toBeUndefined();
    //トークンは全件削除されている
    expect(
      await db.query.tokens.findFirst({
        where: eq(tokens.userId, DEL_TARGET_USER_ID),
      }),
    ).toBeUndefined();
    //通知端末・Inbox・Bot管理情報も削除されている
    expect(
      await db.query.notificationDevices.findFirst({
        where: eq(notificationDevices.userId, DEL_TARGET_USER_ID),
      }),
    ).toBeUndefined();
    expect(
      await db.query.inboxes.findFirst({
        where: eq(inboxes.userId, DEL_TARGET_USER_ID),
      }),
    ).toBeUndefined();
    expect(
      await db.query.botManages.findFirst({
        where: eq(botManages.createdBy, DEL_TARGET_USER_ID),
      }),
    ).toBeUndefined();
    //Botユーザーは論理削除され、画像は削除される
    expect(
      (
        await db.query.users.findFirst({
          where: eq(users.id, DEL_TARGET_BOT_ID),
        })
      )?.isDeleted,
    ).toBe(true);
    expect(
      await Bun.file(`./STORAGE/icon/${DEL_TARGET_USER_ID}.png`).exists(),
    ).toBe(false);
    expect(
      await Bun.file(`./STORAGE/banner/${DEL_TARGET_USER_ID}.png`).exists(),
    ).toBe(false);
    //削除済みユーザーは総数・初回セットアップ判定から外れる(対象ユーザーとBotユーザーの2件)
    expect(await QueryUser.countAll()).toBe(activeUsersBefore - 2);
    expect(QueryUser.getSecondUser()?.isDeleted).toBe(false);

    //旧トークンは即時無効化される
    const postRes = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: DEL_TARGET_TOKEN,
    });
    expect(postRes.ok).toBe(false);
    expect(postRes.status).toBe(401);

    //削除済みユーザーでサインインできない
    const signInRes = await app.handle(
      new Request("http://localhost/user/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "usertestdelete",
          password: "usertestdelete",
        }),
      }),
    );
    expect(signInRes.ok).toBe(false);
    expect((await signInRes.json()).message).toBe("User is deleted");
  });

  it("削除済みユーザーはユーザー一覧に表示されない", async () => {
    const res = await FETCH({
      path: "/user/list?username=usertestdelete",
      method: "GET",
    });
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ message: "User list", data: [] });
  });

  it("削除済みユーザーの情報はisDeleted付きで取得できる", async () => {
    const res = await FETCH({
      path: `/user/info/${DEL_TARGET_USER_ID}`,
      method: "GET",
    });
    expect(res.ok).toBe(true);
    const j = await res.json();
    expect(j.data.id).toBe(DEL_TARGET_USER_ID);
    expect(j.data.isDeleted).toBe(true);
  });

  it("正常 :: 削除対象がBotなら管理情報も消えてトークンが失効する", async () => {
    const botUserId = "DEL_SELF_BOT";
    const tokenCode = "DEL_SELF_BOT_TOKEN";
    const botEnabled = GIRACLE_SERVER_CONFIG.BotEnabled;
    GIRACLE_SERVER_CONFIG.BotEnabled = true;
    await db.insert(users).values({
      id: botUserId,
      name: "del self bot",
      selfIntroduction: "",
      isBot: true,
    });
    await db.insert(botManages).values({
      remoteUserId: botUserId,
      createdBy: "TESTUSER",
      tokenCode,
      isApproved: true,
    });

    try {
      const res = await FETCH({
        path: "/user",
        method: "DELETE",
        body: { userId: botUserId },
      });
      expect(res.ok).toBe(true);

      //Bot管理情報が消えている
      expect(
        await db.query.botManages.findFirst({
          where: eq(botManages.remoteUserId, botUserId),
        }),
      ).toBeUndefined();

      //旧Botトークンは認証を通らない
      const extRes = await app.handle(
        new Request("http://localhost/ext/user/TESTUSER", {
          headers: { authorization: tokenCode },
        }),
      );
      expect(extRes.status).toBe(401);
    } finally {
      GIRACLE_SERVER_CONFIG.BotEnabled = botEnabled;
      await db.delete(botManages).where(eq(botManages.remoteUserId, botUserId));
      await db.delete(users).where(eq(users.id, botUserId));
    }
  });

  it("正常 :: Bot掃除で実ユーザーを巻き込まない", async () => {
    const creatorId = "CLEANUP_BOT_CREATOR";
    const realUserId = "CLEANUP_REAL_USER";
    await db.insert(users).values([
      { id: creatorId, name: "cleanup bot creator", selfIntroduction: "" },
      { id: realUserId, name: "cleanup real user", selfIntroduction: "" },
    ]);
    //壊れたデータ: BotManageのremoteUserIdが実ユーザーを指している
    await db.insert(botManages).values({
      remoteUserId: realUserId,
      createdBy: creatorId,
      tokenCode: "CLEANUP_BOT_TOKEN",
    });

    try {
      await ServiceUser.Delete(creatorId, "ADMINUSER");

      //Botの管理情報は消える
      expect(
        await db.query.botManages.findFirst({
          where: eq(botManages.createdBy, creatorId),
        }),
      ).toBeUndefined();
      //remoteUserIdが実ユーザーなので論理削除されない
      expect(
        (await db.query.users.findFirst({ where: eq(users.id, realUserId) }))
          ?.isDeleted,
      ).toBe(false);
    } finally {
      await db.delete(botManages).where(eq(botManages.createdBy, creatorId));
      await db.delete(users).where(eq(users.id, creatorId));
      await db.delete(users).where(eq(users.id, realUserId));
    }
  });

  it("既に削除済みのユーザーを再度削除しようとする", async () => {
    const res = await FETCH({
      path: "/user",
      method: "DELETE",
      body: { userId: DEL_TARGET_USER_ID },
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("User already deleted");
  });
});

describe("/user/reset-password", () => {
  let RESET_TARGET_TOKEN = "";
  let RESET_TARGET_USER_ID = "";
  //同レベル比較用(サインイン不要なのでDBに直挿入する。匿名HTTPはレート制限に当たりうる)
  const RESET_EQUAL_USER_ID = "RESETEQUALUSER";

  beforeAll(async () => {
    ({ token: RESET_TARGET_TOKEN, userId: RESET_TARGET_USER_ID } =
      await signUpAndSignIn("usertestreset"));
    await db.insert(users).values({
      id: RESET_EQUAL_USER_ID,
      name: "usertestreset2",
      selfIntroduction: "",
    });

    // reset-passwordはcheckRoleTerm: "manageServer"必須。TESTUSERに付与する
    await db.insert(roleInfos).values({
      id: "ServerManageForResetTest",
      name: "Server Manage Role",
      createdUserId: "TESTUSER",
      manageServer: true,
    });
    await db.insert(roleLinks).values([
      { roleId: "ServerManageForResetTest", userId: "TESTUSER" },
      // 同レベル(manageServer)同士のリセットを拒否する確認用
      { roleId: "ServerManageForResetTest", userId: RESET_EQUAL_USER_ID },
    ]);
  });

  it("未認証 :: 401", async () => {
    const res = await FETCH({
      path: "/user/reset-password",
      method: "POST",
      body: { targetUserId: RESET_TARGET_USER_ID },
      excludeCredential: true,
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
  });

  it("manageServer権限なし :: 401", async () => {
    const res = await FETCH({
      path: "/user/reset-password",
      method: "POST",
      body: { targetUserId: RESET_TARGET_USER_ID },
      useSecondaryUser: true,
    });
    const t = await res.text();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(t).toBe("Role level not enough");
  });

  it("HOSTロール保持者 :: 400", async () => {
    const res = await FETCH({
      path: "/user/reset-password",
      method: "POST",
      body: { targetUserId: "ADMINUSER" },
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("You can't reset HOST password");
  });

  it("存在しないユーザー :: 404", async () => {
    const res = await FETCH({
      path: "/user/reset-password",
      method: "POST",
      body: { targetUserId: "NOTEXISTUSER999" },
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("User not found");
  });

  it("同レベルのmanageServer保持者 :: 400", async () => {
    const res = await FETCH({
      path: "/user/reset-password",
      method: "POST",
      body: { targetUserId: RESET_EQUAL_USER_ID },
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("You can't reset higher role level user");
  });

  it("正常 :: パスワードがリセットされ全セッションが無効化される", async () => {
    const before = await db.query.passwords.findFirst({
      where: eq(passwords.userId, RESET_TARGET_USER_ID),
    });
    expect(before).toBeDefined();

    const res = await FETCH({
      path: "/user/reset-password",
      method: "POST",
      body: { targetUserId: RESET_TARGET_USER_ID },
    });
    const j = await res.json();
    expect(res.ok).toBe(true);
    expect(j.message).toBe("Password resetted");
    expect(j.data.newPassword).toHaveLength(32); // randomBytes(16)のhex表記

    // DBのパスワードが書き換わっている
    const after = await db.query.passwords.findFirst({
      where: eq(passwords.userId, RESET_TARGET_USER_ID),
    });
    expect(after).toBeDefined();
    expect(after?.password).not.toBe(before?.password);

    // 対象ユーザーのトークンが全削除されている
    const remainingTokens = await db.query.tokens.findMany({
      where: eq(tokens.userId, RESET_TARGET_USER_ID),
    });
    expect(remainingTokens).toHaveLength(0);

    // 旧トークンは即時無効化される
    const oldVerify = await subFetch({
      path: "/user/verify-token",
      method: "GET",
      token: RESET_TARGET_TOKEN,
    });
    expect(oldVerify.ok).toBe(false);
    expect(oldVerify.status).toBe(401);

    // 新しいパスワードでサインインできる
    const signInRes = await app.handle(
      new Request("http://localhost/user/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "usertestreset",
          password: j.data.newPassword,
        }),
      }),
    );
    expect(signInRes.ok).toBe(true);
  });
});
