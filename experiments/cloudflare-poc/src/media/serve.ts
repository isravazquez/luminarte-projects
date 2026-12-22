import type { assets } from "../db/media-schema";

export type Asset = typeof assets.$inferSelect;
export const privateCache = "private, no-store";
export const publicCache = "public, max-age=31536000, immutable";

export async function serve(request: Request, bucket: R2Bucket, key: string, file: Asset, shared = false) {
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Cache-Control": shared ? publicCache : privateCache,
    "Content-Type": file.mime,
    "X-Content-Type-Options": "nosniff",
  });
  if (shared) {
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, ETag");
  }
  const range = request.method === "GET" && request.headers.get("range");
  let offset = 0, length = file.size;
  if (range) {
    const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!parts || (!parts[1] && !parts[2])) return invalidRange(file.size);
    offset = parts[1] ? Number(parts[1]) : Math.max(0, file.size - Number(parts[2]));
    const end = parts[1] && parts[2] ? Math.min(file.size - 1, Number(parts[2])) : file.size - 1;
    if (offset > end) return invalidRange(file.size);
    length = end - offset + 1;
    headers.set("Content-Range", `bytes ${offset}-${end}/${file.size}`);
  }
  const object = request.method === "HEAD" ? await bucket.head(key)
    : await bucket.get(key, range ? { range: { offset, length } } : {});
  if (!object || object.size !== file.size) return new Response(null, { status: 404 });
  headers.set("ETag", object.httpEtag);
  headers.set("Content-Length", String(length));
  return new Response("body" in object ? (object as R2ObjectBody).body : null, {
    status: range ? 206 : 200, headers,
  });
}

function invalidRange(size: number) {
  return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
}
