import type { Proposal } from "./types";

// Adaptador temporal para el servidor sintético de tests/fixtures/baseline.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unwrap(value: unknown): unknown {
  return isRecord(value) && "data" in value ? value.data : value;
}

function mediaUrl(value: unknown, origin: string): string | null {
  const item = unwrap(value);
  if (!isRecord(item)) return null;
  const url = item.url ?? (isRecord(item.attributes) ? item.attributes.url : null);
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const resolved = new URL(url, origin);
    return resolved.protocol === "http:" || resolved.protocol === "https:" ? resolved.href : null;
  } catch {
    return null;
  }
}

function gallery(value: unknown, origin: string): string[] {
  const data = unwrap(value);
  const urls: string[] = [];
  for (const item of Array.isArray(data) ? data : [data]) {
    const url = mediaUrl(item, origin);
    if (url) urls.push(url);
  }
  return urls;
}

export async function readStrapiProposal(origin: string, slug: string): Promise<Proposal | null> {
  if (origin !== "http://127.0.0.1:4319") throw new Error("Origen de pruebas local no válido");
  const url = new URL("/api/projects", origin);
  url.searchParams.set("filters[slug][$eq]", slug);
  url.searchParams.set("populate", "*");
  const response = await fetch(url, { headers: { Accept: "application/json" }, redirect: "manual" });
  if (!response.ok) throw new Error(`Error HTTP ${response.status} al leer la propuesta`);

  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.data)) throw new Error("Respuesta de contenido inválida");
  if (!payload.data.length) return null;
  const item: unknown = payload.data[0];
  if (payload.data.length !== 1 || !isRecord(item) || item.slug !== slug) {
    throw new Error("La respuesta no identifica una única propuesta solicitada");
  }

  return {
    slug,
    name: typeof item.name === "string" ? item.name : null,
    description: typeof item.description === "string" ? item.description : null,
    model: mediaUrl(item.model, origin),
    images: gallery(item.images, origin),
    videos: gallery(item.videos, origin),
  };
}
