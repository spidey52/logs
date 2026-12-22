/** Moves the Redis queue to the api-logs server in bulk. No I/O of its own, so it can be tested without either. */

export type PostResult = { ok: true } | { ok: false; status: number; message: string };
/** Sends rows (JSON texts). Throws when the server cannot be reached. */
export type PostRows = (rows: string[]) => Promise<PostResult>;

export type UploadQueue = {
  length: () => Promise<number>;
  /** the oldest `n` rows, oldest first; they stay queued */
  oldest: (n: number) => Promise<string[]>;
  removeOldest: (n: number) => Promise<void>;
};

export type FlushResult = { uploaded: number; dropped: number; batches: number };

/** a whole batch refused this often in a row is split, to find the row the server cannot store */
const SPLIT_AFTER = 3;
/** single rows refused with none accepted: the server itself is failing, keep everything */
const GIVE_UP_AFTER = 8;

/** Postgres refuses NUL and half surrogate pairs in jsonb, and one such row would fail its whole batch. */
export function cleanRow(row: string): string {
  return row.replace(/\\(?:u([0-9a-fA-F]{4})|[^u])/g, (escape: string, hex?: string) => {
    if (!hex) return escape;
    if (hex === "0000") return "";
    // JSON.stringify writes whole pairs as characters and escapes only a lone half
    return /^d[89a-f]/i.test(hex) ? "\uFFFD" : escape;
  });
}

const refusal = (r: Extract<PostResult, { ok: false }>) =>
  new Error(`api-logs batch failed: HTTP ${r.status} ${r.message}`.trim());

/** Sends halves of a refused batch until the bad rows are alone. Returns how many rows were refused on their own. */
async function sendSplit(rows: string[], post: PostRows): Promise<number> {
  let sent = 0;
  let refused = 0;
  const send = async (part: string[]): Promise<void> => {
    const r = await post(part);
    if (r.ok) {
      sent += part.length;
      return;
    }
    if (part.length === 1) {
      refused++;
      // a 5xx with nothing accepted is the server's own trouble, not the row's
      if (!sent && (refused >= GIVE_UP_AFTER || (rows.length === 1 && r.status >= 500))) throw refusal(r);
      return;
    }
    const mid = part.length >> 1;
    await send(part.slice(0, mid));
    await send(part.slice(mid));
  };
  await send(rows);
  if (!sent && rows.length > 1) throw new Error("api-logs batch failed: every row was refused");
  return refused;
}

export function createUploader(opts: { queue: UploadQueue; post: PostRows; batchSize: number }) {
  let refusals = 0;

  /**
   * Uploads what is queued when it starts. Rows leave the queue only after the server took them: it throws on a
   * failure and leaves that batch and the rest queued for the next call.
   */
  return async function flush(stopped: () => boolean = () => false): Promise<FlushResult> {
    const result: FlushResult = { uploaded: 0, dropped: 0, batches: 0 };
    let left = await opts.queue.length();
    while (left > 0 && !stopped()) {
      const raw = await opts.queue.oldest(Math.min(opts.batchSize, left));
      if (!raw.length) break;
      const rows = raw.map(cleanRow);
      const r = await opts.post(rows);
      let bad = 0;
      if (!r.ok) {
        const auth = r.status === 401 || r.status === 403;
        if (auth || ++refusals < SPLIT_AFTER) throw refusal(r);
        bad = await sendSplit(rows, opts.post);
      }
      refusals = 0;
      await opts.queue.removeOldest(raw.length);
      result.uploaded += raw.length - bad;
      result.dropped += bad;
      result.batches++;
      left -= raw.length;
    }
    return result;
  };
}
