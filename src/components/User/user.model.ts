import { t } from "elysia";

const UserBaseSchema = t.Object({
  id: t.String(),
  name: t.Nullable(t.String()),
  selfIntroduction: t.String(),
  isBanned: t.Boolean(),
  isBot: t.Boolean(),
  isDeleted: t.Boolean(),
  createdAt: t.Date(),
});

const UserWithChannelsAndRolesSchema = t.Object({
  id: t.String(),
  name: t.Nullable(t.String()),
  selfIntroduction: t.String(),
  isBanned: t.Boolean(),
  isBot: t.Boolean(),
  isDeleted: t.Boolean(),
  createdAt: t.Date(),
  ChannelJoin: t.Array(
    t.Object({
      channelId: t.String(),
    }),
  ),
  RoleLink: t.Array(
    t.Object({
      roleId: t.String(),
    }),
  ),
});

const SessionSchema = t.Object({
  id: t.Integer(),
  name: t.String(),
  userId: t.String(),
  createdAt: t.Date(),
  expiresAt: t.Date(),
});

const SessionItemSchema = t.Object({
  id: t.Integer(),
  name: t.String(),
  userId: t.String(),
  createdAt: t.Date(),
  expiresAt: t.Date(),
  thisIsYou: t.Boolean(),
});

const fileSizeTooLargeSchema = t.Literal("File size is too large");
const fileTypeInvalidSchema = t.Literal("File type is invalid");
const userNotFoundSchema = t.Literal("User not found");
const sessionNotFoundSchema = t.Literal("Session not found");
const somethingWentWrongSchema = t.Literal("Something went wrong");

const signedInMessageSchema = t.TemplateLiteral(
  // biome-ignore lint/suspicious/noTemplateCurlyInString: TypeBox TemplateLiteralのプレースホルダ構文
  "Signed in as ${string}",
);

export const ModelUser = {
  SignUpSuccess: t.Object({
    message: t.Literal("User created"),
  }),
  SignUpError: {
    registrationDisabled: t.Object({
      message: t.Literal("User registration is disabled"),
    }),
    invalidInviteCode: t.Object({
      message: t.Literal("Invite code is invalid"),
    }),
    userAlreadyExists: t.Object({
      message: t.Literal("User already exists"),
    }),
    inviteCodeLimitReached: t.Object({
      message: t.Literal("Invite code reached maximum limit"),
    }),
  },
  SignInSuccess: t.Object({
    message: signedInMessageSchema,
    data: t.Object({
      userId: t.String(),
    }),
  }),
  SignInError: {
    authInfoIncorrect: t.Object({
      message: t.Literal("Auth info is incorrect"),
    }),
    userDeleted: t.Object({
      message: t.Literal("User is deleted"),
    }),
    userBanned: t.Object({
      message: t.Literal("User is banned"),
    }),
    botLoginForbidden: t.Object({
      message: t.Literal("You cannot login as bot user"),
    }),
    internalError: t.Object({
      message: t.Literal("Internal error"),
    }),
  },
  GetOnlineSuccess: t.Object({
    message: t.Literal("Fetched online user list"),
    data: t.Array(t.String()),
  }),
  ListSuccess: t.Object({
    message: t.Literal("User list"),
    data: t.Array(UserWithChannelsAndRolesSchema),
  }),
  ListError: {
    channelVisibilityRestricted: t.Literal(
      "You can't search this channel due to visibility restrictions",
    ),
    cursorUserNotFound: t.Literal("Cursor user not found"),
  },
  GetBannerError: {
    bannerNotFound: t.Literal("User banner not found"),
  },
  ChangeIconSuccess: t.Object({
    message: t.Literal("Icon changed"),
  }),
  ChangeIconError: {
    fileTooLarge: fileSizeTooLargeSchema,
    invalidFileType: fileTypeInvalidSchema,
  },
  ChangeBannerSuccess: t.Object({
    message: t.Literal("Banner changed"),
  }),
  ChangeBannerError: {
    fileTooLarge: fileSizeTooLargeSchema,
    invalidFileType: fileTypeInvalidSchema,
  },
  ChangePasswordSuccess: t.Object({
    message: t.Literal("Password changed"),
  }),
  ChangePasswordError: {
    currentPasswordIncorrect: t.Object({
      message: t.Literal("Current password is incorrect"),
    }),
    internalServerError: t.Literal("Internal Server Error"),
  },
  UpdateProfileSuccess: t.Object({
    message: t.Literal("Profile updated"),
    data: UserBaseSchema,
  }),
  UpdateProfileError: {
    userAlreadyExists: t.Literal("User already exists"),
    userNotFound: userNotFoundSchema,
  },
  GetSessionsSuccess: t.Object({
    message: t.Literal("Fetched your sessions"),
    data: t.Array(SessionItemSchema),
  }),
  ChangeSessionNameSuccess: t.Object({
    message: t.Literal("Session name updated"),
    data: SessionSchema,
  }),
  ChangeSessionNameError: {
    sessionNotFound: sessionNotFoundSchema,
    somethingWentWrong: somethingWentWrongSchema,
  },
  RemoveSessionSuccess: t.Object({
    message: t.Literal("Session removed"),
    data: t.Object({
      sessionId: t.Integer(),
    }),
  }),
  RemoveSessionError: {
    cannotDeleteActiveSession: t.Literal(
      "You cannot delete your active session",
    ),
    sessionNotFound: sessionNotFoundSchema,
    somethingWentWrong: somethingWentWrongSchema,
  },
  SignOutSuccess: t.Object({
    message: t.Literal("Signed out"),
  }),
  SignOutError: {
    noTokenProvided: t.Literal("No token provided"),
  },
  VerifyTokenSuccess: t.Object({
    message: t.Literal("Token is valid"),
    data: t.Object({
      userId: t.String(),
    }),
  }),
  GetInfoSuccess: t.Object({
    message: t.Literal("User info"),
    data: UserWithChannelsAndRolesSchema,
  }),
  GetInfoError: {
    userNotFound: userNotFoundSchema,
  },
  BanSuccess: t.Object({
    message: t.Literal("User banned"),
    data: t.String(),
  }),
  BanError: {
    cannotBanHost: t.Literal("You can't ban HOST"),
    cannotBanSelf: t.Literal("You can't ban yourself"),
    cannotBanHigherRole: t.Literal("You can't ban higher role level user"),
  },
  UnbanSuccess: t.Object({
    message: t.Literal("User unbanned"),
    data: t.String(),
  }),
  UnbanError: {
    cannotUnbanSelf: t.Literal("You can't unban yourself"),
    cannotUnbanHigherRole: t.Literal("You can't unban higher role level user"),
  },
  ResetPasswordSuccess: t.Object({
    message: t.Literal("Password resetted"),
    data: t.Object({
      newPassword: t.String(),
    }),
  }),
  ResetPasswordError: {
    cannotResetHostPassword: t.Literal("You can't reset HOST password"),
    cannotResetHigherRole: t.Literal("You can't reset higher role level user"),
    userNotFound: userNotFoundSchema,
  },
  DeleteSuccess: t.Object({
    message: t.Literal("User deleted"),
    data: t.String(),
  }),
  DeleteError: {
    cannotDeleteSystemOrHost: t.Literal("You can't delete SYSTEM or HOST"),
    cannotDeleteSelf: t.Literal("You can't delete yourself"),
    alreadyDeleted: t.Literal("User already deleted"),
    cannotDeleteHigherRole: t.Literal(
      "You can't delete higher role level user",
    ),
    userNotFound: userNotFoundSchema,
  },
};
