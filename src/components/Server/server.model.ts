import { t } from "elysia";

const ServerConfigPublicSchema = t.Object({
  name: t.String(),
  introduction: t.String(),
  RegisterAvailable: t.Boolean(),
  RegisterInviteOnly: t.Boolean(),
  RegisterAnnounceChannelId: t.String(),
  MessageMaxLength: t.Integer(),
  MessageMaxFileSize: t.Integer(),
  BotEnabled: t.Boolean(),
});

const ServerConfigWithFirstUserSchema = t.Object({
  name: t.String(),
  introduction: t.String(),
  RegisterAvailable: t.Boolean(),
  RegisterInviteOnly: t.Boolean(),
  RegisterAnnounceChannelId: t.String(),
  MessageMaxLength: t.Integer(),
  MessageMaxFileSize: t.Integer(),
  BotEnabled: t.Boolean(),
  isFirstUser: t.Boolean(),
});

const InvitationSchema = t.Object({
  id: t.Integer(),
  inviteCode: t.String(),
  createdUserId: t.String(),
  usedCount: t.Integer(),
  maxUsage: t.Integer(),
});

const CustomEmojiSchema = t.Object({
  id: t.String(),
  code: t.String(),
  uploadedUserId: t.String(),
});

const RequestLogSchema = t.Object({
  id: t.String(),
  method: t.String(),
  path: t.String(),
  status: t.Number(),
  userId: t.Nullable(t.String()),
  createdAt: t.Date(),
});

const LogGroupItemSchema = t.Object({
  date: t.String({ format: "date" }),
  successCount: t.Number(),
  errorCount: t.Number(),
  otherCount: t.Number(),
});

const BotManageSchema = t.Object({
  id: t.String(),
  remoteUserId: t.String(),
  createdAt: t.Date(),
  createdBy: t.String(),
  isApproved: t.Boolean(),
  tokenCode: t.String(),
});

const serverConfigNotFoundSchema = t.Literal("Server config not found");
const fileTypeInvalidSchema = t.Literal("File type is invalid");

export const ModelServer = {
  ConfigSuccess: t.Object({
    message: t.Literal("Server config fetched"),
    data: ServerConfigWithFirstUserSchema,
  }),
  ConfigError: {
    serverConfigNotFound: serverConfigNotFoundSchema,
  },
  BannerError: {
    bannerNotFound: t.Literal("Banner not found"),
    somethingWentWrong: t.Literal("Something went wrong"),
  },
  GetInviteSuccess: t.Object({
    message: t.Literal("Server invites fetched"),
    data: t.Array(InvitationSchema),
  }),
  CreateInviteSuccess: t.Object({
    message: t.Literal("Server invite created"),
    data: InvitationSchema,
  }),
  DeleteInviteSuccess: t.Object({
    message: t.Literal("Server invite deleted"),
    data: t.Object({
      id: t.Integer(),
    }),
  }),
  ChangeInfoSuccess: t.Object({
    message: t.Literal("Server info updated"),
    data: ServerConfigPublicSchema,
  }),
  ChangeInfoError: {
    serverConfigNotFound: serverConfigNotFoundSchema,
  },
  ChangeConfigSuccess: t.Object({
    message: t.Literal("Server config updated"),
    data: ServerConfigPublicSchema,
  }),
  ChangeConfigError: {
    serverConfigNotFound: serverConfigNotFoundSchema,
  },
  ChangeBannerSuccess: t.Object({
    message: t.Literal("Server banner changed"),
  }),
  ChangeBannerError: {
    fileTooLarge: t.Literal("File size is too large"),
    invalidFileType: fileTypeInvalidSchema,
  },
  GetCustomEmojiError: {
    customEmojiNotFound: t.Literal("Custom emoji not found"),
  },
  GetCustomEmojisSuccess: t.Object({
    message: t.Literal("Custom emojis fetched"),
    data: t.Array(CustomEmojiSchema),
  }),
  UploadCustomEmojiSuccess: t.Object({
    message: t.Literal("Emoji uploaded"),
    data: CustomEmojiSchema,
  }),
  UploadCustomEmojiError: {
    fileTooLarge: t.Literal("Emoji's file size is too large"),
    invalidFileType: fileTypeInvalidSchema,
    codeContainsSpaces: t.Literal("Emoji code cannot contain spaces"),
    codeContainsFullWidth: t.Literal(
      "Emoji code cannot contain full-width characters",
    ),
    codeAlreadyExists: t.Literal("Emoji code already exists"),
  },
  DeleteCustomEmojiSuccess: t.Object({
    message: t.Literal("Emoji deleted"),
    data: CustomEmojiSchema,
  }),
  StorageUsageSuccess: t.Object({
    message: t.Literal("Server storage usage fetched"),
    data: t.Number(),
  }),
  DeleteOldFilesSuccess: t.Object({
    message: t.Literal("Files deleted"),
    data: t.Object({
      hasMoreFiles: t.Boolean(),
    }),
  }),
  GetLogsSuccess: t.Object({
    message: t.Literal("Fetched request logs"),
    data: t.Array(RequestLogSchema),
  }),
  GetLogsError: {
    invalidDate: t.Literal("Invalid date"),
    invalidCursorLogId: t.Literal("Invalid cursorLogId"),
    cursorLogIdOutOfRange: t.Literal(
      "cursorLogId is out of the target date range",
    ),
  },
  GetLogGroupSuccess: t.Object({
    message: t.Literal("Fetched request log counts by day"),
    data: t.Object({
      group: t.Array(LogGroupItemSchema),
      firstDayLog: t.Optional(t.Array(RequestLogSchema)),
    }),
  }),
  SetBotApproveSuccess: t.Object({
    message: t.Literal("Bot updated"),
    data: BotManageSchema,
  }),
  SetBotApproveError: {
    botNotFound: t.Literal("Bot not found"),
  },
};
