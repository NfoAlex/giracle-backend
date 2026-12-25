import { t } from "elysia";

const MessageFileAttachedSchema = t.Object({
  actualFileName: t.String(),
  channelId: t.String(),
  createdAt: t.Date(),
  id: t.String(),
  messageId: t.Nullable(t.String()),
  savedFileName: t.String(),
  size: t.Integer(),
  type: t.String(),
  userId: t.String(),
});

const MessageUrlPreviewSchema = t.Object({
  description: t.Nullable(t.String()),
  faviconLink: t.Nullable(t.String()),
  id: t.Integer(),
  imageLink: t.Nullable(t.String()),
  messageId: t.String(),
  title: t.String(),
  type: t.String(),
  url: t.String(),
  videoLink: t.Nullable(t.String()),
});

const MessageBaseSchema = t.Object({
  channelId: t.String(),
  content: t.String(),
  createdAt: t.Date(),
  id: t.String(),
  isEdited: t.Boolean(),
  isSystemMessage: t.Boolean(),
  replyingMessageId: t.Nullable(t.String()),
  userId: t.String(),
});

const MessageWithRelationsSchema = t.Object({
  isPinned: t.Boolean(),
  MessageFileAttached: t.Array(MessageFileAttachedSchema),
  MessageUrlPreview: t.Array(MessageUrlPreviewSchema),
  channelId: t.String(),
  content: t.String(),
  createdAt: t.Date(),
  id: t.String(),
  isEdited: t.Boolean(),
  isSystemMessage: t.Boolean(),
  replyingMessageId: t.Nullable(t.String()),
  userId: t.String(),
});

const MessageWithFilesSchema = t.Object({
  MessageFileAttached: t.Array(MessageFileAttachedSchema),
  channelId: t.String(),
  content: t.String(),
  createdAt: t.Date(),
  id: t.String(),
  isEdited: t.Boolean(),
  isSystemMessage: t.Boolean(),
  replyingMessageId: t.Nullable(t.String()),
  userId: t.String(),
});

const MessageEditedSchema = t.Object({
  id: t.String(),
  channelId: t.String(),
  content: t.String(),
  isEdited: t.Boolean(),
  userId: t.String(),
});

const MessageReadTimeSchema = t.Object({
  readTime: t.Date(),
  channelId: t.String(),
  userId: t.String(),
});

const MessagePinnedSchema = t.Object({
  id: t.Integer(),
  pinnedBy: t.String(),
  messageId: t.String(),
  channelId: t.String(),
  createdAt: t.Date(),
});

const PinnedMessageItemSchema = t.Object({
  isPinned: t.Literal(true),
  pinnedBy: t.String(),
  pinnedAt: t.Date(),
  MessageFileAttached: t.Array(MessageFileAttachedSchema),
  MessageUrlPreview: t.Array(MessageUrlPreviewSchema),
  channelId: t.String(),
  content: t.String(),
  createdAt: t.Date(),
  id: t.String(),
  isEdited: t.Boolean(),
  isSystemMessage: t.Boolean(),
  replyingMessageId: t.Nullable(t.String()),
  userId: t.String(),
});

const InboxWithMessageSchema = t.Object({
  type: t.String(),
  happendAt: t.Date(),
  messageId: t.String(),
  channelId: t.String(),
  userId: t.String(),
  Message: MessageBaseSchema,
});

const MessageReactionSchema = t.Object({
  id: t.String(),
  channelId: t.String(),
  userId: t.String(),
  emojiCode: t.String(),
  messageId: t.Nullable(t.String()),
  reactedAt: t.Date(),
});

const messageTooLongSchema = t.TemplateLiteral(
  // biome-ignore lint/suspicious/noTemplateCurlyInString: TypeBox TemplateLiteralのプレースホルダ構文
  "Message is too long. Maximum length is ${number}",
);

export const ModelMessage = {
  GetSuccess: t.Object({
    message: t.Literal("Fetched message"),
    data: MessageWithRelationsSchema,
  }),
  GetError: {
    messageNotFound: t.Literal("Message not found"),
  },
  GetNewSuccess: t.Object({
    message: t.Literal("Fetched news"),
    data: t.Record(t.String(), t.Boolean()),
  }),
  GetReadTimeSuccess: t.Object({
    message: t.Literal("Fetched read time"),
    data: t.Array(MessageReadTimeSchema),
  }),
  GetReadTimeError: {
    readTimeNotFound: t.Literal("Read time not found"),
  },
  UpdateReadTimeSuccess: t.Object({
    message: t.Literal("Updated read time"),
    data: MessageReadTimeSchema,
  }),
  UpdateReadTimeError: {
    channelNotFound: t.Literal("Channel not found"),
    readTimeAlreadyNewer: t.Literal("Read time is already newer"),
  },
  SearchSuccess: t.Object({
    message: t.Literal("Searched messages"),
    data: t.Array(MessageWithRelationsSchema),
  }),
  SearchError: {
    notAllowedToViewChannel: t.Literal(
      "You are not allowed to view this channel",
    ),
  },
  UploadFileSuccess: t.Object({
    message: t.Literal("File uploaded"),
    data: t.Object({
      fileId: t.Object({
        id: t.String(),
      }),
    }),
  }),
  UploadFileError: {
    fileRequired: t.Literal("File is required"),
    invalidChannelId: t.Literal("Invalid channelId"),
    notJoined: t.Literal("You are not joined to this channel"),
    fileTooLarge: t.Literal("File size is too large"),
    invalidFileType: t.Literal("File type is invalid"),
  },
  GetFileError: {
    fileNotFound: t.Literal("File not found"),
    hiddenInPrivateChannel: t.Literal("This file is hidden in private channel"),
  },
  GetUrlThumbnailError: {
    failedToFetchThumbnail: t.Literal("Failed to fetch thumbnail"),
  },
  DeleteSuccess: t.Object({
    message: t.Literal("Message deleted"),
    data: t.String(),
  }),
  DeleteError: {
    messageNotFound: t.Literal("Message not found"),
    notOwner: t.Literal("You are not owner of this message"),
  },
  PinSuccess: t.Object({
    message: t.Literal("Message pinned"),
    data: MessagePinnedSchema,
  }),
  PinError: {
    notFound: t.Literal("Not found"),
    alreadyPinned: t.Literal("Already pinned"),
    internalError: t.Literal("Internal error"),
  },
  UnpinSuccess: t.Object({
    message: t.Literal("Message unpinned"),
    data: MessagePinnedSchema,
  }),
  UnpinError: {
    notFound: t.Literal("Not found"),
    notPinned: t.Literal("Message is not pinned"),
    internalError: t.Literal("Internal error"),
  },
  GetPinnedSuccess: t.Object({
    message: t.Literal("Fetched pinned messages"),
    data: t.Array(PinnedMessageItemSchema),
  }),
  GetPinnedError: {
    channelNotFound: t.Literal("Channel not found"),
    messageCursorNotFound: t.Literal("Message cursor position not found"),
  },
  GetInboxSuccess: t.Object({
    message: t.Literal("Fetched inbox"),
    data: t.Array(InboxWithMessageSchema),
  }),
  ReadInboxSuccess: t.Object({
    message: t.Literal("Inbox read"),
    data: t.String(),
  }),
  ReadInboxError: {
    inboxNotFound: t.Literal("Inbox not found"),
  },
  ClearInboxSuccess: t.Object({
    message: t.Literal("Inbox cleared"),
    data: t.Null(),
  }),
  ReactionSuccess: t.Object({
    message: t.Literal("Message reacted."),
    data: MessageReactionSchema,
  }),
  ReactionError: {
    messageNotFound: t.Literal("Message not found"),
    alreadyReacted: t.Literal("You already reacted this message"),
    reactionLimitExceeded: t.Literal("You can't react more than 10 times"),
  },
  GetWhoReactedSuccess: t.Object({
    message: t.Literal("Fetched reactions"),
    data: t.Array(t.String()),
  }),
  GetWhoReactedError: {
    messageNotFoundOrPrivate: t.Literal("Message not found or is private"),
  },
  DeleteEmojiReactionSuccess: t.Object({
    message: t.Literal("Reaction deleted"),
    data: MessageReactionSchema,
  }),
  DeleteEmojiReactionError: {
    messageNotFound: t.Literal("Message not found"),
    reactionNotFound: t.Literal("Reaction does not exist"),
  },
  SendSuccess: t.Object({
    message: t.Literal("Message sent"),
    data: MessageWithFilesSchema,
  }),
  SendError: {
    messageEmpty: t.Literal("Message is empty"),
    messageTooLong: messageTooLongSchema,
    notJoined: t.Literal("You are not joined this channel"),
    replyingMessageNotFound: t.Literal("Replying message not found"),
    replyingMessageNotFoundInChannel: t.Literal(
      "Replying message not found in this channel",
    ),
    attachedFileNotFound: t.Literal("Attached file not found"),
    invalidFileAttachment: t.Literal("Invalid file attachment"),
    internalServerError: t.Literal("Internal Server Error"),
  },
  EditSuccess: t.Object({
    message: t.Literal("Message edited"),
    data: MessageEditedSchema,
  }),
  EditError: {
    messageEmpty: t.Literal("Message is empty"),
    messageTooLong: messageTooLongSchema,
    notFound: t.Literal("Message not found"),
    notSender: t.Literal("You are not sender of this message"),
    alreadySame: t.Literal("Message is already same"),
  },
};
