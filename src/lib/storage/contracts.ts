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
export const limits = {
  image: { count: 20, size: 12, mime: ["image/jpeg", "image/png", "image/webp"] },
  video: { count: 3, size: 220, mime: ["video/mp4"] },
  model: { count: 1, size: 100, mime: ["model/gltf-binary"] },
  usdz: { count: 1, size: 100, mime: ["model/vnd.usdz+zip"] },
};
export function transfer(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new RangeError("media:size");
  return bytes < 32 * MiB ? { method: "put", parts: 1 } as const :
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
      ++counts[kind] > limit.count || (total += sizeBytes) > 500 * MiB) throw new RangeError("media:limit");
  }
  if (counts.usdz && !counts.model) throw new Error("media:model");
  return total;
}

export function keys(project: string, id: string, mime: string) {
  const ext = new Map([
    ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"], ["video/mp4", "mp4"],
    ["model/gltf-binary", "glb"], ["model/vnd.usdz+zip", "usdz"],
  ]).get(mime);
  if (!ext || ![project, id].every(value => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value))) {
    throw new Error("media:key");
  }
  return { pending: `pending/${id}`, final: `projects/${project}/${id}.${ext}` };
}
