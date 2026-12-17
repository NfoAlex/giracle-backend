const encoder = new TextEncoder();

// バイト列中のマーカー開始位置（見つからなければ -1）
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * レスポンスボディを最大バイト数まで読み込む
 * 上限を超えた場合は打ち切らずに破棄し、読み込みに失敗した場合とあわせてnullを返す
 * @param response
 * @param maxBytes 読み込みを許可する最大バイト数
 * @param stopAt 見つかった時点で読み込みを打ち切るASCII文字列(終端を含む)。未指定なら打ち切らない
 *   マーカーがmaxBytesをまたぐチャンク内にあっても、その終端までを返す
 */
export default async function ReadResponseBodyWithByteLimit(
  response: Response,
  maxBytes: number,
  stopAt?: string,
): Promise<Uint8Array | null> {
  if (!response.body) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const marker = stopAt ? encoder.encode(stopAt) : undefined;
  //チャンク境界をまたぐマーカー検出用に前チャンク末尾を保持
  const keep = marker ? marker.byteLength - 1 : 0;
  let tail = new Uint8Array(0);

  //先頭limitバイトだけを結合して返す
  const joinUntil = (limit: number) => {
    const bytes = new Uint8Array(limit);
    let offset = 0;
    for (const chunk of chunks) {
      if (offset >= limit) break;
      const part = chunk.subarray(
        0,
        Math.min(chunk.byteLength, limit - offset),
      );
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return bytes;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      chunks.push(value);
      total += value.byteLength;

      if (marker && marker.byteLength > 0) {
        const chunkStart = total - value.byteLength;
        let cut = -1;

        //前チャンク末尾との境界をまたぐ一致
        if (tail.byteLength > 0) {
          const head = value.subarray(0, Math.min(value.byteLength, keep));
          const window = new Uint8Array(tail.byteLength + head.byteLength);
          window.set(tail, 0);
          window.set(head, tail.byteLength);
          const idx = indexOfBytes(window, marker);
          if (idx !== -1 && idx + marker.byteLength > tail.byteLength) {
            cut = chunkStart + (idx + marker.byteLength - tail.byteLength);
          }
        }

        //境界側が無ければチャンク内の一致
        if (cut === -1) {
          const inValue = indexOfBytes(value, marker);
          if (inValue !== -1) {
            cut = chunkStart + inValue + marker.byteLength;
          }
        }

        if (cut !== -1) {
          await reader.cancel().catch(() => {});
          return joinUntil(cut);
        }

        //次チャンクとの境界検索用に末尾keepバイトを保持
        const keepBytes = Math.min(keep, tail.byteLength + value.byteLength);
        const nextTail = new Uint8Array(keepBytes);
        const fromValue = Math.min(value.byteLength, keepBytes);
        nextTail.set(
          value.subarray(value.byteLength - fromValue),
          keepBytes - fromValue,
        );
        if (keepBytes > fromValue) {
          nextTail.set(
            tail.subarray(tail.byteLength - (keepBytes - fromValue)),
            0,
          );
        }
        tail = nextTail;
      }

      //Content-Length未申告・偽装に備えて読み込み中も上限を判定する
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
    }
  } catch (e) {
    console.error("ReadResponseBodyWithByteLimit :: 読み込みエラー->", e);
    return null;
  }

  return joinUntil(total);
}
