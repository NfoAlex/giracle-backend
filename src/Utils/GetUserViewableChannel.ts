import { QueryChannel } from "../queries/channel.query";

/**
 * 指定のユーザーが閲覧できるチャンネルId一覧を取得する
 * @param _userId - ユーザーId
 * @returns
 */
export default async function GetUserViewableChannel(_userId: string) {
  return await QueryChannel.getAllViewableButOnlyIds({
    userId: _userId,
  });
}
