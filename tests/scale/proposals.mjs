import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { readStrapiProposal } from "../../src/lib/content/strapi.ts";
import { publishedQuery, readPublishedProposal } from "../../src/lib/content/d1.ts";
import { editProject } from "../../src/lib/db/editorial.ts";

const origin = "http://127.0.0.1:4319";

// Identidad reproducible para comparar el orden y la portada, sin publicar rutas del servidor auxiliar.
export function fixtureId(slug, filename) {
  const hex = createHash("sha256").update(`${slug}/${filename}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// Los SVG del servidor de referencia no son medios admitidos. Usar el PNG sintético
// de 7D con un índice de vista para que las 30 fotos heredadas tengan digest propio.
function binary(kind, filename, position) {
  if (kind !== "image") return readFileSync(`tests/fixtures/baseline/${filename}`);
  const png = readFileSync("tests/fixtures/media-7d/red.png");
  const data = Buffer.from(`tEXtVista\0${position + 1}`);
  const chunk = Buffer.alloc(data.length + 8);
  chunk.writeUInt32BE(data.length - 4);
  data.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(data), data.length + 4);
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
}

export async function fixtures(db, actor, bucket) {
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
        const filename = new URL(url).pathname.slice(1);
        const assetId = fixtureId(slug, filename);
        const key = `fixtures/${projectId}/${assetId}`;
        const bytes = binary(kind, filename, position);
        const hash = createHash("sha256").update(bytes).digest("hex");
        if (bucket) await bucket.put(key, bytes, { sha256: hash, httpMetadata: { contentType: mime } });
        await db.prepare(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,
          mime_type,size_bytes,sha256,status,uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,'ready',?)`)
          .bind(assetId, projectId, kind, key, assetId, filename.replace(/\.svg$/, ".png"),
            mime, bytes.length, hash, actor.userId).run();
        media.push({ assetId, kind, position, altText: null });
        const projected = `${origin}/media/live/${slug}/${assetId}.${{ image: "png", video: "mp4", model: "glb" }[kind]}`;
        if (kind === "model") expected.model = projected;
        else files[position] = projected;
      }
    }
    // Reproducir el estado heredado de 0004 sin excepciones en el servicio de escritura.
    if (slug === "galeria") await db.batch(media.map(file => db.prepare(`INSERT INTO
      revision_assets(revision_id,project_id,asset_id,kind,position) VALUES (?,?,?,?,?)`)
      .bind(start.revisionId, projectId, file.assetId, file.kind, file.position)));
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
