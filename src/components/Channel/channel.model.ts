import { t } from "elysia";

export const ModelChannel = {
  ChannelJoinSuccess: t.Object({
    message: t.Literal("Channel joined"),
    data: t.Object({
      channelId: t.String(),
    }),
  }),
  ChannelJoinError: {
    alreadyJoined: t.Literal("Already joined"),
    channelNotFound: t.Literal("Channel not found"),
  },
};
