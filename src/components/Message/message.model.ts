import { t } from "elysia";

const MessageSchema = t.Object({
  isPinned: t.Boolean(),
  MessageFileAttached: t.Array(
    t.Object({
      actualFileName: t.String(),
      channelId: t.String(),
      createdAt: t.Date(),
      id: t.String(),
      messageId: t.Nullable(t.String()),
      savedFileName: t.String(),
      size: t.Integer(),
      type: t.String(),
      userId: t.String(),
    }),
  ),
  MessageUrlPreview: t.Array(
    t.Object({
      description: t.Nullable(t.String()),
      faviconLink: t.Nullable(t.String()),
      id: t.Integer(),
      imageLink: t.Nullable(t.String()),
      messageId: t.String(),
      title: t.String(),
      type: t.String(),
      url: t.String(),
      videoLink: t.Nullable(t.String()),
    }),
  ),
  channelId: t.String(),
  content: t.String(),
  createdAt: t.Date(),
  id: t.String(),
  isEdited: t.Boolean(),
  isSystemMessage: t.Boolean(),
  replyingMessageId: t.Nullable(t.String()),
  userId: t.String(),
});

export const ModelChannel = {
  getSuccess: t.Object({
    message: t.Literal("Fetched message"),
    data: MessageSchema,
  }),
};
