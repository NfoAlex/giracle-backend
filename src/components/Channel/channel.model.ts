import { t } from "elysia";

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
  },
};
