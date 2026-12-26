import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readStrapiProposal } from "../../src/lib/content/strapi.ts";
import { publishedQuery, readPublishedProposal } from "../../src/lib/content/d1.ts";
import { editProject } from "../../src/lib/db/editorial.ts";

const origin = "http://127.0.0.1:4319";

export async function fixtures(db, actor) {
  const slugs = ["solo-modelo", "luminoso", "fotos", "video", "completo", "vacio", "texto", "galeria", "sin-emision"];
  const reads = {};
  for (const slug of slugs) {
    const expected = await readStrapiProposal(origin, slug);
    assert.ok(expected);
    const projectId = randomUUID();
    const edit = command => editProject(db, actor, { projectId, ...command });
    const start = await edit({ action: "create", slug });
    const media = [];
    for (const [kind, files, mime] of [
      ["model", expected.model ? [expected.model] : [], "model/gltf-binary"],
      ["image", expected.images, "image/png"], ["video", expected.videos, "video/mp4"],
    ]) {
      for (const [position, url] of files.entries()) {
        const assetId = randomUUID();
        const filename = new URL(url).pathname.slice(1);
        // SVG de prueba: solo alias de presentación, sin importar binarios ni habilitar SVG en D1.
        const key = `fixtures/${projectId}/${filename}`;
        await db.prepare(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,
          mime_type,size_bytes,sha256,status,uploaded_by) VALUES (?,?,?,?,?,?,?,100,?,'ready',?)`)
          .bind(assetId, projectId, kind, assetId, key, filename.replace(/\.svg$/, ".png"),
            mime, createHash("sha256").update(key).digest("hex"), actor.userId).run();
        media.push({ assetId, kind, position, altText: null });
      }
    }
    const saved = await edit({ ...start, action: "save", name: expected.name, description: expected.description, media });
    const get = () => readPublishedProposal(db, slug, origin);
    assert.equal(await get(), null);
    const live = await edit({ ...saved, action: "publish" });
    const draft = await edit({ ...live, action: "draft" });
    await edit({ ...draft, action: "save", name: "Privado", description: "", media: [] });
    assert.deepEqual(await get(), expected);
    const { sql, params } = publishedQuery(db, slug).toSQL();
    reads[slug] = (await db.prepare(sql).bind(...params).all()).meta.rows_read;
  }
  return reads;
}
