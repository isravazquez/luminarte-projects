import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

export const operators = [randomUUID(), randomUUID()];
export const usdz = process.argv.includes("--usdz");
export const slug = i => `fachada-local-${String(i).padStart(5, "0")}`;
const description = "Letras de aluminio con frente de acrílico, iluminación interior y montaje sobre fachada. ".repeat(3);
const formatted = JSON.stringify({ version: 1, lines: [{ bullet: true,
  runs: [0, 1, 2].map(i => ({ text: description.slice(i * description.length / 3, (i + 1) * description.length / 3),
    bold: i === 0, italic: i === 1 })) }] });

// Solo para la carga histórica. Ejecuta las transiciones de 3B con triggers e índices activos.
export async function seed(db, start, end, rich = false, legacy = false) {
  assert.ok(!legacy || !usdz);
  if (!start) {
    for (const [i, id] of operators.entries()) {
      await db.prepare("INSERT INTO user(id,name,email,status,role) VALUES (?,?,?,'active',?)")
        .bind(id, `Operador ${i}`, `test${i}@example.invalid`, i ? "employee" : "admin").run();
    }
  }
  for (let base = start; base < end; base += 100) {
    const batch = [];
    const insert = (table, columns, rows) => {
      const fields = columns.split(",").map((_, i) => `value->>${i}`);
      batch.push(db.prepare(`INSERT INTO ${table}(${columns}) SELECT ${fields} FROM json_each(?)`)
        .bind(JSON.stringify(rows)));
    };
    const projects = [], assets = [], events = [], archives = [];
    const rounds = Array.from({ length: 4 }, () => ({ revisions: [], links: [], ids: [] }));
    for (let i = base + 1; i <= base + 100; i++) {
      const p = randomUUID(), user = operators[i % 2];
      const time = 1700000000 + Math.floor(i / 3) * 3600;
      const archive = i % 10 === 0, reopen = i % 20 >= 11;
      projects.push([p, slug(i), 11 + Number(archive) + 2 * Number(reopen), user, user, time, time + 900]);
      events.push([p, null, user, "project_created", time]);
      const files = Array.from({ length: usdz ? 11 : 10 }, (_, k) => {
        const id = randomUUID();
        const [kind, ext, mime] = k === 10 ? ["usdz", "usdz", "model/vnd.usdz+zip"] :
          k === 0 ? ["model", "glb", "model/gltf-binary"] :
          k === 1 ? ["video", "mp4", "video/mp4"] : ["image", "webp", "image/webp"];
        assets.push([id, p, kind, `projects/${p}/${kind}s/${id}.${ext}`, `media/${id}.${ext}`,
          `fachada-${i}-${k}.${ext}`, mime, k < 2 ? 12000000 : 550000,
          createHash("sha256").update(id).digest("hex"), "ready", user, time, time]);
        return [id, kind];
      });
      for (const [j, round] of rounds.entries()) {
        const id = randomUUID(), date = time + j * 200;
        round.ids.push(id);
        round.revisions.push([id, p, j + 1, `Letras luminosas · ${slug(i)} · ${j + 1}`, description,
          1, user, user, date, date + 60]);
        for (let k = 0; k < 8; k++) {
          const [file, kind] = files[k < 2 ? k : 2 + (k - 2 + j) % 8];
          round.links.push([id, p, file, kind, Math.max(0, k - 2), k < 2 ? null : `Vista de fachada ${k - 1}`]);
        }
        if (usdz) round.links.push([id, p, files[10][0], "usdz", 0, null, files[0][0]]);
        events.push([p, id, user, "draft_created", date], [p, id, user, "published", date + 120]);
      }
      if (archive || reopen) events.push([p, null, operators[0], "archived", time + 850]);
      if (reopen) events.push([p, null, operators[0], "unarchived", time + 900]);
      if (archive) archives.push(p);
    }
    insert("projects", "id,slug,lock_version,created_by,updated_by,created_at,updated_at", projects);
    insert("assets", "id,project_id,kind,storage_key,public_key,original_name,mime_type,size_bytes,sha256,status,uploaded_by,created_at,updated_at", assets);
    for (const [j, round] of rounds.entries()) {
      insert("project_revisions", "id,project_id,revision_number,name,description,edit_version,created_by,updated_by,created_at,updated_at", round.revisions);
      const columns = "revision_id,project_id,asset_id,kind,position,alt_text";
      insert("revision_assets", legacy ? columns : `${columns},model_asset_id`, round.links);
      if (rich) {
        insert("revision_options", "revision_id,rich_text,cover_id,bloom",
          round.ids.map((id, i) => [id, formatted, round.links[i * (usdz ? 9 : 8) + 3][2], j % 2 ? "off" : "on"]));
      }
      const update = set => batch.push(db.prepare(`UPDATE project_revisions SET ${set}
        WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(round.ids)));
      update("state='published',published_by=created_by,published_at=created_at+120");
      if (j < 3) update("state='historical'");
    }
    insert("project_events", "project_id,revision_id,user_id,action,created_at", events);
    batch.push(db.prepare(`UPDATE projects SET archived_at=created_at+850
      WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(archives)));
    await db.batch(batch);
  }
  for (const [table, multiplier] of Object.entries({
    projects: 1, assets: usdz ? 11 : 10, project_revisions: 4, revision_assets: usdz ? 36 : 32, project_events: 10, revision_options: rich ? 4 : 0,
  })) {
    assert.equal(await db.prepare(`SELECT count(*) AS n FROM ${table}`).first("n"), end * multiplier);
  }
  assert.equal(await db.prepare("SELECT count(*) AS n FROM project_revisions WHERE state='published'").first("n"), end);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM projects WHERE archived_at IS NOT NULL").first("n"), end / 10);
}
