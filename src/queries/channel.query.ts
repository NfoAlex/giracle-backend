import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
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
    const hasQuery = query.query !== "";
    const cursorChannelName = query.cursorChannelName;

    return await db.query.channels.findMany({
      where: (c) =>
        and(
          // queryとcursor併用時はLIKE自動レンジを抑止し、大きい方の下限から直接インデックスシークさせる
          hasQuery && cursorChannelName !== undefined
            ? and(
                //クエリーとカーソルチャンネル名の大きさ(辞書上の位置)を比較し検索幅を指定している
                sql`${c.name} COLLATE NOCASE >= CASE WHEN ${query.query} COLLATE NOCASE >= ${cursorChannelName} THEN ${query.query} ELSE ${cursorChannelName} END`,
                sql`${c.name} COLLATE NOCASE <= (${query.query} || char(0x10ffff))`, //char(0x10ffff) = unicodeの一番後ろの文字列
                //クエリーによるIndexシークが検索幅を超えないよう`+`を指定
                sql`+${c.name} LIKE ${`${Util.escapeLikePattern(query.query)}%`} ESCAPE '\\'`,
              )
            : hasQuery
              ? //空文字時はLIKE条件を省略してインデックス順走査にする(ワイルドカードはエスケープ)
                sql`${c.name} LIKE ${`${Util.escapeLikePattern(query.query)}%`} ESCAPE '\\'`
              : cursorChannelName !== undefined
                ? //検索クエリーが無いがカーソル指定があるなら純粋に辞書比較
                  sql`${c.name} COLLATE NOCASE >= ${cursorChannelName}`
                : undefined,
          getViewableChannelCondition({
            userId: query._userId,
            channelColumns: c,
          }),
          // 同値NOCASE衝突時にname(BINARY)で決定的にタイブレークする
          cursorChannelName !== undefined
            ? sql`(${c.name} COLLATE NOCASE, ${c.name}) > (${cursorChannelName}, ${cursorChannelName})`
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

  export const filterToViewableChannelIds = async (query: {
    _userId: string,
    channelIds: string[],
  }) => {
    const channelIdSet = new Set();
    for (const id of query.channelIds) {
      channelIdSet.add(id);
    }

    const channelIdsViewable = await db.select({ id: channels.id })
      .from(channels)
      .where(and(
        getViewableChannelCondition({ userId: query._userId }),
        inArray(channels.id, [...channelIdSet] as string[])
      ));
    console.log("channel.query :: filterToViewableChannelIds : ", { channelIdsViewable });

    return channelIdsViewable.map(cid => cid.id);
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
