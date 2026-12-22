import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { auth, origin, privateHeaders } from "../../auth/server";
import { assets } from "../../db/media-schema";
import { projects, revisions } from "../../db/schema";
import { format, matches, validSize } from "../../media/formats";
import { privateCache, publicCache, serve } from "../../media/serve";

const reply = (status: number, message: string) => Response.json({ message }, { status, headers: privateHeaders });
const conflict = () => reply(409, "El recurso cambió o está publicado.");

export const ALL: APIRoute = async ({ request, url }) => {
  const method = request.method;
  const reading = method === "GET" || method === "HEAD";
  if (!reading && (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site")) {
    return reply(403, "Origen no permitido.");
  }
  const session = await auth().api.getSession({ headers: request.headers });
  if (!session) return reply(401, "Inicia sesión.");
  const { role, id: uploadedBy } = session.user;
  const admin = role === "owner" || role === "admin";
  if (!admin && (role !== "employee" || !reading)) return reply(403, "Solo administradores.");

  const db = drizzle(env.DB);
  const id = url.searchParams.get("id");
  const old = id ? await db.select().from(assets).where(eq(assets.id, id)).get() : null;
  if (id && !old) return reply(404, "No existe el recurso.");
  if (reading) {
    if (old) return serve(request, env.MEDIA_PRIVATE, old.key, old);
    return Response.json(await db.select().from(assets).orderBy(assets.projectId, assets.position, assets.id),
      { headers: privateHeaders });
  }

  // El control de versión evita que dos operaciones sobre la misma clave se pisen.
  const unchanged = old && and(eq(assets.id, old.id), eq(assets.key, old.key),
    old.publicKey ? eq(assets.publicKey, old.publicKey) : isNull(assets.publicKey));
  if (old && unchanged) {
    if (method === "POST" && !old.publicKey) {
      const published = await db.select({ id: revisions.id }).from(revisions)
        .where(and(eq(revisions.projectId, old.projectId), eq(revisions.state, "published"))).get();
      if (!published) return reply(409, "Proyecto sin publicación.");
      const object = await env.MEDIA_PRIVATE.get(old.key);
      if (!object) return reply(409, "Falta el original.");
      const publicKey = `published-${crypto.randomUUID()}.${old.key.split(".").pop()}`;
      await env.MEDIA_PUBLIC.put(publicKey, object.body, {
        sha256: old.sha256, httpMetadata: { contentType: old.mime, cacheControl: publicCache },
      });
      const [row] = await db.update(assets).set({ publicKey }).where(unchanged).returning();
      if (!row) {
        await env.MEDIA_PUBLIC.delete(publicKey);
        return conflict();
      }
      return Response.json(row, { headers: privateHeaders });
    }
    if (method === "DELETE") {
      if (Boolean(old.publicKey) !== (url.searchParams.get("action") === "unpublish")) return conflict();
      // Retirar primero la referencia. Si falla R2, el recolector puede reintentar.
      const rows = old.publicKey
        ? await db.update(assets).set({ publicKey: null }).where(unchanged).returning()
        : await db.delete(assets).where(unchanged).returning();
      if (!rows.length) return conflict();
      if (old.publicKey) await env.MEDIA_PUBLIC.delete(old.publicKey);
      else await env.MEDIA_PRIVATE.delete(old.key);
      return reply(200, old.publicKey ? "Retirado de publicación." : "Eliminado.");
    }
    if (old.publicKey) return conflict();
  }
  if (method !== "PUT") return reply(405, "Operación no disponible.");
  const projectId = old?.projectId ?? url.searchParams.get("project") ?? "";
  const originalName = url.searchParams.get("name") ?? "";
  const position = Number(url.searchParams.get("position") ?? old?.position ?? 0);
  const type = format(originalName);
  const size = Number(request.headers.get("content-length"));
  const sha256 = request.headers.get("x-sha256") ?? "";
  if (!request.body || !Number.isSafeInteger(position) || position < 0 || !/^[a-f0-9]{64}$/.test(sha256)
      || originalName.length > 255 || /[\\/\x00-\x1f]/.test(originalName)) return reply(400, "Metadatos inválidos.");
  if (!type || type.mime !== request.headers.get("content-type")) return reply(415, "Formato no admitido.");
  if (!validSize(size, type.limit)) return reply(413, "Tamaño fuera del límite.");
  if (!await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get()) {
    return reply(404, "Proyecto inexistente.");
  }
  const duplicate = and(eq(assets.projectId, projectId), eq(assets.sha256, sha256));
  if (await db.select({ id: assets.id }).from(assets).where(duplicate).get()) return reply(409, "Contenido duplicado.");
  const key = `draft-${crypto.randomUUID()}.${type.extensions[0]}`;
  try {
    await env.MEDIA_PRIVATE.put(key, request.body, {
      sha256, httpMetadata: { contentType: type.mime, cacheControl: privateCache },
    });
  } catch (error) {
    if (/checksum|digest|sha-?256/i.test(String(error))) return reply(422, "SHA-256 incorrecto.");
    throw error;
  }
  const head = await env.MEDIA_PRIVATE.get(key, { range: { offset: 0, length: Math.min(size, 512) } });
  if (!head || head.size !== size || !matches(type.mime, await head.arrayBuffer(), size)) {
    await env.MEDIA_PRIVATE.delete(key);
    return reply(415, "Contenido incompatible con el formato.");
  }
  const data = { projectId, key, originalName, mime: type.mime, size, sha256, position, uploadedBy };
  // Si el resultado de D1 es incierto, no borrar a ciegas: reconciliar fuera de línea.
  const [row] = old && unchanged
    ? await db.update(assets).set(data).where(unchanged).returning()
    : await db.insert(assets).values({ ...data, id: crypto.randomUUID() }).onConflictDoNothing().returning();
  if (!row) {
    await env.MEDIA_PRIVATE.delete(key);
    return conflict();
  }
  if (old) await env.MEDIA_PRIVATE.delete(old.key);
  return Response.json(row, { status: old ? 200 : 201, headers: privateHeaders });
};
