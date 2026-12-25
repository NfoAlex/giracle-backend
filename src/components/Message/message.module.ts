import Elysia, { file, status, t } from "elysia";
import { Middleware } from "../../Middlewares";
import { Util } from "../../Util";
import { ModelMessage } from "./message.model";
import { ServiceMessage } from "./message.service";

export const message = new Elysia({ prefix: "/message" })
  .use(Middleware.CheckToken)
  .get(
    "/:messageId",
    async ({ params: { messageId }, CheckToken: { _userId } }) => {
      const message = await ServiceMessage.Get(messageId, _userId);

      return {
        message: "Fetched message",
        data: message,
      };
    },
    {
      params: t.Object({
        messageId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "メッセージを単体で取得します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.GetSuccess,
        404: ModelMessage.GetError.messageNotFound,
      },
    },
  )
  .get(
    "/get-new",
    async ({ CheckToken: { _userId } }) => {
      const news = await ServiceMessage.GetNew(_userId);

      return {
        message: "Fetched news",
        data: news,
      };
    },
    {
      detail: {
        description: "チャンネルごとの新着メッセージがあるかどうかを取得します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.GetNewSuccess,
      },
    },
  )
  .get(
    "/read-time/get",
    async ({ CheckToken: { _userId } }) => {
      const readTime = await ServiceMessage.GetReadTime(_userId);

      return {
        message: "Fetched read time",
        data: readTime,
      };
    },
    {
      detail: {
        description: "既読時間の設定を取得します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.GetReadTimeSuccess,
        404: ModelMessage.GetReadTimeError.readTimeNotFound,
      },
    },
  )
  .post(
    "/read-time/update",
    async ({
      CheckToken: { _userId },
      body: { channelId, readTime },
      server,
    }) => {
      const readTimeUpdated = await ServiceMessage.UpdateReadTime(
        channelId,
        readTime,
        _userId,
      );

      //WSで通知
      server?.publish(
        `user::${_userId}`,
        JSON.stringify({
          signal: "message::ReadTimeUpdated",
          data: readTimeUpdated,
        }),
      );

      return {
        message: "Updated read time",
        data: readTimeUpdated,
      };
    },
    {
      body: t.Object({
        readTime: t.Date(),
        channelId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "既読時間の設定を更新します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.UpdateReadTimeSuccess,
        400: ModelMessage.UpdateReadTimeError.readTimeAlreadyNewer,
        404: ModelMessage.UpdateReadTimeError.channelNotFound,
      },
    },
  )
  .get(
    "/search",
    async ({
      query: {
        content,
        channelId,
        userId,
        hasUrlPreview,
        hasFileAttachment,
        loadIndex,
        sort,
      },
      CheckToken: { _userId },
    }) => {
      const messages = await ServiceMessage.Search(
        content,
        channelId,
        userId,
        hasUrlPreview,
        hasFileAttachment,
        loadIndex,
        _userId,
        sort,
      );

      return {
        message: "Searched messages",
        data: messages,
      };
    },
    {
      query: t.Object({
        content: t.Optional(t.String({ minLength: 1 })),
        channelId: t.Optional(t.String({ minLength: 1 })),
        userId: t.Optional(t.String({ minLength: 1 })),
        hasUrlPreview: t.Optional(t.Union([t.Boolean(), t.Undefined()])),
        hasFileAttachment: t.Optional(t.Union([t.Boolean(), t.Undefined()])),
        loadIndex: t.Optional(t.Number({ minimum: 1, default: 1 })),
        sort: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
      }),
      detail: {
        description: "メッセージを検索します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.SearchSuccess,
        403: ModelMessage.SearchError.notAllowedToViewChannel,
      },
    },
  )
  .post(
    "/file/upload",
    async ({ body: { channelId, file }, CheckToken: { _userId }, status }) => {
      //ファイル無しはバリデーションエラー(500)にせず400で明示する
      if (!file) throw status(400, "File is required");

      const fileId = await ServiceMessage.UploadFile(channelId, file, _userId);

      return {
        message: "File uploaded",
        data: {
          fileId,
        },
      };
    },
    {
      body: t.Object({
        channelId: t.String({ minLength: 1 }),
        file: t.Optional(t.File()),
      }),
      detail: {
        description: "ファイルをアップロードします",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.UploadFileSuccess,
        400: t.Union([
          ModelMessage.UploadFileError.fileRequired,
          ModelMessage.UploadFileError.invalidChannelId,
          ModelMessage.UploadFileError.notJoined,
          ModelMessage.UploadFileError.fileTooLarge,
          ModelMessage.UploadFileError.invalidFileType,
        ]),
      },
    },
  )
  .get(
    "/file/:fileId",
    async ({ params: { fileId }, set, CheckToken: { _userId } }) => {
      const fileData = await ServiceMessage.GetFile(fileId, _userId);

      //画像のキャッシュ期間を設定
      set.headers["Cache-Control"] = "private, max-age=604800"; // 1週間
      //格納型XSS対策: インライン実行を防ぐ
      set.headers["Content-Disposition"] = "attachment";
      set.headers["X-Content-Type-Options"] = "nosniff";

      return file(
        `./STORAGE/file/${fileData.channelId}/${fileData.savedFileName}`,
      );
    },
    {
      params: t.Object({
        fileId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "ファイルをアップロードします",
        tags: ["Message"],
      },
      response: {
        400: ModelMessage.GetFileError.hiddenInPrivateChannel,
        404: ModelMessage.GetFileError.fileNotFound,
      },
    },
  )
  .get(
    "/url-thumbnail",
    async ({ query: { targetUrl, forFavicon }, set }) => {
      const image = await ServiceMessage.GetUrlThumbnail(targetUrl, forFavicon);
      if (image === null) throw status(400, "Failed to fetch thumbnail");

      //画像のキャッシュ期間を設定
      set.headers["Cache-Control"] = "public, max-age=604800"; // 1週間
      //格納型XSS対策: インライン実行を防ぐ
      set.headers["Content-Disposition"] = "attachment";
      set.headers["X-Content-Type-Options"] = "nosniff";

      return image;
    },
    {
      query: t.Object({
        targetUrl: t.String({ format: "uri" }),
        forFavicon: t.Boolean({ default: false }),
      }),
      detail: {
        description: "URLプレビュー用に圧縮されたサムネイルを取得します",
        tags: ["Message"],
      },
      response: {
        400: ModelMessage.GetUrlThumbnailError.failedToFetchThumbnail,
      },
    },
  )
  .delete(
    "/delete",
    async ({ body: { messageId }, CheckToken: { _userId }, server }) => {
      const messageDeleted = await ServiceMessage.Delete(messageId, _userId);

      //WSで通知
      server?.publish(
        `channel::${messageDeleted.channelId}`,
        JSON.stringify({
          signal: "message::MessageDeleted",
          data: {
            messageId: messageDeleted.id,
            channelId: messageDeleted.channelId,
          },
        }),
      );

      return {
        message: "Message deleted",
        data: messageDeleted.id,
      };
    },
    {
      body: t.Object({
        messageId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "メッセージを削除します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.DeleteSuccess,
        403: ModelMessage.DeleteError.notOwner,
        404: ModelMessage.DeleteError.messageNotFound,
      },
    },
  )
  .post(
    "/pin",
    async ({ body: { messageId }, CheckToken: { _userId }, server }) => {
      const [pinned] = await ServiceMessage.Pin(_userId, messageId);

      server?.publish(
        `channel::${pinned.channelId}`,
        JSON.stringify({
          signal: "message::Pinned",
          data: {
            messageId: pinned.messageId,
            channelId: pinned.channelId,
          },
        }),
      );

      return {
        message: "Message pinned",
        data: pinned,
      };
    },
    {
      body: t.Object({
        messageId: t.String(),
      }),
      detail: {
        description: "メッセージをピン留めします",
        tags: ["Message", "Pin"],
      },
      response: {
        200: ModelMessage.PinSuccess,
        400: ModelMessage.PinError.alreadyPinned,
        404: ModelMessage.PinError.notFound,
        500: ModelMessage.PinError.internalError,
      },
    },
  )
  .delete(
    "/pin",
    async ({ body: { messageId }, CheckToken: { _userId }, server }) => {
      const unpinned = await ServiceMessage.Unpin(messageId, _userId);

      server?.publish(
        `channel::${unpinned.channelId}`,
        JSON.stringify({
          signal: "message::Unpinned",
          data: {
            messageId: unpinned.messageId,
            channelId: unpinned.channelId,
          },
        }),
      );

      return {
        message: "Message unpinned",
        data: unpinned,
      };
    },
    {
      body: t.Object({
        messageId: t.String(),
      }),
      detail: {
        description: "メッセージのピン留めを外します",
        tags: ["Message", "Pin"],
      },
      response: {
        200: ModelMessage.UnpinSuccess,
        400: ModelMessage.UnpinError.notPinned,
        404: ModelMessage.UnpinError.notFound,
        500: ModelMessage.UnpinError.internalError,
      },
    },
  )
  .get(
    "/pin",
    async ({
      query: { channelId, cursorMessageId, fetchLength },
      CheckToken: { _userId },
    }) => {
      const pinned = await ServiceMessage.GetPinned(
        channelId,
        cursorMessageId,
        fetchLength ?? 30,
        _userId,
      );

      return {
        message: "Fetched pinned messages",
        data: pinned,
      };
    },
    {
      query: t.Object({
        channelId: t.String({ minLength: 1 }),
        cursorMessageId: t.Optional(t.String({ minLength: 1 })),
        fetchLength: t.Optional(t.Integer({ minimum: 1, maximum: 30 })),
      }),
      detail: {
        description: "チャンネルのピン留め一覧をピン留め順で取得します",
        tags: ["Message", "Pin"],
      },
      response: {
        200: ModelMessage.GetPinnedSuccess,
        404: t.Union([
          ModelMessage.GetPinnedError.channelNotFound,
          ModelMessage.GetPinnedError.messageCursorNotFound,
        ]),
      },
    },
  )
  .get(
    "/inbox",
    async ({ CheckToken: { _userId } }) => {
      //通知を取得する
      const inboxAll = await ServiceMessage.GetInbox(_userId);

      return {
        message: "Fetched inbox",
        data: inboxAll,
      };
    },
    {
      detail: {
        description: "通知を取得します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.GetInboxSuccess,
      },
    },
  )
  .post(
    "/inbox/read",
    async ({ body: { messageId }, CheckToken: { _userId }, server }) => {
      await ServiceMessage.ReadInbox(messageId, _userId);

      //WSで通知の既読を通知
      server?.publish(
        `user::${_userId}`,
        JSON.stringify({
          signal: "inbox::Deleted",
          data: {
            messageId,
            type: "mention",
          },
        }),
      );

      return {
        message: "Inbox read",
        data: messageId,
      };
    },
    {
      body: t.Object({
        messageId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "通知を既読にします",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.ReadInboxSuccess,
        404: ModelMessage.ReadInboxError.inboxNotFound,
      },
    },
  )
  .post(
    "/inbox/clear",
    async ({ CheckToken: { _userId }, server }) => {
      await ServiceMessage.ClearInbox(_userId);

      //WSで通知の全既読を通知
      server?.publish(
        `user::${_userId}`,
        JSON.stringify({
          signal: "inbox::Clear",
          data: null,
        }),
      );

      return {
        message: "Inbox cleared",
        data: null,
      };
    },
    {
      detail: {
        description: "通知をすべて既読したとして削除する",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.ClearInboxSuccess,
      },
    },
  )
  .post(
    "/emoji-reaction",
    async ({
      body: { messageId, channelId, emojiCode },
      CheckToken: { _userId },
      server,
    }) => {
      const reaction = await ServiceMessage.Reaction(
        messageId,
        channelId,
        emojiCode,
        _userId,
      );

      //WSで通知
      server?.publish(
        `channel::${channelId}`,
        JSON.stringify({
          signal: "message::AddReaction",
          data: reaction,
        }),
      );

      return {
        message: "Message reacted.",
        data: reaction,
      };
    },
    {
      body: t.Object({
        messageId: t.String({ minLength: 1 }),
        channelId: t.String({ minLength: 1 }),
        emojiCode: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "絵文字リアクションをする",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.ReactionSuccess,
        400: t.Union([
          ModelMessage.ReactionError.alreadyReacted,
          ModelMessage.ReactionError.reactionLimitExceeded,
        ]),
        404: ModelMessage.ReactionError.messageNotFound,
      },
    },
  )
  .get(
    "/who-reacted",
    async ({
      query: { messageId, emojiCode, cursor },
      CheckToken: { _userId },
    }) => {
      //リアクションしたユーザーを取得
      const messageWithReactions = await ServiceMessage.GetWhoReacted(
        messageId,
        emojiCode,
        _userId,
        cursor,
      );

      return {
        message: "Fetched reactions",
        data: messageWithReactions.MessageReaction.map((r) => r.userId),
      };
    },
    {
      query: t.Object({
        messageId: t.String({ minLength: 1 }),
        emojiCode: t.String({ minLength: 1 }),
        cursor: t.Optional(t.Number({ minimum: 1 })),
      }),
      detail: {
        description: "絵文字リアクションをしたユーザーを取得する",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.GetWhoReactedSuccess,
        400: ModelMessage.GetWhoReactedError.messageNotFoundOrPrivate,
      },
    },
  )
  .delete(
    "/delete-emoji-reaction",
    async ({
      body: { messageId, channelId, emojiCode },
      CheckToken: { _userId },
      server,
    }) => {
      const reactionDeleted = await ServiceMessage.DeleteEmojiReaction(
        messageId,
        emojiCode,
        _userId,
      );

      //WSで通知
      server?.publish(
        `channel::${channelId}`,
        JSON.stringify({
          signal: "message::DeleteReaction",
          data: reactionDeleted,
        }),
      );

      return {
        message: "Reaction deleted",
        data: reactionDeleted,
      };
    },
    {
      body: t.Object({
        messageId: t.String({ minLength: 1 }),
        channelId: t.String({ minLength: 1 }),
        emojiCode: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "自分の絵文字リアクションを削除する",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.DeleteEmojiReactionSuccess,
        404: t.Union([
          ModelMessage.DeleteEmojiReactionError.messageNotFound,
          ModelMessage.DeleteEmojiReactionError.reactionNotFound,
        ]),
      },
    },
  )

  .use(Middleware.UrlPreviewControl)

  .post(
    "/send",
    async ({
      body: { channelId, message, fileIds, replyingMessageId },
      CheckToken: { _userId },
      server,
    }) => {
      //メッセージの保存処理
      const { messageSaved, messageReplyingTo } = await ServiceMessage.Send(
        channelId,
        message,
        fileIds,
        replyingMessageId,
        _userId,
      );

      //メッセージ本文をもとに相手Inboxへ追加
      const mentionedUserIds = await ServiceMessage.addToInbox(
        messageSaved.id,
        messageSaved.content,
        messageSaved.channelId,
      );

      //WSでBotと同時に通知
      server?.publish(
        `channel::${channelId}`,
        JSON.stringify({
          signal: "message::SendMessage",
          data: messageSaved,
        }),
      );
      server?.publish(
        `bot::channel::${channelId}`,
        JSON.stringify({
          signal: "message::UpdateMessage",
          data: messageSaved,
        }),
      );

      //メッセージ送信に伴う通知(メンション / 返信 / 全通知)
      await Util.sendMessageNotifications({
        channelId,
        messageSaved,
        mentionedUserIds,
        messageReplyingTo,
        senderId: _userId,
        server,
      });

      return {
        message: "Message sent",
        data: messageSaved,
      };
    },
    {
      body: t.Object({
        channelId: t.String({ minLength: 1 }),
        message: t.String(),
        fileIds: t.Optional(t.Array(t.String({ minLength: 1 }))),
        replyingMessageId: t.Optional(t.String()),
      }),
      detail: {
        description: "メッセージを送信します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.SendSuccess,
        400: t.Union([
          ModelMessage.SendError.messageEmpty,
          ModelMessage.SendError.messageTooLong,
          ModelMessage.SendError.notJoined,
          ModelMessage.SendError.replyingMessageNotFound,
          ModelMessage.SendError.replyingMessageNotFoundInChannel,
          ModelMessage.SendError.attachedFileNotFound,
          ModelMessage.SendError.invalidFileAttachment,
        ]),
        500: ModelMessage.SendError.internalServerError,
      },
      bindUrlPreview: true,
    },
  )
  .post(
    "/edit",
    async ({
      body: { messageId, message },
      CheckToken: { _userId },
      server,
    }) => {
      const messageEditing = await ServiceMessage.Edit(
        messageId,
        message,
        _userId,
      );

      //WSでBotと同時に通知
      server?.publish(
        `channel::${messageEditing.channelId}`,
        JSON.stringify({
          signal: "message::UpdateMessage",
          data: messageEditing,
        }),
      );
      server?.publish(
        `bot::channel::${messageEditing.channelId}`,
        JSON.stringify({
          signal: "message::UpdateMessage",
          data: messageEditing,
        }),
      );

      return {
        message: "Message edited",
        data: messageEditing,
      };
    },
    {
      body: t.Object({
        messageId: t.String({ minLength: 1 }),
        //空白チェックはService側で400にするためminLengthは付けない
        message: t.String(),
      }),
      detail: {
        description: "メッセージを編集します",
        tags: ["Message"],
      },
      response: {
        200: ModelMessage.EditSuccess,
        400: t.Union([
          ModelMessage.EditError.messageEmpty,
          ModelMessage.EditError.messageTooLong,
          ModelMessage.EditError.alreadySame,
        ]),
        403: ModelMessage.EditError.notSender,
        404: ModelMessage.EditError.notFound,
      },
      bindUrlPreview: true,
    },
  );
