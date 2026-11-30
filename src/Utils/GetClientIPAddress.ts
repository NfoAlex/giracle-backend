//リバースプロキシ背後でのクライアントIP取得。TRUST_PROXY=true のときのみヘッダを信頼する
import { isIP } from "node:net";

export default function getClientIPAddress(
  request: Request,
): string | undefined {
  //リクエスト時に読む(テストで環境変数を切り替えられるようにするため)
  if (process.env.TRUST_PROXY !== "true") return undefined;

  //X-Forwarded-For は "client, proxy1, ..." 形式。右端だけが直前プロキシ(nginx)が付与した
  //実接続元で、それより左はクライアントが偽装可能なため右端の1件だけを採用する
  //nginxの $proxy_add_x_forwarded_for は必ず自分の観測IPを追記するので空にはならない
  const forwarded = request.headers.get("x-forwarded-for");
  const last = forwarded?.split(",").pop()?.trim();

  if (last !== undefined && isIP(last) !== 0) return last;

  return undefined;
}
