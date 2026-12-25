import assert from "node:assert/strict";
import { editProject, EditorialError } from "../../src/lib/db/editorial.ts";
import { slug } from "./seed.mjs";

// Dos paneles editando en paralelo; las tres revisiones de origen ya están publicadas.
export async function operators(db) {
  const users = (await db.prepare("SELECT id FROM user ORDER BY name").all()).results;
  const drafts = [];
  for (const i of [302, 303, 304]) {
    const { id, lock_version } = await db.prepare("SELECT id,lock_version FROM projects WHERE slug=?")
      .bind(slug(i)).first();
    const version = await editProject(db, users[0].id, { action: "draft", projectId: id, lockVersion: lock_version });
    const media = (await db.prepare(`SELECT asset_id AS assetId,kind,position,alt_text AS altText
      FROM revision_assets WHERE revision_id=?`).bind(version.revisionId).all()).results;
    assert.equal(media.length, 8);
    drafts.push({ projectId: id, ...version, media });
  }
  const save = (draft, index) => editProject(db, users[index].id, {
    ...draft, action: "save", name: `Operador ${index}`, description: "Edición concurrente",
  });
  const separate = await Promise.all([save(drafts[0], 0), save(drafts[1], 1)]);
  assert.ok(separate.every(v => v.editVersion === 1));
  const race = await Promise.allSettled([save(drafts[2], 0), save(drafts[2], 1)]);
  const winner = race.findIndex(r => r.status === "fulfilled");
  assert.ok(winner >= 0);
  assert.ok(race[1 - winner].reason instanceof EditorialError);
  assert.equal(race[1 - winner].reason.code, "conflict");
  const row = await db.prepare(`SELECT name,updated_by,edit_version FROM project_revisions WHERE id=?`)
    .bind(drafts[2].revisionId).first();
  assert.deepEqual(row, { name: `Operador ${winner}`, updated_by: users[winner].id, edit_version: 1 });
  console.log("OK · dos operadores: dos proyectos guardados y un conflicto en el compartido");
}
