import assert from "node:assert/strict";
import test from "node:test";
import { readStrapiProposal } from "../src/lib/content/strapi.ts";
import { mediaPath } from "../src/lib/storage/delivery.ts";

const origin = "http://127.0.0.1:4319";

test("medios del mismo origen sin aceptar rutas ni claves de almacenamiento", () => {
  const id = crypto.randomUUID();
  assert.equal(mediaPath("live", "fachada", id, "model/gltf-binary"), `/media/live/fachada/${id}.glb`);
  assert.equal(mediaPath("live", "fachada", id, "text/html"), null);
  for (const key of ["", "../a", "/x", "//other.invalid", "https://other.invalid", "a\\b",
    "a/./b", "a/%2e%2e/b", "a?x", "x#y", "data:,x"]) assert.equal(mediaPath("live", key, id, "image/png"), null);
});

test("una lectura por slug, medios planos y anidados, sin campos internos", async (t) => {
  const slug = "fachada & luz";
  const request = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, "/api/projects");
    assert.equal(url.searchParams.get("filters[slug][$eq]"), slug);
    assert.equal(url.searchParams.get("populate"), "*");
    assert.equal(options.redirect, "manual");
    return Response.json({ data: [{
      slug, documentId: "interno", name: "Fachada", description: "A\nB",
      model: { data: { attributes: { url: "/modelo.glb" } } },
      images: { data: [{ url: "/dos.jpg" }, null, { url: "data:,x" },
        { attributes: { url: "/uno.jpg" } }, { url: "http://[" }] },
      videos: { url: `${origin}/video.mp4` },
    }] });
  });
  assert.deepEqual(await readStrapiProposal(origin, slug), {
    slug, name: "Fachada", description: "A\nB", model: `${origin}/modelo.glb`,
    images: [`${origin}/dos.jpg`, `${origin}/uno.jpg`], videos: [`${origin}/video.mp4`],
  });
  assert.equal(request.mock.callCount(), 1);
});

test("distingue una propuesta sin medios de una publicación inexistente", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ data: [] }));
  assert.equal(await readStrapiProposal(origin, "ausente"), null);
  request.mock.mockImplementation(async () => Response.json({ data: [{ slug: "vacia", model: { data: null } }] }));
  assert.deepEqual(await readStrapiProposal(origin, "vacia"), {
    slug: "vacia", name: null, description: null, model: null, images: [], videos: [],
  });
});

test("no presenta otra propuesta ni convierte respuestas erróneas en ausencia", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  await assert.rejects(readStrapiProposal("https://externo.invalid", "a"), /Origen/);
  assert.equal(request.mock.callCount(), 0);
  await assert.rejects(readStrapiProposal(origin, "a"), /503/);
  for (const data of [null, [{ slug: "b" }], [{ slug: "a" }, { slug: "a" }]]) {
    request.mock.mockImplementation(async () => Response.json({ data }));
    await assert.rejects(readStrapiProposal(origin, "a"), /Respuesta|única/);
  }
});
