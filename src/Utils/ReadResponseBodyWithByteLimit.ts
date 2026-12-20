const encoder = new TextEncoder();

/** ASCII大文字を小文字に変換する（タグ名等の大文字・小文字を区別しない一致用） */
function toLowerAscii(byte: number): number {
  return byte >= 0x41 && byte <= 0x5a ? byte + 0x20 : byte;
}

/** haystack 内で小文字化済み needle が最初に一致する開始位置（なければ -1、ASCII大文字小文字無視） */
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (toLowerAscii(haystack[i + j]) !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/** 2つのバイト列を連結する */
function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.byteLength === 0) return b;
  const merged = new Uint8Array(a.byteLength + b.byteLength);
  merged.set(a, 0);
  merged.set(b, a.byteLength);
  return merged;
}

/** 到着順のチャンクから先頭 limit バイトだけを結合して返す */
function joinChunks(chunks: Uint8Array[], limit: number): Uint8Array {
  const bytes = new Uint8Array(limit);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= limit) break;
    const view = chunk.subarray(0, Math.min(chunk.byteLength, limit - offset));
    bytes.set(view, offset);
    offset += view.byteLength;
  }
  return bytes;
}

/**
 * レスポンスボディを最大バイト数まで読み込む(URLプレビュー用)
 * 上限を超えた場合は打ち切らずに破棄し、読み込みに失敗した場合とあわせて null を返す
 * @param response
 * @param maxBytes 読み込みを許可する最大バイト数
 * @param stopAt 見つかった時点で読み込みを打ち切るASCII文字列（終端を含む、大文字・小文字を区別しない）。未指定なら打ち切らない
 *   マーカー終端が maxBytes を超える場合は null を返す
 */
export default async function ReadResponseBodyWithByteLimit(
  response: Response,
  maxBytes: number,
  stopAt?: string,
): Promise<Uint8Array | null> {
  if (!response.body) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalSize = 0;

  const marker = stopAt ? encoder.encode(stopAt.toLowerCase()) : undefined;
  const keepTailLength = marker ? marker.byteLength - 1 : 0;
  let tail = new Uint8Array(0);

  try {
    while (true) {
      // 1. 次チャンクを読む
      const { done, value } = await reader.read();
      if (done) break;

      // 2. 返り値用に蓄積し、合計サイズを更新する
      chunks.push(value);
      totalSize += value.byteLength;

      // 3. マーカーが指定されていれば、境界またぎ→現チャンクの順に検索する
      if (marker && marker.byteLength > 0) {
        const chunkStartOffset = totalSize - value.byteLength;
        let cutIndex = -1;

        // 前チャンク末尾をまたぐ一致だけを小さいスライスで検索する（チャンク全体のコピー回避）
        if (tail.byteLength > 0 && keepTailLength > 0) {
          const boundary = concatBytes(tail, value.subarray(0, keepTailLength));
          const boundaryMatch = indexOfBytes(boundary, marker);
          if (boundaryMatch !== -1) {
            cutIndex =
              chunkStartOffset -
              tail.byteLength +
              boundaryMatch +
              marker.byteLength;
          }
        }

        if (cutIndex === -1) {
          const matchStart = indexOfBytes(value, marker);
          if (matchStart !== -1) {
            cutIndex = chunkStartOffset + matchStart + marker.byteLength;
          }
        }

        // 見つかったらreaderを停止し、上限内ならjoinして返す
        if (cutIndex !== -1) {
          await reader.cancel().catch(() => {}); //readerを停止
          if (cutIndex > maxBytes) return null;
          return joinChunks(chunks, cutIndex);
        }

        // 次チャンクとの境界またぎ検出用に末尾だけ残す
        if (value.byteLength >= keepTailLength) {
          tail = value.slice(value.byteLength - keepTailLength);
        } else {
          const merged = concatBytes(tail, value);
          tail = merged.slice(Math.max(0, merged.byteLength - keepTailLength));
        }
      }

      // 4. 上限超過なら残りを破棄して失敗扱いにする
      if (totalSize > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
    }
  } catch (e) {
    console.error("ReadResponseBodyWithByteLimit :: 読み込みエラー->", e);
    return null;
  }

  // 5. 最後まで読めたので全量を返す
  return joinChunks(chunks, totalSize);
}
