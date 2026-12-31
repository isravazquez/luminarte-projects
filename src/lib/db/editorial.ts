import type { events } from "./schema/projects.ts";
import type { revisionAssets } from "./schema/assets.ts";
import { requireAccess, type Actor } from "./access.ts";
import { limits, maxBytes } from "../storage/contracts.ts";
import { plainText, projectSlug, type Description, type Version } from "../admin/document.ts";

type Media = Pick<typeof revisionAssets.$inferSelect, "assetId" | "kind" | "position" | "altText"> &
  { modelAssetId?: string | null; keepWithNewModel?: boolean };
type Draft = { revisionId: string; editVersion: number };
type Write = {
  action: "write"; base: Version | null; name: string; richText: { version: 1; lines: Description };
  media: readonly Media[]; coverId: string | null; bloom: "auto" | "on" | "off"; copyFrom?: string;
};
type Change = { lockVersion: number } & (
  | ({ action: "save"; name: string; description: string; media: readonly Media[]; slug?: string } & Draft)
  | ({ action: "publish" | "discard" } & Draft)
  | { action: "draft" | "archive" | "unarchive" }
  | { action: "restore" | "unpublish"; revisionId: string }
);
export type EditorialCommand = { projectId: string } & (
  | Write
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
  name: "Escribe un nombre para el proyecto.",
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
  if (/missing public key|ready asset|revision_assets|media_position|media_pair|invalid USDZ|invalid revision options/.test(text)) {
    return new EditorialError("media", error);
  }
  return new EditorialError("unknown", error);
}

export async function editProject(db: D1Database, actor: Actor, input: EditorialCommand,
  prepared?: { operation: string; intent: string; copyFrom?: string }) {
  const write = input.action === "write" ? input : null;
  const autoSlug = write && projectSlug(write.name, write.projectId);
  // Un solo lote: alta, primer borrador de una publicación o edición optimista.
  const command: Exclude<EditorialCommand, Write> = input.action !== "write" ? input :
    !input.base ? { action: "create", projectId: input.projectId, slug: autoSlug! } :
    !input.base.draft ? { action: "draft", projectId: input.projectId, lockVersion: input.base.lockVersion } :
    { action: "save", projectId: input.projectId, lockVersion: input.base.lockVersion, ...input.base.draft,
      name: input.name, description: plainText(input.richText.lines), media: input.media };
  if ((write && !write.name.trim()) || (command.action === "save" && !command.name.trim())) {
    throw new EditorialError("name", null);
  }
  const actorId = actor.userId;
  const { projectId, action } = command;
  const batch: D1PreparedStatement[] = [];
  const add = (sql: string, ...args: (string | number | null)[]) =>
    batch.push(db.prepare(sql).bind(...args));
  const event = (name: typeof events.$inferSelect.action, revisionId: string | null = null) =>
    add(`INSERT INTO project_events(project_id,revision_id,user_id,action) VALUES (?,?,?,?)`,
      projectId, revisionId, actorId, name);
  // Solo el último evento de despublicación puede originar este borrador.
  // En el archivo se espera a la restauración para poder escribir asociaciones.
  function preserveUnpublished() {
    const id = crypto.randomUUID();
    const source = `SELECT revision_id FROM (
      SELECT action,revision_id FROM project_events WHERE project_id=? ORDER BY created_at DESC,id DESC LIMIT 1
    ) WHERE action='unpublished'`;
    add(`INSERT INTO project_revisions(id,project_id,revision_number,name,description,created_by,updated_by)
      SELECT ?,p.id,(SELECT max(revision_number)+1 FROM project_revisions WHERE project_id=p.id),
        r.name,r.description,?,?
      FROM projects p JOIN project_revisions r ON r.project_id=p.id AND r.id=(${source})
      WHERE p.id=? AND p.archived_at IS NULL AND r.state='historical'
        AND NOT EXISTS (SELECT 1 FROM project_revisions WHERE project_id=p.id AND state='draft')`,
      id, actorId, actorId, projectId, projectId);
    add(`INSERT INTO revision_assets(revision_id,project_id,asset_id,kind,position,alt_text,model_asset_id)
      SELECT ?,project_id,asset_id,kind,position,alt_text,model_asset_id FROM revision_assets
      WHERE revision_id=(${source}) AND EXISTS (SELECT 1 FROM project_revisions WHERE id=?)
      ORDER BY kind='usdz'`,
      id, projectId, id);
    add(`INSERT INTO revision_options(revision_id,rich_text,cover_id,bloom)
      SELECT ?,rich_text,cover_id,bloom FROM revision_options
      WHERE revision_id=(${source}) AND EXISTS (SELECT 1 FROM project_revisions WHERE id=?)`,
      id, projectId, id);
    // Un trigger que omita una parte de la copia también debe revertir el lote.
    add(`INSERT INTO editorial_guard SELECT 'conflict' FROM projects p
      JOIN project_revisions r ON r.id=(${source}) AND r.project_id=p.id
      LEFT JOIN project_revisions d ON d.project_id=p.id AND d.state='draft'
      WHERE p.id=? AND p.archived_at IS NULL AND (d.id IS NULL OR (d.id=? AND (
        d.name<>r.name OR d.description<>r.description OR EXISTS (
          SELECT asset_id,kind,position,alt_text,model_asset_id FROM revision_assets WHERE revision_id=r.id
          EXCEPT SELECT asset_id,kind,position,alt_text,model_asset_id FROM revision_assets WHERE revision_id=d.id
        ) OR EXISTS (
          SELECT rich_text,cover_id,bloom FROM revision_options WHERE revision_id=r.id
          EXCEPT SELECT rich_text,cover_id,bloom FROM revision_options WHERE revision_id=d.id
        ))))`, projectId, projectId, id);
    add(`INSERT INTO project_events(project_id,revision_id,user_id,action)
      SELECT project_id,id,?,'draft_created' FROM project_revisions WHERE id=?`, actorId, id);
  }
  const admin = ["restore", "archive", "unarchive", "unpublish"].includes(action);
  batch.push(requireAccess(db, actor, admin));
  if (prepared) {
    if (!write || !write.media.length) throw new EditorialError("media", null);
    add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE (
      SELECT count(*) FROM media_uploads WHERE operation_id=? AND user_id=? AND project_id=?
        AND intent=? AND status='prepared' AND expires_at>unixepoch()
    )<>?`, prepared.operation, actorId, projectId, prepared.intent, write.media.length);
    if (prepared.copyFrom) add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
      (SELECT 1 FROM projects WHERE id=? AND archived_at IS NULL)`, prepared.copyFrom);
  }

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
      slug=CASE WHEN ? IS NOT NULL AND NOT EXISTS
        (SELECT 1 FROM project_revisions WHERE project_id=projects.id AND published_at IS NOT NULL)
        THEN ? ELSE coalesce(?,slug) END WHERE id=?`,
      actorId, action, autoSlug, autoSlug, action === "save" ? command.slug ?? null : null, projectId);
  }

  let target: string | undefined;
  if (action === "create" || action === "draft" || action === "restore") {
    const id = crypto.randomUUID();
    target = id;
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
    if (!write) {
      add(`INSERT INTO revision_assets(revision_id,project_id,asset_id,kind,position,alt_text,model_asset_id)
      SELECT ?,r.project_id,a.asset_id,a.kind,a.position,a.alt_text,a.model_asset_id
      FROM project_revisions r JOIN revision_assets a ON a.revision_id=r.id
      WHERE r.project_id=? AND ((? IS NULL AND r.state='published') OR r.id=?) ORDER BY a.kind='usdz'`,
      id, projectId, source, source);
      add(`INSERT INTO revision_options(revision_id,rich_text,cover_id,bloom)
        SELECT ?,o.rich_text,o.cover_id,o.bloom FROM revision_options o
        JOIN project_revisions r ON r.id=o.revision_id
        WHERE r.project_id=? AND ((? IS NULL AND r.state='published') OR r.id=?)`,
        id, projectId, source, source);
    }
    event(action === "restore" ? "revision_restored" : "draft_created", id);
  } else if (action === "save") {
    target = command.revisionId;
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
      add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
        (SELECT 1 FROM project_revisions WHERE project_id=? AND id=? AND state='published')`,
        projectId, command.revisionId);
    }
    event(action === "publish" ? "published" : "unpublished", command.revisionId);
    if (action === "unpublish") {
      add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
        (SELECT 1 FROM project_revisions WHERE id=? AND state='historical')
        OR NOT EXISTS (SELECT 1 FROM project_events WHERE project_id=? AND revision_id=? AND action='unpublished')`,
        command.revisionId, projectId, command.revisionId);
      preserveUnpublished();
    }
  } else if (action === "discard") {
    add("DELETE FROM revision_options WHERE revision_id=?", command.revisionId);
    add("DELETE FROM revision_assets WHERE revision_id=?", command.revisionId);
    add("UPDATE project_events SET revision_id=NULL WHERE project_id=? AND revision_id=?", projectId, command.revisionId);
    add("DELETE FROM project_revisions WHERE id=?", command.revisionId);
    event("draft_discarded");
  } else if (action === "archive" || action === "unarchive") {
    if (action === "unarchive") preserveUnpublished();
    event(action === "archive" ? "archived" : "unarchived");
  } else {
    throw new TypeError("Operación editorial desconocida");
  }

  if (target && (write || action === "save")) {
    const content = write ?? (command.action === "save" ? command : null);
    if (!content || !Array.isArray(content.media)) throw new EditorialError("media", null);
    let media = content.media;
    let cover = write?.coverId ?? null;
    if (prepared) {
      add(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,
        mime_type,size_bytes,sha256,status,uploaded_by)
        SELECT asset_id,project_id,kind,final_key,substr(final_key,length(project_id)+11),original_name,
          mime_type,size_bytes,sha256,'ready',user_id FROM media_uploads
        WHERE operation_id=? AND method<>'reuse'`, prepared.operation);
    }
    if (write?.copyFrom) {
      if (write.base || write.copyFrom === projectId) throw new EditorialError("conflict", null);
      add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
        (SELECT 1 FROM projects WHERE id=? AND archived_at IS NULL)`, write.copyFrom);
      // Solo el almacén de fixtures locales resuelve copias con claves independientes.
      // Nunca reutilizar una clave pública real ni un asset de otro proyecto.
      const copies = media.map(item => ({ ...item, dest: crypto.randomUUID() }));
      if (copies.length) {
        add(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,
          mime_type,size_bytes,sha256,status,uploaded_by)
          SELECT j.value->>'$.dest',?,a.kind,'fixtures/' || ? || '/' || (j.value->>'$.dest'),
            'copies/' || ? || '/' || substr(a.public_key,case when a.public_key like 'copies/%' then 45 else 1 end),
            a.original_name,a.mime_type,a.size_bytes,a.sha256,'ready',?
          FROM json_each(?) j JOIN assets a ON a.id=j.value->>'$.assetId'
          WHERE a.project_id=? AND a.status='ready' AND a.storage_key LIKE 'fixtures/%'
            AND (a.public_key LIKE 'examples/%' OR a.public_key LIKE 'copies/%')`,
          projectId, projectId, projectId, actorId, JSON.stringify(copies), write.copyFrom);
        if (cover) cover = copies.find(item => item.assetId === cover)?.dest ?? cover;
        media = copies.map(({ dest, ...item }) => ({ ...item, assetId: dest,
          modelAssetId: copies.find(file => file.assetId === item.modelAssetId)?.dest ?? null }));
      }
    }
    const description = content.action === "write" ? plainText(content.richText.lines) : content.description;
    add(`UPDATE project_revisions SET name=?,description=?,edit_version=edit_version+1,
      updated_by=?,updated_at=unixepoch() WHERE id=? AND state='draft'`, content.name, description, actorId, target);
    // Comparar antes de sustituir: solo se conserva un exceso heredado sin cambios.
    const manifest = JSON.stringify(media);
    const apple = media.find(file => file.kind === "usdz");
    if (apple && !apple.keepWithNewModel && !write?.copyFrom) {
      add(`INSERT INTO editorial_guard SELECT 'conflict' FROM revision_assets
        WHERE revision_id=coalesce(?,(SELECT id FROM project_revisions WHERE project_id=? AND state='published'))
          AND asset_id=? AND model_asset_id IS NOT ?`,
        action === "draft" ? null : target, projectId, apple.assetId, apple.modelAssetId ?? null);
    }
    if (media.length) {
      add(`INSERT INTO editorial_guard
        WITH requested AS (
          SELECT value->>'$.assetId' id,value->>'$.position' pos FROM json_each(?)
        ), previous AS (
          SELECT asset_id,position FROM revision_assets WHERE revision_id=coalesce(?,
            (SELECT id FROM project_revisions WHERE project_id=? AND state='published'))
        )
        SELECT 'conflict' WHERE EXISTS (
          SELECT count(*) FROM requested j JOIN assets a ON a.id=j.id
          HAVING sum(a.kind='image')>${limits.image.count} OR sum(a.kind='video')>${limits.video.count}
            OR sum(a.size_bytes)>${maxBytes}
        ) AND (EXISTS (SELECT * FROM requested EXCEPT SELECT * FROM previous)
          OR EXISTS (SELECT * FROM previous EXCEPT SELECT * FROM requested))`,
        manifest, action === "draft" ? null : target, projectId);
    }
    add("DELETE FROM revision_options WHERE revision_id=?", target);
    add("DELETE FROM revision_assets WHERE revision_id=?", target);
    add(`INSERT INTO revision_assets(revision_id,project_id,asset_id,kind,position,alt_text,model_asset_id)
      SELECT ?,?,value->>'$.assetId',value->>'$.kind',value->>'$.position',value->>'$.altText',value->>'$.modelAssetId'
      FROM json_each(?) ORDER BY (value->>'$.kind')='usdz'`, target, projectId, manifest);
    if (write) {
      add("INSERT INTO revision_options(revision_id,rich_text,cover_id,bloom) VALUES (?,?,?,?)",
        target, JSON.stringify(write.richText), cover, write.bloom);
      add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
        (SELECT 1 FROM revision_options o JOIN project_revisions r ON r.id=o.revision_id
          WHERE r.id=? AND r.edit_version=? AND r.name=? AND r.description=?)
        OR (SELECT count(*) FROM revision_assets WHERE revision_id=?)<>?`,
        target, (write.base?.draft?.editVersion ?? 0) + 1, write.name, description, target, media.length);
    }
  }
  if (prepared) {
    add(`UPDATE media_uploads SET status='committed',version=version+1,updated_at=unixepoch(),
      result=(SELECT json_object('lockVersion',p.lock_version,'revisionId',r.id,'editVersion',r.edit_version)
        FROM projects p JOIN project_revisions r ON r.project_id=p.id AND r.state='draft' WHERE p.id=?)
      WHERE operation_id=?`, projectId, prepared.operation);
    add(`INSERT INTO editorial_guard SELECT 'conflict' WHERE changes()<>?`, write!.media.length);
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
