import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { validationDatabaseId } from "../experiments/cloudflare-poc/validation/preflight.mjs";
import { mediaBucket } from "../src/lib/storage/sign.ts";

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, MEDIA_ACCESS_ID: access,
  MEDIA_ACCESS_SECRET: secret, D1_DATABASE_ID: db } = process.env;
const hash = data => createHash("sha256").update(data).digest("hex");
async function api(path, sql) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, redirect: "error",
    ...(sql && { method: "POST", body: JSON.stringify({ sql }) }),
  });
  assert.ok(r.ok);
  const data = await r.json();
  assert.ok(data.success);
  return data.result;
}
function inspect(key, head) {
  assert.ok(/^pending\/[a-f0-9-]{36}$/.test(key));
  const r = spawnSync("curl", ["-q", "-fsS", "--max-time", "60", "--aws-sigv4", "aws:amz:auto:s3",
    "--header", `x-amz-content-sha256: ${hash("")}`, "--config", "-", ...(head ? ["--head"] : []),
    `https://${account}.r2.cloudflarestorage.com/${mediaBucket}/${key}`], {
    input: `user = "${access}:${secret}"\n`, env: { PATH: process.env.PATH }, maxBuffer: 34 * 1048576,
  });
  assert.ok(r.status === 0);
  return r.stdout;
}
try {
  assert.ok(db === validationDatabaseId && /^[a-f0-9]{32}$/.test(account) &&
    /^[a-zA-Z0-9]+$/.test(access) && /^[a-zA-Z0-9+/=_-]+$/.test(secret));
  const { deployments } = await api("workers/scripts/luminarte-projects/deployments");
  const versions = deployments[0].versions;
  assert.ok(versions.length === 1 && versions[0].percentage === 100);
  console.log("Versión Worker (huella)", hash(versions[0].version_id));
  const [rows] = await api(`d1/database/${db}/query`, `SELECT substr(original_name,1,2) AS fixture,
    pending_key, size_bytes, mime_type, sha256, status, version, error, etag IS NOT NULL AS received
    FROM media_uploads WHERE original_name IN ('04-video-32MiB.mp4','05-FFmpeg-32MiB.mp4',
    '07-FFmpeg-220MiB.mp4') AND kind='video' AND method='multipart'
    AND size_bytes IN (33554432,230686720) ORDER BY created_at DESC LIMIT 6`);
  assert.ok(rows.success && rows.results.length);
  for (const row of rows.results) {
    console.log(`Fixture ${row.fixture}: ${row.status} v${row.version}, recepción=${row.received}`);
    if (row.status !== "failed") continue;
    if (row.error && /^(?:complete:|head:|size|no_mime|mime|etag|ok|missing|,|\+)+$/.test(row.error)) {
      console.log("Metadatos:", row.error);
      continue;
    }
    if (rows.results.some(r => r.error)) continue;
    const headers = inspect(row.pending_key, true).toString();
    const size = Number(headers.match(/^content-length:\s*(\d+)/im)?.[1]);
    const mime = headers.match(/^content-type:\s*([^\r\n]+)/im)?.[1]?.trim();
    console.log("HEAD · tamaño coincide:", size === row.size_bytes, "MIME coincide:", mime === row.mime_type,
      "video/mp4:", mime === "video/mp4", "MIME presente:", !!mime);
    if (size === 33554432) console.log("SHA-256 coincide:", hash(inspect(row.pending_key, false)) === row.sha256);
  }
} catch {
  console.error("No se pudo completar la comparación privada de fixtures");
  process.exitCode = 1;
}
