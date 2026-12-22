import { describe, expect, it } from "bun:test";
import { serializeRow } from "./src/exporter";
import { cleanRow, createUploader, type PostRows } from "./src/upload";

const setup = (n: number, post: PostRows, batchSize = 10) => {
  const list = Array.from({ length: n }, (_, i) => JSON.stringify({ n: i + 1 })); // oldest first
  const queue = {
    length: async () => list.length,
    oldest: async (k: number) => list.slice(0, k),
    removeOldest: async (k: number) => void list.splice(0, k),
  };
  return { list, flush: createUploader({ queue, post, batchSize }) };
};
const ns = (rows: string[]) => rows.map((r) => JSON.parse(r).n as number);

describe('api log uploader', () => {
  it('sends everything in batches, oldest first, and empties the queue', async () => {
    const sent: number[][] = [];
    const { list, flush } = setup(25, async (rows) => (sent.push(ns(rows)), { ok: true }));
    expect(await flush()).toEqual({ uploaded: 25, dropped: 0, batches: 3 });
    expect(sent.map((b) => b.length)).toEqual([10, 10, 5]);
    expect(sent.flat()).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(list).toEqual([]);
  });

  it('keeps rows that arrive during an upload', async () => {
    const { list, flush } = setup(5, async () => {
      list.push(JSON.stringify({ n: 99 }));
      return { ok: true };
    });
    await flush();
    expect(ns(list)).toEqual([99]);
  });

  it('keeps the rows when the collector cannot be reached', async () => {
    const { list, flush } = setup(12, async () => {
      throw new Error('connect refused');
    });
    for (let i = 0; i < 5; i++) await expect(flush()).rejects.toThrow('connect refused');
    expect(list.length).toBe(12);
  });

  for (const status of [401, 500]) {
    for (const n of [1, 12]) {
      it(`keeps ${n} row(s) when the collector answers ${status} to everything`, async () => {
        const { list, flush } = setup(n, async () => ({ ok: false, status, message: 'no' }));
        for (let i = 0; i < 6; i++) await expect(flush()).rejects.toThrow();
        expect(list.length).toBe(n);
      });
    }
  }

  it('drops only the row the collector cannot store, after a few tries', async () => {
    const stored: number[] = [];
    const { list, flush } = setup(12, async (rows) => {
      if (ns(rows).includes(4)) return { ok: false, status: 500, message: 'bad row' };
      stored.push(...ns(rows));
      return { ok: true };
    });
    await expect(flush()).rejects.toThrow('500');
    await expect(flush()).rejects.toThrow('500');
    expect(await flush()).toEqual({ uploaded: 11, dropped: 1, batches: 2 });
    expect(stored.sort((a, b) => a - b)).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(list).toEqual([]);
  });

  it('cleans what Postgres jsonb refuses and nothing else', () => {
    const value = { a: 'x\u0000y', b: 'lone \ud83d end', c: 'ok 😀 हिंदी', d: 'path C:\\u0000 "q"\n' };
    const out = JSON.parse(cleanRow(JSON.stringify(value)));
    expect(out).toEqual({ a: 'xy', b: 'lone \ufffd end', c: value.c, d: value.d });
  });

  it("stamps the row and leaves out bodies that are too large", () => {
    const item = { method: "POST", path: "/x", status_code: 200, request_body: { a: "x".repeat(20_000) } };
    const row = JSON.parse(serializeRow(item, 10_000));
    expect(row.request_body.truncated).toBe(true);
    expect(row.response_body).toBeUndefined();
    expect(Math.abs(Date.now() - Date.parse(row.timestamp))).toBeLessThan(1000);
    expect(JSON.parse(serializeRow({ ...item, request_body: { a: 1 } }, 10_000)).request_body).toEqual({ a: 1 });
  });
});
