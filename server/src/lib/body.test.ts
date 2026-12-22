import { describe, expect, it } from "bun:test";
import { gzipSync } from "node:zlib";
import { Hono } from "hono";
import { BodyError, MAX_UNZIPPED_BYTES, readJsonBody } from "./body";

const app = new Hono().post("/", async (c) => {
  try {
    return c.json(await readJsonBody(c));
  } catch (e) {
    if (e instanceof BodyError) return c.json({ error: e.message }, e.status);
    throw e;
  }
});
const send = async (body: BodyInit, encoding?: string) => {
  const res = await app.request("/", { method: "POST", body, headers: encoding ? { "content-encoding": encoding } : {} });
  return [res.status, await res.json()];
};

describe("readJsonBody", () => {
  it("reads plain and gzipped JSON", async () => {
    const value = { a: "हिंदी 😀", n: [1, 2] };
    expect(await send(JSON.stringify(value))).toEqual([200, value]);
    expect(await send(gzipSync(JSON.stringify(value)), "gzip")).toEqual([200, value]);
  });

  it("refuses what it cannot read", async () => {
    expect(await send("not gzip", "gzip")).toEqual([400, { error: "invalid_gzip" }]);
    expect(await send(gzipSync("{oops"), "gzip")).toEqual([400, { error: "invalid_json" }]);
    expect(await send("{}", "br")).toEqual([415, { error: "unsupported_encoding" }]);
  });

  it("stops unpacking a body that grows past the limit", async () => {
    const bomb = gzipSync(Buffer.alloc(MAX_UNZIPPED_BYTES + 1, " "));
    expect(await send(bomb, "gzip")).toEqual([413, { error: "body_too_large" }]);
  });
});
