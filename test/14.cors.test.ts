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
  it("許可外Originは403でACAOを返さない", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: { origin: DISALLOWED_ORIGIN },
    });

    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("許可外Originのpreflightも403にする", async () => {
    const res = await request("/cors-test-nonexistent", {
      method: "OPTIONS",
      headers: {
        origin: DISALLOWED_ORIGIN,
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
        "access-control-request-method": "POST",
      },
    });

    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("許可Originは403にせずACAOを返す", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: { origin: ALLOWED_ORIGIN },
    });

    expect(res.status).toBe(404);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
  });

  it("Originが無ければ403にしない", async () => {
    const res = await request("/cors-test-nonexistent");

    expect(res.status).toBe(404);
  });

  it("X-Forwarded-ProtoとHostがOriginと一致する同一オリジンは403にしない", async () => {
    const origin = "http://localhost:8080";
    const res = await request("/cors-test-nonexistent", {
      headers: {
        origin,
        "sec-fetch-mode": "cors",
        "x-forwarded-proto": "http",
        host: "localhost:8080",
      },
    });

    expect(res.status).toBe(404);
  });

  it("HostがOriginと一致しなければ403にする", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: {
        origin: "http://localhost:8080",
        "sec-fetch-mode": "cors",
        "x-forwarded-proto": "http",
        host: "localhost:8081",
      },
    });

    expect(res.status).toBe(403);
  });

  it("X-Forwarded-ProtoがOriginと一致しなければ403にする", async () => {
    const res = await request("/cors-test-nonexistent", {
      headers: {
        origin: "https://localhost:8080",
        "sec-fetch-mode": "cors",
        "x-forwarded-proto": "http",
        host: "localhost:8080",
      },
    });

    expect(res.status).toBe(403);
  });

  it("/ext配下はCORSガードを除外する", async () => {
    const res = await request("/ext/message/send", {
      method: "POST",
      headers: {
        origin: DISALLOWED_ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });

    expect(res.status).not.toBe(403);
  });

  it("/ext完全一致も除外する", async () => {
    const res = await request("/ext", {
      headers: { origin: DISALLOWED_ORIGIN },
    });

    expect(res.status).toBe(404);
  });

  it("/extで始まるだけの別パスは除外しない", async () => {
    const res = await request("/extension", {
      headers: { origin: DISALLOWED_ORIGIN },
    });

    expect(res.status).toBe(403);
  });
});
