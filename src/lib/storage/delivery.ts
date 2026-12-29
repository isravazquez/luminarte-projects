const extensions = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"],
  ["video/mp4", "mp4"], ["model/gltf-binary", "glb"], ["model/vnd.usdz+zip", "usdz"],
]);
const slugPattern = /^[a-z0-9][a-z0-9-]{1,118}[a-z0-9]$/;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function mediaPath(scope: "live" | "private", slug: string, id: string, mime: string) {
  const ext = extensions.get(mime);
  return ext && slugPattern.test(slug) && idPattern.test(id) ? `/media/${scope}/${slug}/${id}.${ext}` : null;
}

// La consulta es el punto de autorización de cada petición, incluidos HEAD y rangos.
// Partir de la revisión única y buscar el enlace por su PK, no recorrer el histórico del activo.
export function deliveryQuery(db: D1Database, slug: string, id: string, privateView: boolean) {
  const revision = privateView ? `p.archived_at IS NULL AND m.revision_id=coalesce(
    (SELECT id FROM project_revisions WHERE project_id=p.id AND state='draft'),
    (SELECT id FROM project_revisions WHERE project_id=p.id AND state='published'))`
    : `m.revision_id=(SELECT id FROM project_revisions WHERE project_id=p.id AND state='published')`;
  return db.prepare(`SELECT a.storage_key,a.mime_type,a.size_bytes,a.sha256
    FROM projects p CROSS JOIN revision_assets m CROSS JOIN assets a
    WHERE ${privateView ? "p.id" : "p.slug"}=? AND ${revision} AND m.asset_id=? AND m.project_id=p.id
      AND a.id=m.asset_id AND a.project_id=p.id AND a.kind=m.kind AND a.status='ready'
      AND a.public_key IS NOT NULL LIMIT 1`).bind(slug, id);
}

type Asset = { storage_key: string; mime_type: string; size_bytes: number; sha256: string };

function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { offset: start, length: end - start + 1 } : null;
}

type Store = { DB: D1Database; MEDIA_BUCKET?: R2Bucket };
export async function deliver(request: Request, store: Store, authorize: () => Promise<number>) {
  const url = new URL(request.url);
  const [, , scope, slug, filename = ""] = url.pathname.split("/");
  const privateView = scope === "private";
  const headers = new Headers({
    "Cache-Control": privateView ? "private, no-store" : "no-store",
    "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": privateView ? "same-origin" : "cross-origin",
  });
  const empty = (status: number) => new Response(null, { status, headers });
  if (request.method !== "GET" && request.method !== "HEAD") {
    headers.set("Allow", "GET, HEAD");
    return empty(405);
  }
  const [id, ext] = filename.split(".");
  if (url.search || (!privateView && scope !== "live") || !slugPattern.test(slug ?? "") ||
      !idPattern.test(id) || !ext || url.pathname !== `/media/${scope}/${slug}/${id}.${ext}`) return empty(404);
  try {
    if (privateView) {
      if (request.headers.get("sec-fetch-site") === "cross-site") return empty(403);
      const status = await authorize();
      if (status !== 200) return empty(status);
    }
    const asset = await deliveryQuery(store.DB, slug, id, privateView).first<Asset>();
    if (!asset || extensions.get(asset.mime_type) !== ext) return empty(404);
    const size = asset.size_bytes;
    const head = request.method === "HEAD";
    const tag = `"${id}"`;
    const condition = request.headers.get("if-range");
    const requested = !head && (!condition || condition === tag) ? request.headers.get("range") : null;
    const range = requested === null ? undefined : byteRange(requested, size);
    headers.set("Accept-Ranges", "bytes");
    if (range === null) {
      headers.set("Content-Range", `bytes */${size}`);
      return empty(416);
    }
    const bucket = store.MEDIA_BUCKET;
    if (!bucket) return empty(503);
    const object = head ? await bucket.head(asset.storage_key) :
      await bucket.get(asset.storage_key, range ? { range } : {});
    if (!object) return empty(404);
    const body = "body" in object ? (object as R2ObjectBody).body : null;
    if ((!head && !body) || object.size !== size || object.checksums.toJSON().sha256 !== asset.sha256 ||
        object.httpMetadata?.contentType !== asset.mime_type ||
        (range && (!object.range || !("offset" in object.range) ||
          object.range.offset !== range.offset || object.range.length !== range.length))) {
      await body?.cancel();
      return empty(503);
    }
    if (!privateView) headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Content-Type", asset.mime_type);
    headers.set("Content-Disposition", `inline; filename="${filename}"`);
    headers.set("Content-Length", String(range?.length ?? size));
    headers.set("ETag", tag);
    if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`);
    return new Response(body, { status: range ? 206 : 200, headers });
  } catch {
    return empty(503);
  }
}
