//リバースプロキシ背後でのクライアントIP取得。TRUST_PROXY=true のときのみヘッダを信頼する
import { isIP } from "node:net";

export default function getClientIPAddress(
  request: Request,
): string | undefined {
  //リクエスト時に読む(テストで環境変数を切り替えられるようにするため)
  if (process.env.TRUST_PROXY !== "true") return undefined;

  //nginx が proxy_set_header X-Real-IP $remote_addr で必ず上書きする単一値。
  //X-Forwarded-For と違いクライアントの値が残らないため、nginx 経由なら偽装できない。
  //ただし backend に直接到達できる構成では自由に付けられるので、公開範囲は nginx に限定すること
  const realIp = request.headers.get("x-real-ip");

  if (realIp !== null && isIP(realIp) !== 0) return realIp;

  return undefined;
}
