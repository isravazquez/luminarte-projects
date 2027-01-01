import type { mediaUploads } from "../db/schema/uploads.ts";
import type { EditorialCommand } from "../db/editorial.ts";

export type Upload = typeof mediaUploads.$inferSelect;
export type FileSpec = Pick<Upload, "kind" | "originalName" | "mimeType" | "sizeBytes" | "sha256"> &
  { sourceId?: string; altText?: string | null; keepWithNewModel?: boolean };
export type Intent = Omit<Extract<EditorialCommand, { action: "write" }>, "media" | "coverId"> & {
  files: readonly FileSpec[];
  coverSlot: number | null;
};

export const MiB = 1048576;
export const partBytes = 8 * MiB;
export const multipartBytes = 32 * MiB;
export const limits = {
  image: { count: 40, size: 25, mime: ["image/jpeg", "image/png", "image/webp"] },
  video: { count: 6, size: 500, mime: ["video/mp4"] },
  model: { count: 1, size: 200, mime: ["model/gltf-binary"] },
  usdz: { count: 1, size: 200, mime: ["model/vnd.usdz+zip"] },
};
export const maxFiles = Object.values(limits).reduce((sum, limit) => sum + limit.count, 0);
export const maxParts = Math.ceil(Math.max(...Object.values(limits).map(l => l.size)) * MiB / partBytes);
export const maxBytes = 1024 * MiB;
export const maxMetadata = 4 * MiB;
export const recoveryMs = 24 * 60 * 60 * 1000;
export function transfer(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new RangeError("media:size");
  return bytes < multipartBytes ? { method: "put", parts: 1 } as const :
    { method: "multipart", parts: Math.ceil(bytes / partBytes) } as const;
}

export function validateFiles(files: readonly FileSpec[]) {
  let total = 0;
  const counts = { image: 0, video: 0, model: 0, usdz: 0 };
  const seen = new Set<string>();
  for (const file of files) {
    const { kind, mimeType, sizeBytes, sha256, originalName } = file;
    const limit = limits[kind];
    if (!Object.hasOwn(limits, kind) || !limit.mime.includes(mimeType) ||
      !originalName || originalName.length > 255 || /[/\\\p{Cc}]/u.test(originalName) ||
      !/^[a-f0-9]{64}$/.test(sha256) || seen.has(sha256)) throw new Error("media:format");
    seen.add(sha256);
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > limit.size * MiB ||
      ++counts[kind] > limit.count || (total += sizeBytes) > maxBytes) throw new RangeError("media:limit");
  }
  if (counts.usdz && !counts.model) throw new Error("media:model");
  return total;
}

export const extensions = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"], ["video/mp4", "mp4"],
  ["model/gltf-binary", "glb"], ["model/vnd.usdz+zip", "usdz"],
]);

export const fileTypes = new Map([...extensions].map(([mime, ext]) => [`.${ext}`, mime]));
fileTypes.set(".jpeg", "image/jpeg");

export function keys(project: string, id: string, mime: string) {
  const ext = extensions.get(mime);
  if (!ext || ![project, id].every(value => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value))) {
    throw new Error("media:key");
  }
  return { pending: `pending/${id}`, final: `projects/${project}/${id}.${ext}` };
}
