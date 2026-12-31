import { Buffer } from "node:buffer";
import { crc32 } from "node:zlib";
import { limits, maxMetadata, MiB } from "./contracts.ts";

export class InvalidMedia extends Error {
  constructor(reason = "structure") { super(`media:${reason}`); }
}

export function check(condition: unknown, reason?: string): asserts condition {
  if (!condition) throw new InvalidMedia(reason);
}

export type Reader = {
  size: number;
  read: (offset: number, length: number) => Promise<Buffer>;
  stream: (offset: number, length: number) => Promise<ReadableStream<Uint8Array>>;
  crc: (offset: number, length: number, initial: number) => Promise<number>;
};

// Todas las lecturas corresponden a la misma versión, incluso si se reutiliza una firma.
export async function pinned(bucket: R2Bucket, source: R2Object, range?: R2Range) {
  const value = await bucket.get(source.key, { onlyIf: { etagMatches: source.etag }, range });
  check(value && "body" in value, "replaced");
  if (value.version !== source.version || value.etag !== source.etag || value.size !== source.size) {
    await value.body.cancel();
    throw new InvalidMedia("replaced");
  }
  return value;
}

export function reader(bucket: R2Bucket, source: R2Object): Reader {
  let calls = 0, metadata = 0, scanned = 0;
  const range = (offset: number, length: number) => {
    check(Number.isSafeInteger(offset) && Number.isSafeInteger(length) &&
      offset >= 0 && length > 0 && offset + length <= source.size);
    check(++calls <= 128, "complexity");
    return pinned(bucket, source, { offset, length });
  };
  return {
    size: source.size,
    async read(offset, length) {
      check(length <= maxMetadata && (metadata += length) <= 2 * maxMetadata, "complexity");
      const object = await range(offset, length);
      const bytes = Buffer.alloc(length);
      let pos = 0;
      for await (const chunk of object.body) {
        check(pos + chunk.byteLength <= length);
        bytes.set(chunk, pos);
        pos += chunk.byteLength;
      }
      check(pos === length);
      return bytes;
    },
    async stream(offset, length) {
      check((scanned += length) <= 2 * limits.image.size * MiB, "complexity");
      return (await range(offset, length)).body;
    },
    async crc(offset, length, initial) {
      check((scanned += length) <= 2 * limits.image.size * MiB, "complexity");
      const object = await range(offset, length);
      let sum = initial, bytes = 0;
      for await (const chunk of object.body) {
        bytes += chunk.byteLength;
        sum = crc32(chunk, sum);
      }
      check(bytes === length);
      return sum;
    },
  };
}

export function dimensions(width: number, height: number) {
  check(width > 0 && height > 0 && width <= 16384 && height <= 16384 &&
    width * height <= 64000000, "dimensions");
}
