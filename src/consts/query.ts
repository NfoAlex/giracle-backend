import { and, eq, exists, notExists, or } from "drizzle-orm";
import { db } from "..";
import { channelJoins, channels, channelViewableRoles, roleInfos, roleLinks } from "../db/schema";

//指定ユーザーが閲覧可能なチャンネルIdを返すサブクエリ(他クエリのinArray条件用)
export const getViewableChannelIdsSubquery = (query: { userId: string }) => {
  //manageServer権限を持つなら全チャンネル閲覧可
  const hasManageServerCondition = exists(
    db
      .select()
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
  //(getViewableのnoUnviewableRoleConditionはhasViewableRoleConditionとのOR下でこれと同値)
  const noRoleRestrictionCondition = notExists(
    db
      .select()
      .from(channelViewableRoles)
      .where(eq(channelViewableRoles.channelId, channels.id)),
  );

  //閲覧制限ロールのうち自分のロールが1つ以上含まれるなら閲覧可
  const hasViewableRoleCondition = exists(
    db
      .select()
      .from(channelViewableRoles)
      .innerJoin(roleLinks, eq(channelViewableRoles.roleId, roleLinks.roleId))
      .where(
        and(
          eq(channelViewableRoles.channelId, channels.id),
          eq(roleLinks.userId, query.userId),
        ),
      ),
  );

  //参加済みチャンネルは閲覧可
  const joinedCondition = exists(
    db
      .select()
      .from(channelJoins)
      .where(
        and(
          eq(channelJoins.channelId, channels.id),
          eq(channelJoins.userId, query.userId),
        ),
      ),
  );

  return db
    .select({ id: channels.id })
    .from(channels)
    .where(
      or(
        hasManageServerCondition,
        //チャンネル作成者は閲覧可
        eq(channels.createdUserId, query.userId),
        noRoleRestrictionCondition,
        hasViewableRoleCondition,
        joinedCondition,
      ),
    );
};
