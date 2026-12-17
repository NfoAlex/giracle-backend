import { describe, expect, it } from "bun:test";
import ReadResponseBodyWithByteLimit from "../src/Utils/ReadResponseBodyWithByteLimit";

const encoder = new TextEncoder();
const streamResponse = (parts: string[]) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part));
        controller.close();
      },
    }),
  );

describe("ReadResponseBodyWithByteLimit", () => {
  it("マーカーがチャンク境界をまたいでも打ち切れる", async () => {
    const res = streamResponse([
      "<html><head>og</he",
      `ad><body>${"x".repeat(4096)}`,
    ]);
    const bytes = await ReadResponseBodyWithByteLimit(
      res,
      10 * 1024,
      "</head>",
    );
    expect(bytes).not.toBeNull();
    expect(new TextDecoder().decode(bytes as Uint8Array)).toBe(
      "<html><head>og</head>",
    );
  });

  it("チャンクがマーカーより短くても打ち切れる", async () => {
    const res = streamResponse(["</he", "ad", ">xyz"]);
    const bytes = await ReadResponseBodyWithByteLimit(
      res,
      10 * 1024,
      "</head>",
    );
    expect(new TextDecoder().decode(bytes as Uint8Array)).toBe("</head>");
  });

  it("マーカー未指定なら上限超過でnull", async () => {
    const res = streamResponse(["x".repeat(2048)]);
    expect(await ReadResponseBodyWithByteLimit(res, 1024)).toBeNull();
  });

  it("マーカー未指定なら上限内は全量返す", async () => {
    const res = streamResponse(["abc", "def"]);
    const bytes = await ReadResponseBodyWithByteLimit(res, 1024);
    expect(new TextDecoder().decode(bytes as Uint8Array)).toBe("abcdef");
  });
});
