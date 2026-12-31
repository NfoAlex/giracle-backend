import { and, asc, eq, gt, sql } from "drizzle-orm";
import { db } from "..";
import {
  getViewableChannelCondition,
  getViewableChannelIdsSubquery,
} from "../consts/query";
import { channels, messageReadTimes } from "../db/schema";
import { Util } from "../Util";

export namespace QueryChannel {
  //bun-sqliteの同期トランザクション。呼び出し側のdb.transactionから受け取る
  type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

  //チャンネル本体
  export const getSingle = (query: { channelId: string }) => {
    return db.query.channels.findFirst({
      where: eq(channels.id, query.channelId),
    });
  };

  export const getSingleId = (query: { channelId: string }) => {
    return db.query.channels.findFirst({
      where: eq(channels.id, query.channelId),
      columns: { id: true },
    });
  };

  //チャンネル作成者Idのみ(可視判定用)
  export const getCreatedUserId = (query: { channelId: string }) => {
    return db
      .select({ createdUserId: channels.createdUserId })
      .from(channels)
      .where(eq(channels.id, query.channelId))
      .get();
  };

  export const getSingleWithViewableRole = (query: { channelId: string }) => {
    return db.query.channels.findFirst({
      where: eq(channels.id, query.channelId),
      with: {
        ChannelViewableRole: {
          columns: {
            roleId: true,
          },
        },
      },
    });
  };

  //チャンネル本体と指定ユーザーの既読時間(既読時間更新時の比較用)
  export const getSingleWithReadTime = (query: {
    channelId: string;
    userId: string;
  }) => {
    return db.query.channels.findFirst({
      where: eq(channels.id, query.channelId),
      with: {
        MessageReadTime: {
          where: and(
            eq(messageReadTimes.channelId, query.channelId),
            eq(messageReadTimes.userId, query.userId),
          ),
        },
      },
    });
  };

  export const getCursorChannel = (query: {
    cursorChannelId: string;
    _userId: string;
  }) => {
    return db
      .select({ name: channels.name })
      .from(channels)
      .where(
        and(
          eq(channels.id, query.cursorChannelId),
          getViewableChannelCondition({ userId: query._userId }),
        ),
      )
      .get();
  };

  export const searchViewableChannels = async (query: {
    query: string;
    _userId: string;
    cursorChannelName?: string | undefined;
  }) => {
    return await db.query.channels.findMany({
      where: (c) =>
        and(
          //空文字時はLIKE条件を省略してインデックス順走査にする(ワイルドカードはエスケープ)
          query.query !== ""
            ? sql`${c.name} LIKE ${`${Util.escapeLikePattern(query.query)}%`} ESCAPE '\\'`
            : undefined,
          getViewableChannelCondition({
            userId: query._userId,
            channelColumns: c,
          }),
          //行値比較単体ではSQLiteがNOCASE索引をシークしないため>=条件を併記し、nameで決定的にタイブレークする
          query.cursorChannelName !== undefined
            ? and(
                sql`${c.name} COLLATE NOCASE >= ${query.cursorChannelName}`,
                sql`(${c.name} COLLATE NOCASE, ${c.name}) > (${query.cursorChannelName}, ${query.cursorChannelName})`,
              )
            : undefined,
        ),
      with: {
        ChannelViewableRole: {
          columns: { roleId: true },
        },
      },
      limit: 50,
      orderBy: (c, { asc, sql }) => [
        sql`${c.name} COLLATE NOCASE`,
        asc(c.name),
      ],
    });
  };

  //最初のチャンネル(登録通知の送信先フォールバック用)
  export const getFirstChannel = () => {
    return db.query.channels.findFirst({
      columns: {
        id: true,
      },
    });
  };

  /**
   * 指定したユーザーIdの閲覧可能チャンネルIdをすべて取得する
   * @param query userId
   * @returns
   */
  export const getAllViewableButOnlyIds = async (query: { userId: string }) => {
    return await getViewableChannelIdsSubquery(query).orderBy(asc(channels.id));
  };

  /**
   * 指定したユーザーIdの閲覧可能チャンネルを取得する。50件ごと。
   * @param query userId, cursorChannelId?
   * @returns
   */
  export const getViewable = async (query: {
    userId: string;
    cursorChannelId?: string;
  }) => {
    return await db.query.channels.findMany({
      where: (c) =>
        and(
          query.cursorChannelId ? gt(c.id, query.cursorChannelId) : undefined,
          getViewableChannelCondition({
            userId: query.userId,
            channelColumns: c,
          }),
        ),
      with: {
        ChannelViewableRole: {
          columns: { roleId: true },
        },
      },
      limit: 50,
      orderBy: asc(channels.id),
    });
  };

  //更新・作成
  export const updateChannel = async (query: {
    channelId: string;
    values: {
      name?: string;
      description?: string;
      isArchived?: boolean;
    };
  }) => {
    await db
      .update(channels)
      .set(query.values)
      .where(eq(channels.id, query.channelId));
  };

  export const insertChannel = async (query: {
    channelName: string;
    description: string;
    requestSender: string;
  }) => {
    const [newChannel] = await db
      .insert(channels)
      .values({
        name: query.channelName,
        description: query.description,
        createdUserId: query.requestSender,
      })
      .returning();

    return newChannel;
  };

  //トランザクション内でチャンネル本体を削除する
  export const removeByChannelInTx = (tx: Tx, query: { channelId: string }) => {
    tx.delete(channels).where(eq(channels.id, query.channelId)).run();
  };
}
