// Simula únicamente el contrato de lectura que usa la propuesta actual.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const origin = "http://127.0.0.1:4319";
const media = (url) => ({ url });
const images = (count) => Array.from({ length: count }, (_, i) => media(`/image-${i + 1}.svg`));
const model = media("/lit.glb");
const videos = [media("/test.mp4")];
const projects = new Map(Object.entries({
  "solo-modelo": { model },
  "luminoso": { model, images: images(1) },
  "fotos": { images: { data: images(3) } },
  "video": { videos },
  "completo": { model, images: images(2), videos },
  "vacio": { description: "" },
  "texto": { description: "Detalle de montaje: revisar medidas y posición.\n".repeat(12).trim() },
  "galeria": { images: images(30), videos },
  "sin-emision": { model: media("/plain.glb") },
}));

const files = new Map(["lit.glb", "plain.glb", "test.mp4"].map(name => [
  `/${name}`, readFileSync(new URL(name, import.meta.url)),
]));

createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, origin);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  if (pathname === "/api/projects") {
    const slug = searchParams.get("filters[slug][$eq]");
    if (slug === "error") return res.writeHead(503).end();
    const project = projects.get(slug);
    const data = project ? [{
      documentId: `local-${slug}`, slug, name: `Propuesta LU · ${slug}`,
      description: "Letras de fachada en acabado rojo.\nReferencia local para revisión de montaje.",
      ...project,
    }] : [];
    return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data }));
  }
  const image = pathname.match(/^\/image-(\d+)\.svg$/);
  if (image) {
    return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400">
        <rect width="640" height="400" fill="${+image[1] % 2 ? "#19233a" : "#393a4d"}"/>
        <path d="M160 110v180h125m55-180v180h135V110" stroke="#ff4550" stroke-width="28" fill="none"/>
        <text x="35" y="365" font-size="24" fill="white">Vista ${image[1]}</text>
      </svg>`);
  }
  const file = files.get(pathname);
  if (!file) return res.writeHead(404).end();
  res.setHeader("Content-Type", pathname.endsWith(".glb") ? "model/gltf-binary" : "video/mp4");
  res.setHeader("Accept-Ranges", "bytes");
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  if (range) {
    const start = Number(range[1]);
    const end = Math.min(Number(range[2] || file.length - 1), file.length - 1);
    if (start > end) return res.writeHead(416).end();
    res.setHeader("Content-Range", `bytes ${start}-${end}/${file.length}`);
    res.setHeader("Content-Length", end - start + 1);
    return res.writeHead(206).end(file.subarray(start, end + 1));
  }
  res.setHeader("Content-Length", file.length);
  res.end(file);
}).listen(4319, "127.0.0.1", () => console.log(`Fixtures: ${origin}`));
