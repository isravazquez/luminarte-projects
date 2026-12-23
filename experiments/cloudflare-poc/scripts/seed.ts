import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { media, projects, revisions } from "../src/db/schema.ts";
import { local } from "./local.ts";

const cases = [
  ["solo-modelo", "/lit.glb", 0, 0], ["luminoso", "/lit.glb", 1, 0],
  ["fotos", null, 3, 0], ["video", null, 0, 1], ["completo", "/lit.glb", 2, 1],
  ["vacio", null, 0, 0], ["texto", null, 0, 0], ["galeria", null, 30, 1],
  ["sin-emision", "/plain.glb", 0, 0], ["solo-borrador", null, 0, 0],
] as const;
const dates = { createdAt: 1797897600, updatedAt: 1797897600 };

await local(async binding => {
  const db = drizzle(binding);
  for (const [slug, model, images, videos] of cases) {
    const projectId = `local-${slug}`;
    const revisionId = `${slug}-public`;
    const description = slug === "texto"
      ? "Detalle de montaje: revisar medidas y posición.\n".repeat(12).trim()
      : slug === "vacio" ? "" : "Letras de fachada en acabado rojo.\nReferencia local para revisión de montaje.";
    const assets: (typeof media.$inferInsert)[] = [];
    if (model) assets.push({ revisionId, kind: "model", position: 0, key: model });
    for (let i = 0; i < images; i++) {
      assets.push({ revisionId, kind: "image", position: i, key: `/image-${i + 1}.svg` });
    }
    if (videos) assets.push({ revisionId, kind: "video", position: 0, key: "/test.mp4" });
    const versions: (typeof revisions.$inferInsert)[] = [];
    if (slug !== "solo-borrador") {
      versions.push({ id: revisionId, projectId, state: "published", name: `Propuesta LU · ${slug}`, description, ...dates });
    }
    if (slug === "completo" || slug === "solo-borrador") {
      const id = `${slug}-draft`;
      versions.push({ id, projectId, state: "draft", name: "PRIVADO-1B", description: "PRIVADO-1B", ...dates });
      assets.push({ revisionId: id, kind: "image", position: 0, key: "/privado-1b.svg" });
    }
    // Máximo 80 parámetros por INSERT, por debajo de los 100 de D1.
    const inserts = [];
    for (let i = 0; i < assets.length; i += 20) inserts.push(db.insert(media).values(assets.slice(i, i + 20)));
    await db.batch([
      db.delete(revisions).where(eq(revisions.projectId, projectId)),
      db.insert(projects).values({ id: projectId, slug, ...dates }).onConflictDoNothing({ target: projects.id }),
      db.insert(revisions).values(versions),
      ...inserts,
    ]);
  }
  console.log("9 propuestas publicadas y 2 borradores locales");
});
