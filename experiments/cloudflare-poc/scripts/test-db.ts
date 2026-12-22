import assert from "node:assert/strict";
import { asc, eq, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { published } from "../src/db/public.ts";
import { projects, revisions, media } from "../src/db/schema.ts";
import { local } from "./local.ts";

await local(async binding => {
  const db = drizzle(binding);
  const id = crypto.randomUUID();
  const draft = { id, projectId: id, state: "draft", name: "Primera" } as const;
  const read = () => published(binding, id);
  const remove = () => db.delete(projects).where(eq(projects.id, id));
  const page = (offset: number) => db.select({ slug: projects.slug }).from(projects)
    .orderBy(asc(projects.slug)).limit(4).offset(offset);
  const slugs = [...await page(0), ...await page(4)].map(p => p.slug);
  assert.equal(new Set(slugs).size, 8);
  assert.deepEqual(slugs, [...slugs].sort());
  const matches = await db.select().from(projects).where(like(projects.slug, "%modelo%"));
  assert.deepEqual(matches.map(p => p.slug), ["solo-modelo"]);
  assert.equal(await published(binding, "solo-borrador"), null);
  assert.equal((await published(binding, "galeria"))?.images[29], "/image-30.svg");

  async function rejects(operation: PromiseLike<unknown>, expected: RegExp) {
    await assert.rejects(async () => await operation, (err: Error) => {
      let message = String(err);
      for (let cause = err.cause; cause instanceof Error; cause = cause.cause) message += String(cause);
      assert.match(message, expected);
      return true;
    });
  }
  await db.insert(projects).values({ id, slug: id });
  try {
    await rejects(db.insert(projects).values({ id: "duplicate", slug: id }), /UNIQUE constraint failed: projects.slug/);
    await rejects(db.insert(revisions).values({ ...draft, projectId: "missing" }), /FOREIGN KEY/);
    await db.insert(revisions).values(draft);
    await rejects(db.insert(revisions).values({ ...draft, id: "duplicate" }), /UNIQUE constraint/);
    const asset = { revisionId: id, kind: "video", position: 0, key: "a" } as const;
    await rejects(db.insert(media).values({ ...asset, position: -1 }), /CHECK constraint/);
    await rejects(db.insert(media).values({ ...asset, kind: "model", position: 1 }), /CHECK constraint/);
    await db.insert(media).values([{ ...asset, position: 1, key: "b" }, asset]);
    await rejects(db.insert(media).values(asset), /UNIQUE constraint/);
    assert.equal(await read(), null);
    const change = (state: "draft" | "published") => db.update(revisions)
      .set({ state, updatedAt: sql`unixepoch()` }).where(eq(revisions.id, id));
    await change("published");
    const original = await read();
    assert.equal(original?.name, "Primera");
    assert.deepEqual(original?.videos, ["a", "b"]);
    const next = `${id}-next`;
    await db.insert(revisions).values({ ...draft, id: next });
    const [edited] = await db.update(revisions)
      .set({ name: "Segunda", updatedAt: sql`${revisions.updatedAt} + 1` })
      .where(eq(revisions.id, next)).returning();
    assert.ok(edited.updatedAt > edited.createdAt);
    assert.deepEqual(await read(), original);
    // Si la segunda operación falla, la publicación no debe desaparecer.
    await rejects(db.batch([remove(), db.insert(revisions).values(draft)]), /FOREIGN KEY/);
    assert.deepEqual(await read(), original);
    await db.batch([
      db.delete(revisions).where(eq(revisions.id, id)),
      db.update(revisions).set({ state: "published" }).where(eq(revisions.id, next)),
    ]);
    assert.equal((await read())?.name, "Segunda");
    await db.update(revisions).set({ state: "draft" }).where(eq(revisions.id, next));
    assert.equal(await read(), null);
    await rejects(db.transaction(async () => {}), /transactionSync|BEGIN TRANSACTION|not authorized|SQL transactions/i);
  } finally {
    await remove();
  }
  assert.equal((await db.select().from(projects).where(eq(projects.id, id))).length, 0);
  assert.equal((await db.select().from(revisions).where(eq(revisions.projectId, id))).length, 0);
  assert.equal((await db.select().from(media).where(eq(media.revisionId, id))).length, 0);
  console.log("OK · CRUD, búsqueda, paginación, integridad, publicación, aislamiento, rollback y límites de transaction()");
});
