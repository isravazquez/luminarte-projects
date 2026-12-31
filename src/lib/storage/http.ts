import { z } from "astro/zod";
import type { Actor } from "../db/access";
import { richText } from "../admin/format";
import { commit, reserve } from "./reservations";
import { authorizeParts, cancelTransfers, receive, type Store } from "./transfers";
import { verify } from "./verify";
import { InvalidMedia } from "./inspect";
import { mediaOrigin } from "./sign";
import { maxFiles, maxParts } from "./contracts";

export type MediaBindings = {
  MEDIA_ACCOUNT_ID?: string;
  MEDIA_BUCKET?: R2Bucket; MEDIA_S3_ENDPOINT?: string; MEDIA_BUCKET_NAME?: string;
  MEDIA_ACCESS_ID?: string; MEDIA_ACCESS_SECRET?: string;
};

const id = z.uuid();
const version = z.int().nonnegative();
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["reserve", "commit"]), operation: id, input: z.strictObject({
    action: z.literal("write"), projectId: id, copyFrom: id.optional(),
    name: z.string().trim().min(1).max(160), richText, bloom: z.enum(["auto", "on", "off"]),
    coverSlot: version.nullable(), base: z.strictObject({ lockVersion: version,
      draft: z.strictObject({ revisionId: id, editVersion: version }).nullable() }).nullable(),
    files: z.array(z.strictObject({
      kind: z.enum(["image", "video", "model", "usdz"]), originalName: z.string().min(1).max(255),
      mimeType: z.string().max(64), sizeBytes: z.int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
      sourceId: id.optional(), altText: z.string().max(1024).nullable().optional(),
      keepWithNewModel: z.boolean().optional(),
    })).min(1).max(maxFiles),
  }) }),
  z.strictObject({ action: z.literal("sign"), id, numbers: z.array(z.int().positive()).min(1).max(4) }),
  z.strictObject({ action: z.literal("receive"), id, parts: z.array(z.strictObject({
    partNumber: z.int().positive(), etag: z.string().min(1).max(256),
  })).max(maxParts) }),
  z.strictObject({ action: z.literal("cancel"), operation: id }),
  z.strictObject({ action: z.literal("verify"), id }),
]);

export async function mediaCommand(db: D1Database, actor: Actor, env: MediaBindings, body: unknown) {
  const { MEDIA_BUCKET: bucket, MEDIA_S3_ENDPOINT: endpoint, MEDIA_BUCKET_NAME: name,
    MEDIA_ACCESS_ID: access, MEDIA_ACCESS_SECRET: secret } = env;
  if (!bucket || !endpoint || !name || !access || !secret) return { status: 404 };
  if (!mediaOrigin(env)) return { status: 404 };
  const store: Store = { bucket, signing: { endpoint, bucket: name, access, secret } };
  const parsed = command.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const cmd = parsed.data;
  try {
    switch (cmd.action) {
      case "reserve": {
        const rows = await reserve(db, actor, cmd.operation, cmd.input);
        return { status: 200, data: rows.map(({ id, asset_id, method, status }) => ({ id, assetId: asset_id, method, status })) };
      }
      case "commit": return { status: 200, data: await commit(db, actor, cmd.operation, cmd.input) };
      case "sign": return { status: 200, data: await authorizeParts(db, actor, store, cmd.id, cmd.numbers) };
      case "receive": return { status: 200, data: await receive(db, actor, bucket, cmd.id, cmd.parts) };
      case "cancel": return { status: 200, data: await cancelTransfers(db, actor, bucket, cmd.operation) };
      case "verify": return { status: 200, data: await verify(db, actor, bucket, cmd.id) };
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "media:limit") return { status: 413 };
    if (code === "media:mismatch" || error instanceof InvalidMedia) {
      const transfer = ["media:mismatch", "media:replaced", "media:digest"].includes(code);
      const security = ["media:external", "media:complexity", "media:dimensions"].includes(code);
      const unsupported = ["media:codec", "media:extension", "media:usd-profile", "media:draco",
        "media:container", "media:animation"].includes(code);
      return { status: 422, data: { code: transfer ? "transfer" : security ? "security" :
        unsupported ? "unsupported" : "format" } };
    }
    if (["media:format", "media:intent", "media:parts", "media:model"].includes(code)) return { status: 400 };
    if (["media:conflict", "media:expired", "media:missing"].includes(code)) return { status: 409 };
    throw error;
  }
}
