import { t } from "elysia";

const ChannelSchema = t.Object({
  id: t.String(),
  ChannelViewableRole: t.Array(
    t.Object({
      roleId: t.String(),
    }),
  ),
  name: t.String(),
  description: t.String(),
  isArchived: t.Boolean(),
  createdUserId: t.String(),
});

const ChannelWithViewableRoleSchema = t.Object({
  id: t.String(),
  name: t.String(),
  description: t.String(),
  isArchived: t.Boolean(),
  createdUserId: t.String(),
  ChannelViewableRole: t.Array(
    t.Object({
      roleId: t.String(),
    }),
  ),
});

const MessageUrlPreviewSchema = t.Object({
  id: t.Number(),
  url: t.String(),
  type: t.String(),
  messageId: t.String(),
  title: t.String(),
  description: t.Nullable(t.String()),
  faviconLink: t.Nullable(t.String()),
  imageLink: t.Nullable(t.String()),
  videoLink: t.Nullable(t.String()),
});

const MessageFileAttachedSchema = t.Object({
  id: t.String(),
  channelId: t.String(),
  userId: t.String(),
  actualFileName: t.String(),
  savedFileName: t.String(),
  size: t.Number(),
  type: t.String(),
  messageId: t.Nullable(t.String()),
  createdAt: t.Date(),
});

const ReactionSummarySchema = t.Object({
  emojiCode: t.String(),
  count: t.Number(),
  includingYou: t.Boolean(),
});

const HistoryMessageSchema = t.Object({
  id: t.String(),
  content: t.String(),
  isSystemMessage: t.Boolean(),
  isEdited: t.Boolean(),
  replyingMessageId: t.Nullable(t.String()),
  userId: t.String(),
  channelId: t.String(),
  createdAt: t.Date(),
  isPinned: t.Boolean(),
  MessageUrlPreview: t.Array(MessageUrlPreviewSchema),
  MessageFileAttached: t.Array(MessageFileAttachedSchema),
  reactionSummary: t.Array(ReactionSummarySchema),
});

export const ModelChannel = {
  JoinSuccess: t.Object({
    message: t.Literal("Channel joined"),
    data: t.Object({
      channelId: t.String(),
    }),
  }),
  JoinError: {
    alreadyJoined: t.Literal("Already joined"),
    channelNotFound: t.Literal("Channel not found"),
    channelLimitExceeded: t.Literal("You cannot join more than 1000 channels."),
  },
  LeaveSuccess: t.Object({
    message: t.Literal("Channel left"),
  }),
  LeaveError: {
    notJoined: t.Literal("You are not joined this channel"),
  },
  GetInfoSuccess: t.Object({
    message: t.Literal("Channel info ready"),
    data: ChannelWithViewableRoleSchema,
  }),
  GetInfoError: {
    channelNotFound: t.Literal("Channel not found"),
  },
  ListSuccess: t.Object({
    message: t.Literal("Channel list ready"),
    data: t.Array(ChannelSchema),
  }),
  GetHistorySuccess: t.Object({
    message: t.Literal("History fetched"),
    data: t.Object({
      history: t.Array(HistoryMessageSchema),
      ImageDimensions: t.Record(
        t.String(),
        t.Object({
          height: t.Number(),
          width: t.Number(),
        }),
      ),
      atTop: t.Boolean(),
      atEnd: t.Boolean(),
    }),
  }),
  GetHistoryError: {
    invalidTimeFormat: t.Literal("Invalid time format"),
    channelNotFound: t.Literal("Channel not found"),
    messageCursorNotFound: t.Literal("Message cursor position not found"),
  },
  SearchSuccess: t.Object({
    message: t.Literal("Searched channels"),
    data: t.Array(ChannelSchema),
  }),
  SearchError: {
    cursorChannelNotFound: t.Literal("Cursor channel does not exist"),
  },
  InviteSuccess: t.Object({
    message: t.Literal("User invited"),
  }),
  InviteError: {
    notJoinedOrChannelNotFound: t.Literal(
      "You are not joined this channel or channel not found",
    ),
    userNotFound: t.Literal("User not found"),
    alreadyJoined: t.Literal("Already joined"),
  },
  KickSuccess: t.Object({
    message: t.Literal("User kicked"),
  }),
  KickError: {
    cannotKickSelf: t.Literal("You cannot kick yourself"),
    notJoined: t.Literal("You are not joined this channel"),
  },
  UpdateSuccess: t.Object({
    message: t.Literal("Channel updated"),
    data: ChannelWithViewableRoleSchema,
  }),
  UpdateError: {
    channelNotFound: t.Literal("Channel not found"),
    noDataToUpdate: t.Literal("There is no data to update"),
  },
  CreateSuccess: t.Object({
    message: t.Literal("Channel created"),
    data: t.Object({
      channelId: t.String(),
    }),
  }),
  DeleteSuccess: t.Object({
    message: t.Literal("Channel deleted"),
  }),
  DeleteError: {
    channelNotFound: t.Literal("Channel not found"),
  },
};
