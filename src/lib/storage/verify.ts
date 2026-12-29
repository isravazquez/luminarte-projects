import { requireAccess, type Actor } from "../db/access.ts";
import { advance } from "./reservations.ts";
import { keys, limits, MiB, type Upload } from "./contracts.ts";
import { check, InvalidMedia, pinned, reader } from "./inspect.ts";
import { glb } from "./glb.ts";
import { mp4 } from "./mp4.ts";
import { photo } from "./photos.ts";
import { usdz } from "./usdz.ts";

type Job = {
  id: string; version: number; status: Upload["status"]; method: Upload["method"];
  project_id: string; kind: Upload["kind"]; mime_type: string; size_bytes: number; sha256: string;
  original_name: string; pending_key: string | null; final_key: string | null; source_key: string | null;
  etag: string | null; lease_until: number | null; now: number;
};
const extensions: Record<string, RegExp> = {
  "image/jpeg": /\.jpe?g$/i, "image/png": /\.png$/i, "image/webp": /\.webp$/i,
  "video/mp4": /\.mp4$/i, "model/gltf-binary": /\.glb$/i, "model/vnd.usdz+zip": /\.usdz$/i,
};

async function authorized(db: D1Database, actor: Actor, id: string) {
  const [, rows] = await db.batch<Job>([requireAccess(db, actor, false),
    db.prepare(`SELECT u.id,u.version,u.status,u.method,u.project_id,u.kind,u.mime_type,u.size_bytes,
      u.sha256,u.original_name,u.pending_key,u.final_key,a.storage_key AS source_key,u.etag,u.lease_until,
      unixepoch() AS now FROM media_uploads u LEFT JOIN assets a ON a.id=u.source_id AND a.status='ready'
      WHERE u.id=? AND u.user_id=? AND u.expires_at>unixepoch()
        AND (u.status IN ('verifying','prepared') OR (u.method='copy' AND u.status='reserved'))
        AND NOT EXISTS (SELECT 1 FROM media_uploads s WHERE s.operation_id=u.operation_id
          AND (s.status IN ('cancelled','failed','expired') OR s.expires_at<=unixepoch()))
        AND (u.source_id IS NULL OR (a.sha256=u.sha256 AND a.size_bytes=u.size_bytes
          AND a.mime_type=u.mime_type AND a.kind=u.kind AND EXISTS
          (SELECT 1 FROM projects WHERE id=a.project_id AND archived_at IS NULL)))
        AND ((u.mode<>'edit' AND NOT EXISTS (SELECT 1 FROM projects WHERE id=u.project_id))
          OR (u.mode='edit' AND EXISTS (SELECT 1 FROM projects p
            LEFT JOIN project_revisions d ON d.project_id=p.id AND d.state='draft'
            WHERE p.id=u.project_id AND p.archived_at IS NULL AND p.lock_version=json_extract(u.base,'$.lockVersion')
            AND d.id IS json_extract(u.base,'$.draft.revisionId')
            AND d.edit_version IS json_extract(u.base,'$.draft.editVersion'))))`).bind(id, actor.userId)]);
  const job = rows.results[0];
  if (!job) throw new Error("media:conflict");
  return job;
}

export async function validateObject(bucket: R2Bucket, source: R2Object, job: Pick<Job,
  "kind" | "mime_type" | "original_name" | "size_bytes">) {
  const limit = limits[job.kind];
  check(limit.mime.includes(job.mime_type) && extensions[job.mime_type]?.test(job.original_name) &&
    source.size === job.size_bytes && source.size > 0 && source.size <= limit.size * MiB &&
    source.httpMetadata?.contentType === job.mime_type, "mismatch");
  const file = reader(bucket, source);
  try {
    if (job.kind === "image") await photo(file, job.mime_type);
    else if (job.kind === "model") await glb(file);
    else if (job.kind === "video") await mp4(file);
    else await usdz(file);
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof TypeError && /utf-8|encoded data/i.test(error.message))) {
      throw new InvalidMedia();
    }
    throw error;
  }
}

function matches(object: R2Object, job: Job) {
  // Usar el checksum calculado por R2, nunca los metadatos personalizados ni el ETag multipart.
  return object.size === job.size_bytes && object.httpMetadata?.contentType === job.mime_type &&
    object.checksums.toJSON().sha256 === job.sha256;
}

export async function promote(bucket: R2Bucket, source: R2Object, key: string, sha256: string, operation: string) {
  const object = await pinned(bucket, source);
  try {
    // R2 comprueba todos los bytes antes de hacer visible la escritura. El flujo
    // conserva su longitud nativa; sin tee(), digest JS ni materialización del archivo.
    return await bucket.put(key, object.body, {
      sha256, onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: source.httpMetadata!.contentType },
      customMetadata: { reservation: operation, profile: "7d-1" },
    });
  } catch (error) {
    if (/checksum.*(did not match|mismatch)|bad.?digest/i.test(String(error))) throw new InvalidMedia("digest");
    throw error;
  }
}

export async function verify(db: D1Database, actor: Actor, bucket: R2Bucket, id: string) {
  const job = await authorized(db, actor, id);
  if (job.method === "reuse") {
    const object = job.source_key && await bucket.head(job.source_key);
    if (!object || !matches(object, job)) throw new Error("media:conflict");
    return { prepared: true };
  }
  const key = keys(job.project_id, job.id, job.mime_type);
  if (job.final_key !== key.final || (job.method !== "copy" && job.pending_key !== key.pending)) {
    throw new Error("media:conflict");
  }
  if (job.status === "reserved" || (job.status === "verifying" && job.lease_until! <= job.now)) {
    const lease = await advance(db, actor, id, job.version, { status: "verifying" });
    job.version = lease.version;
  }
  try {
    let final = await bucket.head(key.final);
    if (!final && job.status !== "prepared") {
      const sourceKey = job.method === "copy" ? job.source_key : key.pending;
      const source = sourceKey && await bucket.head(sourceKey);
      if (!source) throw new Error("media:missing");
      if (job.method !== "copy") check(source.etag === job.etag, "replaced");
      await validateObject(bucket, source, job);
      final = await promote(bucket, source, key.final, job.sha256, id) ?? await bucket.head(key.final);
    }
    // También cubre una carrera o una respuesta perdida tras el PUT. Nunca
    // sobrescribir ni borrar un destino dudoso para arreglar un fallo de D1.
    if (!final || !matches(final, job) || final.customMetadata?.reservation !== id ||
      final.customMetadata.profile !== "7d-1") throw new Error("media:conflict");
    if (job.status !== "prepared") await advance(db, actor, id, job.version, { status: "prepared", etag: final.etag });
    else if (job.etag !== final.etag) throw new Error("media:conflict");
    return { prepared: true };
  } catch (error) {
    if (error instanceof InvalidMedia && job.status !== "prepared") {
      await advance(db, actor, id, job.version, { status: "failed" });
    }
    throw error;
  }
}
