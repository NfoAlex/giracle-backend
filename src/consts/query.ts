import { and, eq, exists, notExists, or, sql } from "drizzle-orm";
import { db } from "..";
import {
  channelJoins,
  channels,
  channelViewableRoles,
  roleInfos,
  roleLinks,
} from "../db/schema";

//指定ユーザーが閲覧可能なチャンネルを判定するWHERE述語
//db.query.channels.findManyはテーブルエイリアスを貼るため、必要に応じてchannelColumnsへコールバック引数を渡す
export const getViewableChannelCondition = (query: {
  userId: string;
  channelColumns?: Pick<typeof channels, "id" | "createdUserId">;
}) => {
  const ch = query.channelColumns ?? channels;

  //manageServer権限を持つなら全チャンネル閲覧可
  const hasManageServerCondition = exists(
    db
      .select({ _: sql`1` })
      .from(roleLinks)
      .innerJoin(roleInfos, eq(roleLinks.roleId, roleInfos.id))
      .where(
        and(
          eq(roleLinks.userId, query.userId),
          eq(roleInfos.manageServer, true),
        ),
      ),
  );

  //閲覧制限ロールが1件も設定されていないチャンネルは閲覧可
  const noRoleRestrictionCondition = notExists(
    db
      .select({ _: sql`1` })
      .from(channelViewableRoles)
      .where(eq(channelViewableRoles.channelId, ch.id)),
  );

  //閲覧制限ロールのうち自分のロールが1つ以上含まれるなら閲覧可
  const hasViewableRoleCondition = exists(
    db
      .select({ _: sql`1` })
      .from(channelViewableRoles)
      .innerJoin(roleLinks, eq(channelViewableRoles.roleId, roleLinks.roleId))
      .where(
        and(
          eq(channelViewableRoles.channelId, ch.id),
          eq(roleLinks.userId, query.userId),
        ),
      ),
  );

  //参加済みチャンネルは閲覧可
  const joinedCondition = exists(
    db
      .select({ _: sql`1` })
      .from(channelJoins)
      .where(
        and(
          eq(channelJoins.channelId, ch.id),
          eq(channelJoins.userId, query.userId),
        ),
      ),
  );

  return or(
    hasManageServerCondition,
    //チャンネル作成者は閲覧可
    eq(ch.createdUserId, query.userId),
    noRoleRestrictionCondition,
    hasViewableRoleCondition,
    joinedCondition,
  );
};

//指定ユーザーが閲覧可能なチャンネルIdを返すサブクエリ(他テーブルクエリのinArray条件・全ID取得用)
export const getViewableChannelIdsSubquery = (query: { userId: string }) => {
  return db
    .select({ id: channels.id })
    .from(channels)
    .where(getViewableChannelCondition(query));
};
