import { describe, expect, it } from "bun:test";
import { app } from "../src";

const ALLOWED_ORIGIN = (process.env.CORS_ORIGIN ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)[0] as string;
const DISALLOWED_ORIGIN = "http://disallowed.example";

function request(path: string, init: RequestInit = {}): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init));
}

describe("CORS", () => {
  it("許可外Originのブラウザfetchは403でACAOを返さない", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: { origin: DISALLOWED_ORIGIN, "sec-fetch-mode": "cors" },
    });

    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("許可外Originのpreflightも403にする", async () => {
    const res = await request("/cors-test-nonexistent", {
      method: "OPTIONS",
      headers: {
        origin: DISALLOWED_ORIGIN,
        "sec-fetch-mode": "cors",
        "access-control-request-method": "POST",
      },
    });

    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("許可Originのpreflightは204でCORSヘッダを返す", async () => {
    const res = await request("/cors-test-nonexistent", {
      method: "OPTIONS",
      headers: {
        origin: ALLOWED_ORIGIN,
        "sec-fetch-mode": "cors",
        "access-control-request-method": "POST",
      },
    });

    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("許可Originのブラウザfetchは403にせずACAOを返す", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: { origin: ALLOWED_ORIGIN, "sec-fetch-mode": "cors" },
    });

    expect(res.status).toBe(404);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
  });

  it("Sec-Fetch-Modeがcorsでなければ許可外Originでも403にしない", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: { origin: DISALLOWED_ORIGIN },
    });

    expect(res.status).toBe(404);
  });

  it("Originが無ければブラウザfetchでも403にしない", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: { "sec-fetch-mode": "cors" },
    });

    expect(res.status).toBe(404);
  });

  it("/ext配下はブラウザfetch形式でもCORSガードを除外する", async () => {
    const res = await request("/ext/message/send", {
      method: "POST",
      headers: {
        origin: DISALLOWED_ORIGIN,
        "sec-fetch-mode": "cors",
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });

    expect(res.status).not.toBe(403);
  });

  it("/ext完全一致も除外する", async () => {
    const res = await request("/ext", {
      headers: { origin: DISALLOWED_ORIGIN, "sec-fetch-mode": "cors" },
    });

    expect(res.status).toBe(404);
  });

  it("/extで始まるだけの別パスは除外しない", async () => {
    const res = await request("/extension", {
      headers: { origin: DISALLOWED_ORIGIN, "sec-fetch-mode": "cors" },
    });

    expect(res.status).toBe(403);
  });
});
