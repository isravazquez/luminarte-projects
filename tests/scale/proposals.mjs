import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readStrapiProposal } from "../../src/lib/content/strapi.ts";
import { editProject } from "../../src/lib/db/editorial.ts";

const origin = "http://127.0.0.1:4319";
export const publicSql = `SELECT p.slug,r.name,r.description,a.kind,a.public_key
  FROM projects p JOIN project_revisions r ON r.project_id=p.id AND r.state='published'
  LEFT JOIN revision_assets m ON m.revision_id=r.id
  LEFT JOIN assets a ON a.id=m.asset_id
  WHERE p.slug=? ORDER BY m.kind,m.position`;

/** @returns {import("../../src/lib/content/types").Proposal | null} */
export function proposal(rows) {
  if (!rows.length) return null;
  const { slug, name, description } = rows[0];
  const urls = kind => rows.filter(r => r.kind === kind).map(r => {
    // Las claves sintéticas llevan un prefijo único por proyecto; el servidor comparte archivos.
    const key = r.public_key.replace(/^fixtures\/[^/]+\//, "");
    return new URL(key, origin).href;
  });
  return { slug, name, description, model: urls("model")[0] ?? null, images: urls("image"), videos: urls("video") };
}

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
    const get = () => db.prepare(publicSql).bind(slug).all();
    assert.equal(proposal((await get()).results), null);
    const live = await edit({ ...saved, action: "publish" });
    const draft = await edit({ ...live, action: "draft" });
    await edit({ ...draft, action: "save", name: "Privado", description: "", media: [] });
    const result = await get();
    assert.deepEqual(proposal(result.results), expected);
    reads[slug] = result.meta.rows_read;
  }
  return reads;
}
