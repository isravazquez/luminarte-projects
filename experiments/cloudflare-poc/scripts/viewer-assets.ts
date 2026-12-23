import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { assets } from "../src/db/media-schema.ts";
import { media, revisions } from "../src/db/schema.ts";
import { privateCache, publicCache } from "../src/media/serve.ts";
import { local } from "./local.ts";

// Solo vincular los fixtures publicados de la Fase 0; nunca tocar el borrador.
await local(async (binding, env) => {
  const db = drizzle(binding);
  const fixtures = await db.select({ projectId: revisions.projectId, revisionId: media.revisionId,
    kind: media.kind, key: media.key, position: media.position }).from(media)
    .innerJoin(revisions, eq(revisions.id, media.revisionId))
    .where(eq(revisions.state, "published"));
  for (const item of fixtures) {
    if (!item.projectId.startsWith("local-") || item.kind === "image") continue;
    const originalName = item.kind === "video" ? "test.mp4" :
      item.projectId === "local-sin-emision" ? "plain.glb" : "lit.glb";
    const bytes = readFileSync(`../../tests/fixtures/baseline/${originalName}`);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const existing = await db.select().from(assets)
      .where(and(eq(assets.projectId, item.projectId), eq(assets.sha256, sha256))).get();
    if (item.key !== `/${originalName}` && item.key !== `/media/${existing?.publicKey}`) continue;
    if (existing && (!existing.publicKey || existing.originalName !== originalName)) {
      throw new Error(`No se publicará un archivo privado preexistente de ${item.projectId}`);
    }
    const mime = item.kind === "video" ? "video/mp4" : "model/gltf-binary";
    const ext = originalName.split(".")[1];
    const key = existing?.key ?? `draft-${randomUUID()}.${ext}`;
    const publicKey = existing?.publicKey ?? `published-${randomUUID()}.${ext}`;
    for (const [bucket, name, cacheControl] of [
      [env.MEDIA_PRIVATE, key, privateCache], [env.MEDIA_PUBLIC, publicKey, publicCache],
    ] as const) {
      await bucket.put(name, bytes, { sha256, httpMetadata: { contentType: mime, cacheControl } });
    }
    await db.batch([
      db.insert(assets).values({
        id: existing?.id ?? randomUUID(), projectId: item.projectId, originalName, key, publicKey,
        mime, size: bytes.length, sha256, position: item.position, uploadedBy: "synthetic-owner",
      }).onConflictDoNothing({ target: assets.id }),
      db.update(media).set({ key: `/media/${publicKey}` }).where(and(
        eq(media.revisionId, item.revisionId), eq(media.kind, item.kind), eq(media.position, item.position),
      )),
    ]);
    console.log(item.projectId, originalName, bytes.length);
  }
});
