import { createHash, createHmac } from "node:crypto";
import { maxParts } from "./contracts.ts";

export type Signing = { endpoint: string; bucket: string; access: string; secret: string };

export const mediaBucket = "luminarte-projects-media";

export function mediaOrigin(env: {
  MEDIA_ACCOUNT_ID?: string; MEDIA_S3_ENDPOINT?: string; MEDIA_BUCKET_NAME?: string;
}): string {
  const account = env.MEDIA_ACCOUNT_ID;
  if (!account || !/^[a-f0-9]{32}$/.test(account) || env.MEDIA_BUCKET_NAME !== mediaBucket) return "";
  const expected = `https://${account}.r2.cloudflarestorage.com`;
  return env.MEDIA_S3_ENDPOINT === expected ? expected : "";
}

const escape = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g,
  char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
const mac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();

// SigV4 limitado a PUT de una reserva provisional. El navegador aporta Host y Content-Length.
export function signPut(config: Signing, key: string, mime: string, bytes: number, expires: number,
  part?: { uploadId: string; number: number }, now = Date.now()) {
  const origin = new URL(config.endpoint);
  const local = origin.hostname === "127.0.0.1" && origin.protocol === "http:";
  if (origin.origin !== config.endpoint || (!local &&
    (config.bucket !== mediaBucket || !/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(origin.origin))) ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(config.bucket) || !config.access || !config.secret ||
    !/^pending\/[a-f0-9-]{36}$/.test(key) || !Number.isSafeInteger(bytes) || bytes < 1 ||
    (part && (!part.uploadId || !Number.isInteger(part.number) || part.number < 1 || part.number > maxParts))) {
    throw new Error("media:configuration");
  }
  const ttl = Math.min(600, expires - Math.floor(now / 1000));
  if (!Number.isSafeInteger(ttl) || ttl < 1) throw new Error("media:expired");
  const timestamp = new Date(now).toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = timestamp.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const path = `/${config.bucket}/${key}`;
  const headers: Record<string, string> = { "content-type": mime };
  if (!part) headers["if-none-match"] = "*";
  const signed: Record<string, string> = { ...headers, host: origin.host, "content-length": String(bytes) };
  const names = Object.keys(signed).sort();
  const query = Object.entries({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.access}/${scope}`,
    "X-Amz-Date": timestamp, "X-Amz-Expires": String(ttl), "X-Amz-SignedHeaders": names.join(";"),
    ...(part ? { partNumber: String(part.number), uploadId: part.uploadId } : {}),
  }).map(([name, value]) => `${escape(name)}=${escape(value)}`).sort().join("&");
  const canonical = ["PUT", path, query, names.map(name => `${name}:${signed[name]}\n`).join(""),
    names.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
  const digest = createHash("sha256").update(canonical).digest("hex");
  const signingKey = mac(mac(mac(mac(`AWS4${config.secret}`, date), "auto"), "s3"), "aws4_request");
  const signature = mac(signingKey, `AWS4-HMAC-SHA256\n${timestamp}\n${scope}\n${digest}`).toString("hex");
  return { url: `${origin.origin}${path}?${query}&X-Amz-Signature=${signature}`, headers };
}
