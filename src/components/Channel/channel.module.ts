import Elysia, { t } from "elysia";
import { NAME_MAX_LENGTH } from "../../Consts";
import { Middleware } from "../../Middlewares";
import { Util } from "../../Util";
import { ModelChannel } from "./channel.model";
import { ServiceChannel } from "./channel.service";

export const channel = new Elysia({ prefix: "/channel" })
  .use(Middleware.CheckToken)
  .post(
    "/join",
    async ({ body: { channelId }, CheckToken: { _userId }, server }) => {
      //参加処理
      await ServiceChannel.Join(channelId, _userId);

      //WS登録させる
      Util.wsUserInstance.subscribe(_userId, `channel::${channelId}`);
      //システムメッセージを送信
      Util.sendSystemMessage(channelId, _userId, "CHANNEL_JOIN", server);

      //WSでチャンネル参加を通知
      server?.publish(
        `user::${_userId}`,
        JSON.stringify({
          signal: "channel::Join",
          data: {
            channelId,
          },
        }),
      );

      return {
        message: "Channel joined",
        data: {
          channelId,
        },
      };
    },
    {
      body: t.Object({
        channelId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "チャンネルに参加します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.JoinSuccess,
        400: t.Union([
          ModelChannel.JoinError.alreadyJoined,
          ModelChannel.JoinError.channelLimitExceeded,
        ]),
        404: ModelChannel.JoinError.channelNotFound,
      },
    },
  )
  .post(
    "/leave",
    async ({ body: { channelId }, CheckToken: { _userId }, server }) => {
      //チャンネル退出処理
      await ServiceChannel.Leave(channelId, _userId);

      //WS登録を解除させる
      Util.wsUserInstance.unsubscribe(_userId, `channel::${channelId}`);
      //システムメッセージを送信
      Util.sendSystemMessage(channelId, _userId, "CHANNEL_LEFT", server);

      //WSでチャンネル退出を通知
      server?.publish(
        `user::${_userId}`,
        JSON.stringify({
          signal: "channel::Left",
          data: {
            channelId,
          },
        }),
      );

      return {
        message: "Channel left",
      };
    },
    {
      body: t.Object({
        channelId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "チャンネルから退出します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.LeaveSuccess,
        404: ModelChannel.LeaveError.notJoined,
      },
    },
  )
  .get(
    "/get-info/:channelId",
    async ({ params: { channelId }, CheckToken: { _userId } }) => {
      const channelData = await ServiceChannel.GetInfo(channelId, _userId);

      return {
        message: "Channel info ready",
        data: channelData,
      };
    },
    {
      params: t.Object({
        channelId: t.String(),
      }),
      detail: {
        description: "チャンネル単体の情報を取得します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.GetInfoSuccess,
        404: ModelChannel.GetInfoError.channelNotFound,
      },
    },
  )
  .get(
    "/list",
    async ({ CheckToken: { _userId } }) => {
      const ChannelList = await ServiceChannel.List(_userId);

      return {
        message: "Channel list ready",
        data: ChannelList,
      };
    },
    {
      detail: {
        description: "チャンネル一覧を取得します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.ListSuccess,
      },
    },
  )
  .post(
    "/get-history/:channelId",
    async ({ params: { channelId }, body, CheckToken: { _userId } }) => {
      const results = await ServiceChannel.GetHistory(channelId, body, _userId);

      return {
        message: "History fetched",
        data: {
          history: results.history, //履歴データ
          ImageDimensions: results.ImageDimensions, //画像用のサイズデータ(縦幅、横幅)
          atTop: results.atTop, //最初まで取得したかどうか
          atEnd: results.atEnd, //最新まで取得したかどうか
        },
      };
    },
    {
      params: t.Object({
        channelId: t.String(),
      }),
      body: t.Optional(
        t.Object({
          messageIdFrom: t.Optional(t.String()),
          messageTimeFrom: t.Optional(t.String()),
          fetchLength: t.Number({ default: 30, minimum: 1, maximum: 30 }),
          fetchDirection: t.Union([t.Literal("older"), t.Literal("newer")], {
            default: "older",
          }),
        }),
      ),
      detail: {
        description: "チャンネルのメッセージ履歴を取得します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.GetHistorySuccess,
        400: ModelChannel.GetHistoryError.invalidTimeFormat,
        404: t.Union([
          ModelChannel.GetHistoryError.channelNotFound,
          ModelChannel.GetHistoryError.messageCursorNotFound,
        ]),
      },
    },
  )
  .get(
    "/search",
    async ({ query: { query, cursorChannelId }, CheckToken: { _userId } }) => {
      const channelInfos = await ServiceChannel.Search(
        query,
        _userId,
        cursorChannelId,
      );

      return {
        message: "Searched channels",
        data: channelInfos,
      };
    },
    {
      query: t.Object({
        query: t.String({ minLength: 1, maxLength: 100 }),
        cursorChannelId: t.Optional(t.String()),
      }),
      detail: {
        description:
          "チャンネル情報を検索します。queryは大小を区別しない前方一致、cursorChannelIdで継続取得(名前順・最大50件)",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.SearchSuccess,
        400: ModelChannel.SearchError.cursorChannelNotFound,
      },
    },
  )

  .use(Middleware.CheckRoleTerm)

  .post(
    "/invite",
    async ({
      body: { channelId, userId },
      CheckToken: { _userId },
      server,
    }) => {
      //招待処理
      await ServiceChannel.Invite(channelId, userId, _userId);

      //WSチャンネルを登録させる
      Util.wsUserInstance.subscribe(userId, `channel::${channelId}`);

      //システムメッセージを送信
      Util.sendSystemMessage(channelId, userId, "CHANNEL_INVITED", server);

      //チャンネル参加を本人にWSで通知
      server?.publish(
        `user::${userId}`,
        JSON.stringify({
          signal: "channel::Join",
          data: {
            channelId,
          },
        }),
      );

      return {
        message: "User invited",
      };
    },
    {
      body: t.Object({
        channelId: t.String(),
        userId: t.String(),
      }),
      detail: {
        description: "チャンネルにユーザーを招待します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.InviteSuccess,
        400: t.Union([
          ModelChannel.InviteError.alreadyJoined,
          ModelChannel.InviteError.channelLimitExceeded,
        ]),
        403: ModelChannel.InviteError.notJoinedOrChannelNotFound,
        404: ModelChannel.InviteError.userNotFound,
      },
      checkRoleTerm: "manageChannel",
    },
  )
  .post(
    "/kick",
    async ({
      body: { channelId, userId },
      CheckToken: { _userId },
      server,
    }) => {
      //キック処理
      await ServiceChannel.Kick(channelId, userId, _userId);

      //WSチャンネルを登録解除
      Util.wsUserInstance.unsubscribe(userId, `channel::${channelId}`);

      //システムメッセージを送信
      Util.sendSystemMessage(channelId, userId, "CHANNEL_KICKED", server);

      //チャンネル退出を本人にWSで通知
      server?.publish(
        `user::${userId}`,
        JSON.stringify({
          signal: "channel::Left",
          data: {
            channelId,
          },
        }),
      );

      return {
        message: "User kicked",
      };
    },
    {
      body: t.Object({
        channelId: t.String(),
        userId: t.String(),
      }),
      detail: {
        description: "チャンネルからユーザーをキックします",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.KickSuccess,
        400: ModelChannel.KickError.cannotKickSelf,
        403: ModelChannel.KickError.notJoined,
      },
      checkRoleTerm: "manageChannel",
    },
  )
  .post(
    "/update",
    async ({
      body: { name, description, isArchived, channelId, viewableRole },
      server,
      CheckToken: { _userId },
    }) => {
      const channelDataUpdated = await ServiceChannel.Update(
        channelId,
        name,
        description,
        isArchived,
        viewableRole,
        _userId,
      );

      //WSで通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "channel::UpdateChannel",
          data: channelDataUpdated,
        }),
      );

      return {
        message: "Channel updated",
        data: channelDataUpdated,
      };
    },
    {
      body: t.Object({
        channelId: t.String({ minLength: 1 }),
        name: t.Optional(t.String({ maxLength: NAME_MAX_LENGTH })),
        description: t.Optional(t.String()),
        viewableRole: t.Optional(t.Array(t.String())),
        isArchived: t.Optional(t.Boolean()),
      }),
      detail: {
        description: "チャンネル情報を更新します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.UpdateSuccess,
        400: ModelChannel.UpdateError.noDataToUpdate,
        404: ModelChannel.UpdateError.channelNotFound,
      },
      checkRoleTerm: "manageChannel",
    },
  )
  .put(
    "/create",
    async ({
      body: { channelName, description = "" },
      CheckToken: { _userId },
    }) => {
      const newChannel = await ServiceChannel.Create(
        channelName,
        description,
        _userId,
      );

      return {
        message: "Channel created",
        data: {
          channelId: newChannel.id,
        },
      };
    },
    {
      body: t.Object({
        channelName: t.String({ minLength: 1, maxLength: NAME_MAX_LENGTH }),
        description: t.Optional(t.String()),
      }),
      detail: {
        description: "チャンネルを作成します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.CreateSuccess,
      },
      checkRoleTerm: "manageChannel",
    },
  )
  .delete(
    "/delete",
    async ({ body: { channelId }, server, CheckToken: { _userId } }) => {
      //チャンネル削除処理
      await ServiceChannel.Delete(channelId, _userId, server);

      return {
        message: "Channel deleted",
      };
    },
    {
      body: t.Object({
        channelId: t.String(),
      }),
      detail: {
        description: "チャンネルを削除します",
        tags: ["Channel"],
      },
      response: {
        200: ModelChannel.DeleteSuccess,
        404: ModelChannel.DeleteError.channelNotFound,
      },
      checkRoleTerm: "manageChannel",
    },
  );
