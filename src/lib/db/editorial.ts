import type { events } from "./schema/projects.ts";
import type { revisionAssets } from "./schema/assets.ts";

type Media = Pick<typeof revisionAssets.$inferSelect, "assetId" | "kind" | "position" | "altText">;
type Draft = { revisionId: string; editVersion: number };
type Change = { lockVersion: number } & (
  | ({ action: "save"; name: string; description: string; media: readonly Media[]; slug?: string } & Draft)
  | ({ action: "publish" | "discard" } & Draft)
  | { action: "draft" | "archive" | "unarchive" }
  | { action: "restore" | "unpublish"; revisionId: string }
);
export type EditorialCommand = { projectId: string } & (
  | { action: "create"; slug: string }
  | Change
);

const messages = {
  conflict: "El proyecto cambió o la operación ya se aplicó. Conserva tus cambios y compara la versión actual antes de continuar.",
  archived: "El proyecto está archivado. Conserva tus cambios y solicita su restauración antes de editar.",
  draft: "Ya existe un borrador. Revísalo antes de recuperar otra versión. No se ha sustituido.",
  access: "Tu cuenta no tiene permiso para esta operación.",
  slug: "El enlace ya está en uso o no es válido. Elige otro antes de guardar.",
  permanent: "El enlace no puede cambiar después de la primera publicación.",
  media: "Revisa los archivos, su preparación y su orden. Se conserva la versión anterior.",
  name: "Escribe un nombre para publicar. El borrador sigue disponible.",
  unknown: "No se pudo confirmar la operación. Conserva tus cambios y comprueba la versión actual antes de reintentar.",
};

export class EditorialError extends Error {
  readonly code: keyof typeof messages;
  constructor(code: keyof typeof messages, cause: unknown) {
    super(messages[code], { cause });
    this.code = code;
  }
}

function failure(error: unknown) {
  const text = String(error);
  for (const code of ["conflict", "archived", "draft", "access"] as const) {
    if (text.includes(`editorial:${code}`)) return new EditorialError(code, error);
  }
  if (/permanent slug/.test(text)) return new EditorialError("permanent", error);
  if (/projects\.slug|slug_format/.test(text)) return new EditorialError("slug", error);
  if (/revision_publication/.test(text)) return new EditorialError("name", error);
  if (/missing public key|ready asset|revision_assets|media_position/.test(text)) {
    return new EditorialError("media", error);
  }
  return new EditorialError("unknown", error);
}

// actorId procede del servidor. El formulario conserva su copia hasta recibir confirmación.
export async function editProject(db: D1Database, actorId: string, command: EditorialCommand) {
  const { projectId, action } = command;
  const batch: D1PreparedStatement[] = [];
  const add = (sql: string, ...args: (string | number | null)[]) =>
    batch.push(db.prepare(sql).bind(...args));
  const event = (name: typeof events.$inferSelect.action, revisionId: string | null = null) =>
    add(`INSERT INTO project_events(project_id,revision_id,user_id,action) VALUES (?,?,?,?)`,
      projectId, revisionId, actorId, name);
  const admin = ["restore", "archive", "unarchive", "unpublish"].includes(action);
  add(`INSERT INTO editorial_guard SELECT 'access' WHERE NOT EXISTS
    (SELECT 1 FROM user WHERE id=? AND status='active' AND (?=0 OR role='admin'))`,
    actorId, Number(admin));

  if (action === "create") {
    add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE EXISTS (SELECT 1 FROM projects WHERE id=?)`, projectId);
    add(`INSERT INTO projects(id,slug,created_by,updated_by) VALUES (?,?,?,?)`,
      projectId, command.slug, actorId, actorId);
    event("project_created");
  } else {
    if (action !== "unarchive" && action !== "unpublish") {
      add(`INSERT INTO editorial_guard SELECT 'archived' FROM projects WHERE id=? AND archived_at IS NOT NULL`, projectId);
    }
    add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
      (SELECT 1 FROM projects WHERE id=? AND lock_version=? AND (?=0 OR archived_at IS NOT NULL))`,
      projectId, command.lockVersion, Number(action === "unarchive"));
    if (action === "save" || action === "publish" || action === "discard") {
      add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
        (SELECT 1 FROM project_revisions WHERE project_id=? AND id=? AND state='draft' AND edit_version=?)`,
        projectId, command.revisionId, command.editVersion);
    }
    // También invalida un archivado preparado antes del último guardado.
    add(`UPDATE projects SET lock_version=lock_version+1, updated_by=?, updated_at=unixepoch(),
      archived_at=CASE ? WHEN 'archive' THEN unixepoch() WHEN 'unarchive' THEN NULL ELSE archived_at END,
      slug=coalesce(?,slug) WHERE id=?`,
      actorId, action, action === "save" ? command.slug ?? null : null, projectId);
  }

  if (action === "create" || action === "draft" || action === "restore") {
    const id = crypto.randomUUID();
    add(`INSERT INTO editorial_guard SELECT 'draft' FROM project_revisions WHERE project_id=? AND state='draft'`, projectId);
    const source = action === "restore" ? command.revisionId : null;
    if (action === "restore") {
      add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
        (SELECT 1 FROM project_revisions WHERE project_id=? AND id=? AND state='historical')`, projectId, source);
    }
    // Un borrador normal parte de la publicación vigente o de contenido vacío.
    add(`INSERT INTO project_revisions(id,project_id,revision_number,name,description,created_by,updated_by)
      SELECT ?,p.id,(SELECT coalesce(max(revision_number),0)+1 FROM project_revisions WHERE project_id=p.id),
        coalesce(r.name,''),coalesce(r.description,''),?,?
      FROM projects p LEFT JOIN project_revisions r ON r.project_id=p.id
        AND ((? IS NULL AND r.state='published') OR r.id=?)
      WHERE p.id=?`, id, actorId, actorId, source, source, projectId);
    add(`INSERT INTO revision_assets(revision_id,project_id,asset_id,kind,position,alt_text)
      SELECT ?,r.project_id,a.asset_id,a.kind,a.position,a.alt_text
      FROM project_revisions r JOIN revision_assets a ON a.revision_id=r.id
      WHERE r.project_id=? AND ((? IS NULL AND r.state='published') OR r.id=?)`,
      id, projectId, source, source);
    event(action === "restore" ? "revision_restored" : "draft_created", id);
  } else if (action === "save") {
    // Solo una lista vacía explícita permite quitar toda la galería.
    if (!Array.isArray(command.media)) throw new EditorialError("media", null);
    add(`UPDATE project_revisions SET name=?,description=?,edit_version=edit_version+1,
      updated_by=?,updated_at=unixepoch() WHERE id=?`,
      command.name, command.description, actorId, command.revisionId);
    add("DELETE FROM revision_assets WHERE revision_id=?", command.revisionId);
    // Un parámetro para toda la galería, sin una sentencia por elemento.
    add(`INSERT INTO revision_assets(revision_id,project_id,asset_id,kind,position,alt_text)
      SELECT ?,?,value->>'$.assetId',value->>'$.kind',value->>'$.position',value->>'$.altText'
      FROM json_each(?)`, command.revisionId, projectId, JSON.stringify(command.media));
  } else if (action === "publish" || action === "unpublish") {
    if (action === "unpublish") {
      add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
        (SELECT 1 FROM project_revisions WHERE project_id=? AND id=? AND state='published')`,
        projectId, command.revisionId);
    }
    add(`UPDATE project_revisions SET state='historical' WHERE project_id=? AND state='published'`, projectId);
    if (action === "publish") {
      add(`UPDATE project_revisions SET state='published',published_by=?,published_at=unixepoch() WHERE id=?`,
        actorId, command.revisionId);
    }
    event(action === "publish" ? "published" : "unpublished", command.revisionId);
  } else if (action === "discard") {
    add("DELETE FROM revision_assets WHERE revision_id=?", command.revisionId);
    add("UPDATE project_events SET revision_id=NULL WHERE project_id=? AND revision_id=?", projectId, command.revisionId);
    add("DELETE FROM project_revisions WHERE id=?", command.revisionId);
    event("draft_discarded");
  } else if (action === "archive" || action === "unarchive") {
    event(action === "archive" ? "archived" : "unarchived");
  } else {
    throw new TypeError("Operación editorial desconocida");
  }

  add(`SELECT p.lock_version AS lockVersion,r.id AS revisionId,r.edit_version AS editVersion
    FROM projects p LEFT JOIN project_revisions r ON r.project_id=p.id AND r.state='draft' WHERE p.id=?`, projectId);
  try {
    const results = await db.batch<{ lockVersion: number; revisionId: string | null; editVersion: number | null }>(batch);
    return results[results.length - 1].results[0];
  } catch (error) {
    throw failure(error);
  }
}
