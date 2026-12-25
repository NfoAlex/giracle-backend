import Elysia, { status, t } from "elysia";
import { Middleware } from "../../Middlewares";
import { ModelServer } from "./server.model";
import { ServiceServer } from "./server.service";

export const server = new Elysia({ prefix: "/server" })
  .get(
    "/config",
    async () => {
      const { config, isFirstUser } = await ServiceServer.Config();

      return {
        message: "Server config fetched" as const,
        data: { ...config, isFirstUser, id: undefined }, // idは返さない,
      };
    },
    {
      detail: {
        description: "サーバーの設定を取得します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.ConfigSuccess,
        500: ModelServer.ConfigError.serverConfigNotFound,
      },
    },
  )
  .get(
    "/banner",
    async () => {
      //statusも含めこの中で行う
      await ServiceServer.Banner();
      //念の為
      return status(500, "Something went wrong");
    },
    {
      detail: {
        description: "サーバーのアイコン画像を取得します",
        tags: ["Server"],
      },
      response: {
        404: ModelServer.BannerError.bannerNotFound,
        500: ModelServer.BannerError.somethingWentWrong,
      },
    },
  )

  .use(Middleware.CheckToken)
  .use(Middleware.CheckRoleTerm)
  .get(
    "/get-invite",
    async () => {
      const invites = await ServiceServer.GetInvite();

      return {
        message: "Server invites fetched" as const,
        data: invites,
      };
    },
    {
      detail: {
        description: "サーバーの招待コード情報を取得します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.GetInviteSuccess,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .put(
    "/create-invite",
    async ({ body: { inviteCode, maxUsage }, CheckToken: { _userId } }) => {
      const newInvite = await ServiceServer.CreateInvite(
        inviteCode,
        maxUsage,
        _userId,
      );

      return {
        message: "Server invite created",
        data: newInvite,
      };
    },
    {
      body: t.Object({
        inviteCode: t.String({ minLength: 1 }),
        maxUsage: t.Optional(
          t.Number({ minimum: -1, default: 5, maximum: 9999 }),
        ),
      }),
      detail: {
        description: "サーバーの招待コードを作成します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.CreateInviteSuccess,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .delete(
    "/delete-invite",
    async ({ body: { inviteId } }) => {
      await ServiceServer.DeleteInvite(inviteId);

      return {
        message: "Server invite deleted",
        data: {
          id: inviteId,
        },
      };
    },
    {
      body: t.Object({
        inviteId: t.Number(),
      }),
      detail: {
        description: "サーバーの招待コードを作成します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.DeleteInviteSuccess,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .post(
    "/change-info",
    async ({ body: { name, introduction }, server }) => {
      const serverinfo = await ServiceServer.ChangeInfo(name, introduction);

      //WSで全体へ通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "server::ConfigUpdate",
          data: { ...serverinfo, id: undefined },
        }),
      );

      return {
        message: "Server info updated",
        data: { ...serverinfo, id: undefined }, // idは返さない
      };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        introduction: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "サーバーの基本情報を変更します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.ChangeInfoSuccess,
        500: ModelServer.ChangeInfoError.serverConfigNotFound,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .post(
    "/change-config",
    async ({
      body: {
        RegisterAvailable,
        RegisterInviteOnly,
        RegisterAnnounceChannelId,
        MessageMaxLength,
        MessageMaxFileSize,
        DefaultJoinChannel,
        BotEnabled,
      },
      server,
    }) => {
      const serverinfo = await ServiceServer.ChangeConfig(
        RegisterAvailable,
        RegisterInviteOnly,
        RegisterAnnounceChannelId,
        MessageMaxLength,
        MessageMaxFileSize,
        DefaultJoinChannel,
        BotEnabled,
      );

      //WSで全体へ通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "server::ConfigUpdate",
          data: { ...serverinfo, id: undefined }, // idは返さない
        }),
      );

      return {
        message: "Server config updated",
        data: { ...serverinfo, id: undefined }, // idは返さない
      };
    },
    {
      body: t.Object({
        RegisterAvailable: t.Optional(t.Boolean()),
        RegisterInviteOnly: t.Optional(t.Boolean()),
        RegisterAnnounceChannelId: t.Optional(t.String()),
        MessageMaxLength: t.Optional(t.Number()),
        MessageMaxFileSize: t.Optional(t.Number()),
        DefaultJoinChannel: t.Optional(t.Array(t.String())),
        BotEnabled: t.Optional(t.Boolean()),
      }),
      detail: {
        description: "サーバーの設定を変更します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.ChangeConfigSuccess,
        500: ModelServer.ChangeConfigError.serverConfigNotFound,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .post(
    "/change-banner",
    async ({ body: { banner } }) => {
      await ServiceServer.ChangeBanner(banner);
      return {
        message: "Server banner changed",
      };
    },
    {
      body: t.Object({
        banner: t.File(),
      }),
      detail: {
        description: "サーバーのバナー画像を変更します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.ChangeBannerSuccess,
        400: t.Union([
          ModelServer.ChangeBannerError.fileTooLarge,
          ModelServer.ChangeBannerError.invalidFileType,
        ]),
      },
      checkRoleTerm: "manageServer",
    },
  )
  .get(
    "/custom-emoji/:code",
    async ({ params: { code }, set }) => {
      //画像のキャッシュ期間を設定
      set.headers["Cache-Control"] = "public, max-age=259200"; // 3日
      //絵文字を返す
      const customEmoji = await ServiceServer.GetCustomEmoji(code);
      if (customEmoji === null) {
        throw status(404, "Custom emoji not found");
      }

      return customEmoji;
    },
    {
      params: t.Object({
        code: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "指定のカスタム絵文字を取得します",
        tags: ["Server"],
      },
      response: {
        404: ModelServer.GetCustomEmojiError.customEmojiNotFound,
      },
    },
  )
  .get(
    "/custom-emoji",
    async () => {
      const customEmojis = await ServiceServer.GetCustomEmojis();

      return {
        message: "Custom emojis fetched" as const,
        data: customEmojis,
      };
    },
    {
      detail: {
        description: "カスタム絵文字一覧を取得します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.GetCustomEmojisSuccess,
      },
    },
  )
  .put(
    "/custom-emoji/upload",
    async ({ body: { emoji, emojiCode }, server, CheckToken: { _userId } }) => {
      const emojiUploaded = await ServiceServer.uploadCustomEmoji(
        emoji,
        emojiCode,
        _userId,
      );

      //WSで通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "server::CustomEmojiUploaded",
          data: emojiUploaded,
        }),
      );

      return {
        message: "Emoji uploaded",
        data: emojiUploaded,
      };
    },
    {
      body: t.Object({
        emojiCode: t.String({ minLength: 1 }),
        emoji: t.File(),
      }),
      detail: {
        description: "カスタム絵文字を追加します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.UploadCustomEmojiSuccess,
        400: t.Union([
          ModelServer.UploadCustomEmojiError.fileTooLarge,
          ModelServer.UploadCustomEmojiError.invalidFileType,
          ModelServer.UploadCustomEmojiError.codeContainsSpaces,
          ModelServer.UploadCustomEmojiError.codeContainsFullWidth,
          ModelServer.UploadCustomEmojiError.codeAlreadyExists,
        ]),
      },
      checkRoleTerm: "manageEmoji",
    },
  )
  .delete(
    "/custom-emoji/delete",
    async ({ body: { emojiCode }, server }) => {
      const emojiDeleted = await ServiceServer.DeleteCustomEmoji(emojiCode);

      //WSで通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "server::CustomEmojiDeleted",
          data: emojiDeleted,
        }),
      );

      return {
        message: "Emoji deleted",
        data: emojiDeleted,
      };
    },
    {
      body: t.Object({
        emojiCode: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "カスタム絵文字を削除します",
        tags: ["Server"],
      },
      response: {
        200: ModelServer.DeleteCustomEmojiSuccess,
      },
      checkRoleTerm: "manageEmoji",
    },
  )
  .get(
    "/storage-usage",
    async () => {
      const totalSize = await ServiceServer.StorageUsage();

      return {
        message: "Server storage usage fetched" as const,
        data: totalSize,
      };
    },
    {
      detail: {
        description: "サーバーのストレージ使用量を取得します",
        tags: ["Server", "File"],
      },
      response: {
        200: ModelServer.StorageUsageSuccess,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .delete(
    "/delete-old-files",
    async ({ body: { deleteOlderThan } }) => {
      const hasMoreFiles = await ServiceServer.DeleteOldFiles(deleteOlderThan);

      return {
        message: "Files deleted",
        data: { hasMoreFiles },
      };
    },
    {
      body: t.Object({
        deleteOlderThan: t.Date(),
      }),
      checkRoleTerm: "manageServer",
      detail: {
        description:
          "サーバー上にある指定時間より古いファイルをすべて削除します",
        tags: ["Server", "File"],
      },
      response: {
        200: ModelServer.DeleteOldFilesSuccess,
      },
    },
  )
  .get(
    "/log",
    async ({ query: { targetDate, cursorLogId } }) => {
      const logs = await ServiceServer.GetLogs(
        new Date(targetDate),
        cursorLogId,
      );

      return {
        message: "Fetched request logs",
        data: logs,
      };
    },
    {
      detail: {
        description: "リクエストログを取得します",
        tags: ["Server"],
      },
      query: t.Object({
        targetDate: t.String({ format: "date" }),
        cursorLogId: t.Optional(t.String()),
      }),
      response: {
        200: ModelServer.GetLogsSuccess,
        400: t.Union([
          ModelServer.GetLogsError.invalidDate,
          ModelServer.GetLogsError.invalidCursorLogId,
          ModelServer.GetLogsError.cursorLogIdOutOfRange,
        ]),
      },
      checkRoleTerm: "manageServer",
    },
  )
  .get(
    "/log-group",
    async ({ query: { type, userId, cursorLogDate, includeFirstLogs } }) => {
      const logs = await ServiceServer.GetLogGroup(
        {
          type,
          userId,
          cursorLogDate,
        },
        includeFirstLogs,
      );

      return {
        message: "Fetched request log counts by day",
        data: logs,
      };
    },
    {
      detail: {
        description: "リクエストログを取得します",
        tags: ["Server"],
      },
      query: t.Object({
        type: t.Optional(t.Union([t.Literal("success"), t.Literal("error")])),
        userId: t.Optional(t.String({ minLength: 1 })),
        cursorLogDate: t.Optional(t.String({ format: "date" })),
        includeFirstLogs: t.Optional(t.Boolean({ default: false })),
      }),
      response: {
        200: ModelServer.GetLogGroupSuccess,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .post(
    "/bot/set-approve",
    async ({ body: { botId, isApproved } }) => {
      const botUpdated = await ServiceServer.UpdateApprove(botId, isApproved);

      return {
        message: "Bot updated",
        data: botUpdated,
      };
    },
    {
      body: t.Object({
        botId: t.String(),
        isApproved: t.Boolean(),
      }),
      response: {
        200: ModelServer.SetBotApproveSuccess,
        404: ModelServer.SetBotApproveError.botNotFound,
      },
      checkRoleTerm: "manageServer",
    },
  );
