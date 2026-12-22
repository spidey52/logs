import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { Context } from "hono";

const gunzipAsync = promisify(gunzip);

/** Unpacked size limit: a small gzip body can hold gigabytes. A full SDK upload is 1000 rows of 10 KB at most. */
export const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024;

export class BodyError extends Error {
  constructor(
    readonly status: 400 | 413 | 415,
    code: string,
  ) {
    super(code);
  }
}

/** The JSON body, unpacked when sent with `Content-Encoding: gzip`. Throws {@link BodyError}. */
export async function readJsonBody(c: Context): Promise<unknown> {
  const encoding = c.req.header("content-encoding")?.trim().toLowerCase() || "identity";
  if (encoding !== "identity" && encoding !== "gzip") throw new BodyError(415, "unsupported_encoding");

  let text: string;
  if (encoding === "gzip") {
    try {
      const packed = Buffer.from(await c.req.arrayBuffer());
      text = (await gunzipAsync(packed, { maxOutputLength: MAX_UNZIPPED_BYTES })).toString("utf8");
    } catch (e) {
      const tooLarge = (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || e instanceof RangeError;
      throw tooLarge ? new BodyError(413, "body_too_large") : new BodyError(400, "invalid_gzip");
    }
  } else {
    text = await c.req.text();
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new BodyError(400, "invalid_json");
  }
}
