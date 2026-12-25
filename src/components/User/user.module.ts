import Elysia, { file, status, t } from "elysia";
import { NAME_MAX_LENGTH } from "../../Consts";
import { Middleware } from "../../Middlewares";
import { QueryChannel } from "../../queries/channel.query";
import { QueryServerConfig } from "../../queries/serverConfig.query";
import { Util } from "../../Util";
import { ModelUser } from "./user.model";
import { ServiceUser } from "./user.service";

export const user = new Elysia({ prefix: "/user" })
  .put(
    "/sign-up",
    async ({ body: { username, password, inviteCode }, server }) => {
      const { createdUser } = await ServiceUser.SignUp(
        username,
        password,
        inviteCode,
      );

      //新規登録を通知するチャンネルId
      const serverConfigAnnounceChannelId = await QueryServerConfig.getSingle();
      //登録通知用チャンネルIdが登録されているならそこへ通知、ないなら他を探して通知
      if (
        serverConfigAnnounceChannelId !== undefined &&
        serverConfigAnnounceChannelId?.RegisterAnnounceChannelId !== ""
      ) {
        Util.sendSystemMessage(
          serverConfigAnnounceChannelId.RegisterAnnounceChannelId,
          createdUser.id,
          "WELCOME",
          server,
        );
      } else {
        //通知チャンネルが無いなら...
        //最初のチャンネルを探して通知
        const firstChannel = await QueryChannel.getFirstChannel();
        if (firstChannel) {
          Util.sendSystemMessage(
            firstChannel.id,
            createdUser.id,
            "WELCOME",
            server,
          );
        }
        //それでも無いなら通知しない
      }

      return {
        message: "User created",
      };
    },
    {
      body: t.Object({
        username: t.String({ minLength: 1, maxLength: NAME_MAX_LENGTH }),
        password: t.String({ minLength: 4 }),
        inviteCode: t.Optional(t.String({ minLength: 1 })),
      }),
      detail: {
        description: "ユーザーの新規登録",
        tags: ["User"],
      },
      response: {
        200: ModelUser.SignUpSuccess,
        400: t.Union([
          ModelUser.SignUpError.registrationDisabled,
          ModelUser.SignUpError.invalidInviteCode,
          ModelUser.SignUpError.userAlreadyExists,
          ModelUser.SignUpError.inviteCodeLimitReached,
        ]),
      },
    },
  )
  .post(
    "/sign-in",
    async ({ body: { username, password }, cookie: { token } }) => {
      const tokenGenerated = await ServiceUser.SignIn(username, password);
      //console.log("user.module :: /sign-in :: tokenGenerated", tokenGenerated);
      //クッキーに格納
      token.value = tokenGenerated.token;
      token.sameSite = "lax";
      token.httpOnly = true;
      token.expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 15); //15日間有効

      return {
        message: `Signed in as ${username}`,
        data: {
          userId: tokenGenerated.userId,
        },
      };
    },
    {
      body: t.Object({
        username: t.String({ minLength: 1 }),
        password: t.String({ minLength: 4 }),
      }),
      cookie: t.Cookie({ token: t.Optional(t.String()) }),
      detail: {
        description: "ユーザーのサインイン",
        tags: ["User"],
      },
      response: {
        200: ModelUser.SignInSuccess,
        400: ModelUser.SignInError.authInfoIncorrect,
        401: t.Union([
          ModelUser.SignInError.userDeleted,
          ModelUser.SignInError.userBanned,
          ModelUser.SignInError.botLoginForbidden,
        ]),
        500: ModelUser.SignInError.internalError,
      },
    },
  )

  .use(Middleware.CheckToken)

  .get(
    "/get-online",
    async () => {
      const uniqueOnlineUserIds = await ServiceUser.GetOnline();

      return {
        message: "Fetched online user list" as const,
        data: uniqueOnlineUserIds,
      };
    },
    {
      detail: {
        description: "オンラインユーザーを取得します",
        tags: ["User"],
      },
      response: {
        200: ModelUser.GetOnlineSuccess,
      },
    },
  )
  .get(
    "/list",
    async ({
      query: { length, cursorUserId, username, joinedChannel },
      CheckToken: { _userId },
    }) => {
      const users = await ServiceUser.GetUserList(
        _userId,
        length,
        cursorUserId,
        username,
        joinedChannel,
      );

      return {
        message: "User list",
        data: users,
      };
    },
    {
      query: t.Object({
        length: t.Number({ default: 30, maximum: 50, minimum: 1 }),
        cursorUserId: t.Optional(t.String({ minLength: 1 })),
        username: t.Optional(t.String({ minLength: 0 })),
        joinedChannel: t.Optional(t.String()),
      }),
      detail: {
        description:
          "ユーザーの情報を一覧で取得します。username(前方一致)・joinedChannel(参加チャンネル)で絞り込みできます",
        tags: ["User"],
      },
      response: {
        200: ModelUser.ListSuccess,
        403: ModelUser.ListError.channelVisibilityRestricted,
        404: ModelUser.ListError.cursorUserNotFound,
      },
    },
  )
  .get(
    "/icon/:userId",
    async ({ params: { userId }, set }) => {
      const userIcon = await ServiceUser.GetUserIcon(userId);
      if (userIcon) {
        set.headers["cache-control"] = "public, max-age=86400, immutable"; //キャッシュを１日有効にする
        return userIcon;
      }

      //存在しない場合はデフォルトアイコンを返す
      return file("./STORAGE/icon/default.png");
    },
    {
      params: t.Object({
        userId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "ユーザーのアイコン画像を取得します",
        tags: ["User"],
      },
    },
  )
  .get(
    "/banner/:userId",
    async ({ params: { userId }, set }) => {
      const userBanner = await ServiceUser.GetUserBanner(userId);
      if (userBanner) {
        set.headers["cache-control"] = "public, max-age=86400, immutable"; //キャッシュを１日有効にする
        return userBanner;
      }

      //存在しない場合はデフォルトアイコンを返す
      return status(404, "User banner not found");
    },
    {
      params: t.Object({
        userId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "ユーザーのバナー画像を取得します",
        tags: ["User"],
      },
      response: {
        404: ModelUser.GetBannerError.bannerNotFound,
      },
    },
  )
  .post(
    "/change-icon",
    async ({ body: { icon }, CheckToken: { _userId } }) => {
      await ServiceUser.ChangeIcon(icon, _userId);

      return {
        message: "Icon changed",
      };
    },
    {
      body: t.Object({
        icon: t.File(),
      }),
      detail: {
        description: "ユーザーのアイコン画像を変更します",
        tags: ["User"],
      },
      response: {
        200: ModelUser.ChangeIconSuccess,
        400: t.Union([
          ModelUser.ChangeIconError.fileTooLarge,
          ModelUser.ChangeIconError.invalidFileType,
        ]),
      },
    },
  )
  .post(
    "/change-banner",
    async ({ CheckToken: { _userId }, body: { banner } }) => {
      await ServiceUser.ChangeBanner(banner, _userId);

      return {
        message: "Banner changed",
      };
    },
    {
      body: t.Object({
        banner: t.File(),
      }),
      detail: {
        description: "ユーザーのバナー画像を変更します",
        tags: ["User"],
      },
      response: {
        200: ModelUser.ChangeBannerSuccess,
        400: t.Union([
          ModelUser.ChangeBannerError.fileTooLarge,
          ModelUser.ChangeBannerError.invalidFileType,
        ]),
      },
    },
  )
  .post(
    "/change-password",
    async ({
      body: { currentPassword, newPassword },
      CheckToken: { _userId },
      cookie: { token },
    }) => {
      await ServiceUser.ChangePassword(
        currentPassword,
        newPassword,
        _userId,
        token.value,
      );

      return {
        message: "Password changed",
      };
    },
    {
      body: t.Object({
        currentPassword: t.String({ minLength: 4 }),
        newPassword: t.String({ minLength: 4 }),
      }),
      cookie: t.Cookie({ token: t.String() }),
      detail: {
        description: "パスワードの変更",
        tags: ["User"],
      },
      response: {
        200: ModelUser.ChangePasswordSuccess,
        401: ModelUser.ChangePasswordError.currentPasswordIncorrect,
        500: ModelUser.ChangePasswordError.internalServerError,
      },
    },
  )
  .post(
    "/profile-update",
    async ({
      body: { name, selfIntroduction },
      CheckToken: { _userId },
      server,
    }) => {
      const userUpdated = await ServiceUser.UpdateProfile(
        _userId,
        name,
        selfIntroduction,
      );

      //WSで全体へ通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "user::ProfileUpdate",
          data: userUpdated,
        }),
      );

      return {
        message: "Profile updated",
        data: userUpdated,
      };
    },
    {
      body: t.Object({
        name: t.Optional(
          t.String({ minLength: 1, maxLength: NAME_MAX_LENGTH }),
        ),
        selfIntroduction: t.Optional(t.String({ maxLength: 128 })),
      }),
      detail: {
        description: "プロフィールの更新",
        tags: ["User"],
      },
      response: {
        200: ModelUser.UpdateProfileSuccess,
        400: ModelUser.UpdateProfileError.userAlreadyExists,
        404: ModelUser.UpdateProfileError.userNotFound,
      },
    },
  )
  .get(
    "/session",
    async ({
      CheckToken: { _userId },
      query: { cursor },
      cookie: { token },
    }) => {
      const sessions = await ServiceUser.GetSessions(
        _userId,
        token.value,
        cursor,
      );

      return {
        message: "Fetched your sessions",
        data: sessions,
      };
    },
    {
      query: t.Object({
        cursor: t.Optional(t.Number({ default: 1, minimum: 1 })),
      }),
      cookie: t.Cookie({
        token: t.String(),
      }),
      response: {
        200: ModelUser.GetSessionsSuccess,
      },
    },
  )
  .post(
    "/change-session-name",
    async ({ CheckToken: { _userId }, body: { sessionId, name } }) => {
      const updatedSession = await ServiceUser.ChangeSessionName(
        _userId,
        sessionId,
        name,
      );

      return {
        message: "Session name updated",
        data: updatedSession,
      };
    },
    {
      body: t.Object({
        sessionId: t.Number(),
        name: t.String({ minLength: 1, maxLength: NAME_MAX_LENGTH }),
      }),
      response: {
        200: ModelUser.ChangeSessionNameSuccess,
        404: ModelUser.ChangeSessionNameError.sessionNotFound,
        500: ModelUser.ChangeSessionNameError.somethingWentWrong,
      },
    },
  )
  .delete(
    "/session",
    async ({
      body: { sessionId },
      cookie: { token },
      CheckToken: { _userId },
    }) => {
      await ServiceUser.RemoveSession(_userId, sessionId, token.value);

      return {
        message: "Session removed",
        data: {
          sessionId,
        },
      };
    },
    {
      body: t.Object({
        sessionId: t.Number({ minLength: 1 }),
      }),
      cookie: t.Cookie({
        token: t.String(),
      }),
      response: {
        200: ModelUser.RemoveSessionSuccess,
        400: ModelUser.RemoveSessionError.cannotDeleteActiveSession,
        404: ModelUser.RemoveSessionError.sessionNotFound,
        500: ModelUser.RemoveSessionError.somethingWentWrong,
      },
    },
  )
  .post(
    "/sign-out",
    async ({ cookie: { token } }) => {
      //トークン確認
      const tokenValue = token.value;
      if (!tokenValue) {
        throw status(400, "No token provided");
      }

      //サインアウト処理
      await ServiceUser.SignOut(tokenValue);

      //クッキー削除
      token.remove();

      return {
        message: "Signed out",
      };
    },
    {
      cookie: t.Cookie({ token: t.String() }),
      detail: {
        description: "ユーザーのサインアウト",
        tags: ["User"],
      },
      response: {
        200: ModelUser.SignOutSuccess,
        400: ModelUser.SignOutError.noTokenProvided,
      },
    },
  )
  .get(
    "/verify-token",
    ({ CheckToken: { _userId } }) => {
      //CheckTokenが有効なuserIdを保証するため、ここでの再検証は不要
      return {
        message: "Token is valid",
        data: {
          userId: _userId,
        },
      };
    },
    {
      detail: {
        description: "トークンの検証",
        tags: ["User"],
      },
      response: {
        200: ModelUser.VerifyTokenSuccess,
      },
    },
  )
  .get(
    "/info/:id",
    async ({ params: { id }, CheckToken: { _userId } }) => {
      const user = await ServiceUser.GetUserInfo(_userId, id);

      return {
        message: "User info",
        data: user,
      };
    },
    {
      params: t.Object({
        id: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "ユーザー情報を取得します",
        tags: ["User"],
      },
      response: {
        200: ModelUser.GetInfoSuccess,
        404: ModelUser.GetInfoError.userNotFound,
      },
    },
  )
  .use(Middleware.CheckRoleTerm)
  .post(
    "/ban",
    async ({ body: { userId }, server, CheckToken: { _userId } }) => {
      const userBanned = await ServiceUser.Ban(userId, _userId);

      //WSで全体へ通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "user::ProfileUpdate",
          data: userBanned,
        }),
      );

      return {
        message: "User banned",
        data: userId,
      };
    },
    {
      body: t.Object({
        userId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "ユーザーをBANします",
        tags: ["User"],
      },
      response: {
        200: ModelUser.BanSuccess,
        400: t.Union([
          ModelUser.BanError.cannotBanHost,
          ModelUser.BanError.cannotBanSelf,
          ModelUser.BanError.cannotBanHigherRole,
        ]),
      },
      checkRoleTerm: "manageUser",
    },
  )
  .post(
    "/unban",
    async ({ body: { userId }, server, CheckToken: { _userId } }) => {
      const userUnbanned = await ServiceUser.Unban(userId, _userId);

      //WSで全体へ通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "user::ProfileUpdate",
          data: userUnbanned,
        }),
      );

      return {
        message: "User unbanned",
        data: userId,
      };
    },
    {
      body: t.Object({
        userId: t.String({ minLength: 1 }),
      }),
      detail: {
        description: "ユーザーのBANを解除します",
        tags: ["User"],
      },
      response: {
        200: ModelUser.UnbanSuccess,
        400: t.Union([
          ModelUser.UnbanError.cannotUnbanSelf,
          ModelUser.UnbanError.cannotUnbanHigherRole,
        ]),
      },
      checkRoleTerm: "manageUser",
    },
  )
  .post(
    "/reset-password",
    async ({ body: { targetUserId }, CheckToken: { _userId } }) => {
      const newPassword = await ServiceUser.ResetPassword(
        targetUserId,
        _userId,
      );

      return {
        message: "Password resetted",
        data: {
          newPassword,
        },
      };
    },
    {
      body: t.Object({
        targetUserId: t.String(),
      }),
      detail: {
        description: "ユーザーのパスワードリセット",
      },
      response: {
        200: ModelUser.ResetPasswordSuccess,
        400: t.Union([
          ModelUser.ResetPasswordError.cannotResetHostPassword,
          ModelUser.ResetPasswordError.cannotResetHigherRole,
        ]),
        404: ModelUser.ResetPasswordError.userNotFound,
      },
      checkRoleTerm: "manageServer",
    },
  )
  .delete(
    "/",
    async ({ body: { userId }, server, CheckToken: { _userId } }) => {
      await ServiceUser.Delete(userId, _userId);

      //WSで全体へ通知
      server?.publish(
        "GLOBAL",
        JSON.stringify({
          signal: "user::Deleted",
          data: { userId },
        }),
      );

      return {
        message: "User deleted",
        data: userId,
      };
    },
    {
      body: t.Object({
        userId: t.String({ minLength: 1 }),
      }),
      detail: {
        description:
          "ユーザーを削除します（論理削除。メッセージ等のデータは残ります）",
        tags: ["User"],
      },
      response: {
        200: ModelUser.DeleteSuccess,
        400: t.Union([
          ModelUser.DeleteError.cannotDeleteSystemOrHost,
          ModelUser.DeleteError.cannotDeleteSelf,
          ModelUser.DeleteError.alreadyDeleted,
          ModelUser.DeleteError.cannotDeleteHigherRole,
        ]),
        404: ModelUser.DeleteError.userNotFound,
      },
      checkRoleTerm: "manageUser",
    },
  );
