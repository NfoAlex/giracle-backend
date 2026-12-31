import { beforeAll, describe, expect, it } from "bun:test";
import { and, inArray } from "drizzle-orm";
import { db } from "../src";
import { getViewableChannelIdsSubquery } from "../src/consts/query";
import {
  channelJoins,
  channels,
  channelViewableRoles,
  messages,
  roleInfos,
  roleLinks,
  users,
} from "../src/db/schema";
import { QueryChannel } from "../src/queries/channel.query";
import { INIT } from "./util";

beforeAll(async () => {
  await INIT();
});

describe("getViewableChannelIdsSubquery", () => {
  it("全可視条件の組み合わせがchannels/messages双方のinArrayで期待通りになる", async () => {
    const userIds = ["VQ_U_NOROLE", "VQ_U_PLAIN", "VQ_U_ROLEA", "VQ_U_ADMIN"];
    const roleIds = ["VQ_R_A", "VQ_R_B", "VQ_R_ADMIN"];
    const allChannelIds = [
      "VQ_C_OPEN",
      "VQ_C_CREATOR",
      "VQ_C_JOINED",
      "VQ_C_ROLEA",
      "VQ_C_ROLEB",
      "VQ_C_ROLEAB",
    ];
    const messageIds = allChannelIds.map((id) => id.replace("VQ_C_", "VQ_M_"));

    await db.insert(users).values(
      userIds.map((id) => ({
        id,
        name: id.toLowerCase(),
        selfIntroduction: "",
      })),
    );
    await db.insert(roleInfos).values([
      { id: "VQ_R_A", name: "VQ Role A", createdUserId: "SYSTEM" },
      { id: "VQ_R_B", name: "VQ Role B", createdUserId: "SYSTEM" },
      {
        id: "VQ_R_ADMIN",
        name: "VQ Role Admin",
        createdUserId: "SYSTEM",
        manageServer: true,
      },
    ]);
    await db.insert(roleLinks).values([
      { userId: "VQ_U_ROLEA", roleId: "VQ_R_A" },
      { userId: "VQ_U_ADMIN", roleId: "VQ_R_ADMIN" },
    ]);
    await db.insert(channels).values([
      {
        id: "VQ_C_OPEN",
        name: "VQ Open",
        description: "",
        createdUserId: "SYSTEM",
      },
      {
        id: "VQ_C_CREATOR",
        name: "VQ Creator",
        description: "",
        createdUserId: "VQ_U_PLAIN",
      },
      {
        id: "VQ_C_JOINED",
        name: "VQ Joined",
        description: "",
        createdUserId: "SYSTEM",
      },
      {
        id: "VQ_C_ROLEA",
        name: "VQ RoleA",
        description: "",
        createdUserId: "SYSTEM",
      },
      {
        id: "VQ_C_ROLEB",
        name: "VQ RoleB",
        description: "",
        createdUserId: "SYSTEM",
      },
      {
        id: "VQ_C_ROLEAB",
        name: "VQ RoleAB",
        description: "",
        createdUserId: "SYSTEM",
      },
    ]);
    await db.insert(channelViewableRoles).values([
      { channelId: "VQ_C_CREATOR", roleId: "VQ_R_B" },
      { channelId: "VQ_C_JOINED", roleId: "VQ_R_B" },
      { channelId: "VQ_C_ROLEA", roleId: "VQ_R_A" },
      { channelId: "VQ_C_ROLEB", roleId: "VQ_R_B" },
      { channelId: "VQ_C_ROLEAB", roleId: "VQ_R_A" },
      { channelId: "VQ_C_ROLEAB", roleId: "VQ_R_B" },
    ]);
    await db.insert(channelJoins).values({
      userId: "VQ_U_PLAIN",
      channelId: "VQ_C_JOINED",
    });
    await db.insert(messages).values(
      allChannelIds.map((channelId, i) => ({
        id: messageIds[i] as string,
        channelId,
        content: `vq message ${channelId}`,
        userId: "SYSTEM",
      })),
    );

    const cases: { userId: string; expected: string[] }[] = [
      { userId: "VQ_U_NOROLE", expected: ["VQ_C_OPEN"] },
      {
        userId: "VQ_U_PLAIN",
        expected: ["VQ_C_CREATOR", "VQ_C_JOINED", "VQ_C_OPEN"],
      },
      {
        userId: "VQ_U_ROLEA",
        expected: ["VQ_C_OPEN", "VQ_C_ROLEA", "VQ_C_ROLEAB"],
      },
      { userId: "VQ_U_ADMIN", expected: [...allChannelIds].sort() },
    ];

    try {
      for (const { userId, expected } of cases) {
        const chRows = db
          .select({ id: channels.id })
          .from(channels)
          .where(
            and(
              inArray(channels.id, allChannelIds),
              inArray(channels.id, getViewableChannelIdsSubquery({ userId })),
            ),
          )
          .all();
        expect(chRows.map((r) => r.id).sort()).toEqual(expected);

        const msgRows = db
          .select({ channelId: messages.channelId })
          .from(messages)
          .where(
            and(
              inArray(messages.channelId, allChannelIds),
              inArray(
                messages.channelId,
                getViewableChannelIdsSubquery({ userId }),
              ),
            ),
          )
          .all();
        expect(msgRows.map((r) => r.channelId).sort()).toEqual(expected);
      }
    } finally {
      await db.delete(messages).where(inArray(messages.id, messageIds));
      await db
        .delete(channelJoins)
        .where(inArray(channelJoins.channelId, allChannelIds));
      await db
        .delete(channelViewableRoles)
        .where(inArray(channelViewableRoles.channelId, allChannelIds));
      await db.delete(roleLinks).where(inArray(roleLinks.userId, userIds));
      await db.delete(channels).where(inArray(channels.id, allChannelIds));
      await db.delete(roleInfos).where(inArray(roleInfos.id, roleIds));
      await db.delete(users).where(inArray(users.id, userIds));
    }
  });
});

describe("QueryChannel.getViewable cursor & limit", () => {
  it("通常ユーザー・管理者双方でlimit(50)とcursorChannelIdにより重複・欠落なく走破できる", async () => {
    const userIds = ["VC_U_NORMAL", "VC_U_ADMIN"];
    const roleIds = ["VC_R_1", "VC_R_2", "VC_R_ADMIN"];
    const dummyIds = Array.from(
      { length: 55 },
      (_, i) => `VC_CH_${String(i + 1).padStart(3, "0")}`,
    );

    await db.insert(users).values(
      userIds.map((id) => ({
        id,
        name: id.toLowerCase(),
        selfIntroduction: "",
      })),
    );
    await db.insert(roleInfos).values([
      { id: "VC_R_1", name: "VC Role 1", createdUserId: "SYSTEM" },
      { id: "VC_R_2", name: "VC Role 2", createdUserId: "SYSTEM" },
      {
        id: "VC_R_ADMIN",
        name: "VC Role Admin",
        createdUserId: "SYSTEM",
        manageServer: true,
      },
    ]);
    await db.insert(roleLinks).values([
      { userId: "VC_U_NORMAL", roleId: "VC_R_1" },
      { userId: "VC_U_ADMIN", roleId: "VC_R_ADMIN" },
    ]);
    await db.insert(channels).values(
      dummyIds.map((id) => ({
        id,
        name: id,
        description: "",
        createdUserId: "SYSTEM",
      })),
    );
    await db.insert(channelViewableRoles).values([
      { channelId: "VC_CH_001", roleId: "VC_R_1" },
      { channelId: "VC_CH_001", roleId: "VC_R_2" },
      { channelId: "VC_CH_002", roleId: "VC_R_2" },
      { channelId: "VC_CH_055", roleId: "VC_R_1" },
      { channelId: "VC_CH_055", roleId: "VC_R_2" },
    ]);

    const fetchAllWithCursor = async (userId: string) => {
      const firstPage = await QueryChannel.getViewable({ userId });
      expect(firstPage.length).toBe(50);

      const allRows = [...firstPage];
      let cursor = firstPage[firstPage.length - 1]?.id;

      while (cursor !== undefined) {
        const nextPage = await QueryChannel.getViewable({
          userId,
          cursorChannelId: cursor,
        });
        if (nextPage.length === 0) break;
        allRows.push(...nextPage);
        cursor = nextPage[nextPage.length - 1]?.id;
      }

      // 末尾ID指定時は空配列を返す
      const lastId = allRows[allRows.length - 1]?.id;
      const afterEnd = await QueryChannel.getViewable({
        userId,
        cursorChannelId: lastId,
      });
      expect(afterEnd).toEqual([]);

      return allRows;
    };

    try {
      // 通常ユーザー経路(VC_CH_002のみ除外、54件が揃う)
      const normalRows = await fetchAllWithCursor("VC_U_NORMAL");
      const normalAllIds = normalRows.map((c) => c.id);
      expect(new Set(normalAllIds).size).toBe(normalAllIds.length);
      expect(normalAllIds).toEqual([...normalAllIds].sort());

      const normalTarget = normalRows.filter((c) => c.id.startsWith("VC_CH_"));
      expect(normalTarget.map((c) => c.id)).toEqual(
        dummyIds.filter((id) => id !== "VC_CH_002"),
      );
      expect(
        normalTarget
          .find((c) => c.id === "VC_CH_001")
          ?.ChannelViewableRole.map((r) => r.roleId)
          .sort(),
      ).toEqual(["VC_R_1", "VC_R_2"]);
      expect(
        normalTarget
          .find((c) => c.id === "VC_CH_055")
          ?.ChannelViewableRole.map((r) => r.roleId)
          .sort(),
      ).toEqual(["VC_R_1", "VC_R_2"]);

      // 管理者経路(VC_CH_002含む55件すべて揃う)
      const adminRows = await fetchAllWithCursor("VC_U_ADMIN");
      const adminAllIds = adminRows.map((c) => c.id);
      expect(new Set(adminAllIds).size).toBe(adminAllIds.length);
      expect(adminAllIds).toEqual([...adminAllIds].sort());

      const adminTarget = adminRows.filter((c) => c.id.startsWith("VC_CH_"));
      expect(adminTarget.map((c) => c.id)).toEqual(dummyIds);
      expect(
        adminTarget
          .find((c) => c.id === "VC_CH_001")
          ?.ChannelViewableRole.map((r) => r.roleId)
          .sort(),
      ).toEqual(["VC_R_1", "VC_R_2"]);
      expect(
        adminTarget
          .find((c) => c.id === "VC_CH_055")
          ?.ChannelViewableRole.map((r) => r.roleId)
          .sort(),
      ).toEqual(["VC_R_1", "VC_R_2"]);
    } finally {
      await db
        .delete(channelViewableRoles)
        .where(inArray(channelViewableRoles.channelId, dummyIds));
      await db.delete(roleLinks).where(inArray(roleLinks.userId, userIds));
      await db.delete(channels).where(inArray(channels.id, dummyIds));
      await db.delete(roleInfos).where(inArray(roleInfos.id, roleIds));
      await db.delete(users).where(inArray(users.id, userIds));
    }
  });
});
