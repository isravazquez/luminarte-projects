import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { assets } from "../src/db/media-schema.ts";
import { local } from "./local.ts";

// Ejecutar sin escritores. Solo revisa prefijos propios de la PoC.
export async function reconcile(env: Env, before: number, apply: boolean) {
  const db = drizzle(env.DB);
  const orphans: string[] = [];
  const missing: string[] = [];
  for (const [bucket, column, prefix] of [
    [env.MEDIA_PRIVATE, assets.key, "draft-"],
    [env.MEDIA_PUBLIC, assets.publicKey, "published-"],
  ] as const) {
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix, cursor });
      for (const object of page.objects) {
        if (object.uploaded.getTime() > before) continue;
        const ref = await db.select({ id: assets.id }).from(assets).where(eq(column, object.key)).get();
        if (ref) continue;
        orphans.push(object.key);
        if (apply) await bucket.delete(object.key);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    for (const { key } of await db.select({ key: column }).from(assets)) {
      if (key && !await bucket.head(key)) missing.push(key);
    }
  }
  return { orphans, missing };
}

if (import.meta.main) {
  const apply = process.argv.includes("--apply");
  await local(async (_, env) => {
    console.log({ apply, ...await reconcile(env, Date.now() - 86400000, apply) });
  });
}
