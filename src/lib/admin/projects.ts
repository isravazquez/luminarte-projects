import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { user } from "../db/schema/auth.ts";
import { mediaPath } from "../storage/delivery.ts";

export const states = ["Borrador", "Publicado", "Con cambios", "Sin publicar"] as const;
const limit = 25;
export const listing = "/admin/projects";
export type Viewer = { userId: string; name: string; role: "admin" | "employee"; expiresAt: number };
const fields = new Set(["q", "owner", "status", "view", "sort", "days", "before", "after"]);

export function parseFilters(params: URLSearchParams) {
  const value = (key: string) => params.get(key)?.trim() || "";
  const q = value("q"), owner = value("owner"), status = value("status");
  const view = value("view"), sort = value("sort") || "modified", days = value("days");
  const before = value("before"), after = value("after");
  if (params.size > fields.size || [...params.keys()].some(k => !fields.has(k) || params.getAll(k).length !== 1) ||
      q.length > 512 || owner.length > 64 || (view && view !== "archived") ||
      !["modified", "created", "name"].includes(sort) || !["", "1", "7", "30"].includes(days) ||
      (status && !states.some(s => s === status)) || (before && after) || (before || after).length > 2048) return null;
  let cursor: [string | number, string] | undefined;
  if (before || after) {
    try {
      const pair: unknown = JSON.parse(before || after);
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[1] !== "string" || pair[1].length > 64 ||
          (sort === "name" ? typeof pair[0] !== "string" : !Number.isSafeInteger(pair[0]))) return null;
      cursor = [pair[0], pair[1]];
    } catch { return null; }
  }
  return { archived: view === "archived", q, owner, status, sort, days, cursor, backwards: !!before };
}
export type Filters = NonNullable<ReturnType<typeof parseFilters>>;

// En Archivados, mantener el nombre pendiente de restaurar, nunca otra revisión.
const name = sql`coalesce(nullif(trim(d.name),''), live.name, case when p.archived_at is not null then (
  select case when e.action='unpublished' then r.name end
  from project_events e left join project_revisions r on r.id=e.revision_id
  where e.project_id=p.id order by e.created_at desc,e.id desc limit 1
) end, p.slug)`;
const status = sql`case when live.id is null then
  case when d.id is null then 'Sin publicar' else 'Borrador' end
  when d.id is null then 'Publicado' else 'Con cambios' end`;

function search(q: string) {
  if (/^https?:\/\//i.test(q)) {
    try {
      const slug = new URL(q).pathname.match(/^\/preview\/([a-z0-9-]+)\/?$/)?.[1];
      return sql`p.slug = ${slug ?? ""}`;
    } catch { return sql`0`; }
  }
  // SQLite NOCASE solo cubre ASCII. Normalizar también las mayúsculas españolas.
  const lower = q.toLowerCase();
  return sql`(instr(p.slug, ${lower}) > 0 or instr(lower(replace(replace(replace(replace(
    replace(replace(replace(${name},'Á','á'),'É','é'),'Í','í'),'Ó','ó'),'Ú','ú'),'Ñ','ñ'),'Ü','ü')), ${lower}) > 0)`;
}

export function listQuery(f: Filters) {
  const order = f.sort === "name" ? sql`${name} collate nocase` :
    f.sort === "created" ? sql`p.created_at` : sql`p.updated_at`;
  const ascending = (f.sort === "name") !== f.backwards;
  const direction = ascending ? sql`asc` : sql`desc`;
  const conditions = [f.archived ? sql`p.archived_at is not null` : sql`p.archived_at is null`];
  if (f.owner) conditions.push(sql`p.updated_by = ${f.owner}`);
  if (f.days) conditions.push(sql`p.updated_at >= unixepoch() - ${Number(f.days) * 86400}`);
  if (f.status) conditions.push(sql`${status} = ${f.status}`);
  if (f.q) conditions.push(search(f.q));
  if (f.cursor) conditions.push(sql`(${order},p.id) ${ascending ? sql`>` : sql`<`} (${f.cursor[0]},${f.cursor[1]})`);

  // Limitar antes de resolver responsable y portada. Solo imágenes ya publicadas.
  return sql`with page as materialized (
    select p.id,p.slug,p.lock_version as lockVersion,p.updated_at as modified,p.updated_by,live.id as published,
      ${name} as name, ${status} as status, ${order} as position
    from projects p
    left join project_revisions d on d.project_id=p.id and d.state='draft'
    left join project_revisions live on live.project_id=p.id and live.state='published'
    where ${sql.join(conditions, sql` and `)}
    order by ${order} ${direction},p.id ${direction} limit ${limit + 1}
  )
  select page.*,u.name as owner, coalesce((
    select a.id || ':' || a.mime_type from revision_options o join assets a on a.id=o.cover_id
    where o.revision_id=page.published and a.kind='image' and a.status='ready'
  ), (
    select a.id || ':' || a.mime_type from revision_assets m join assets a on a.id=m.asset_id
    where m.revision_id=page.published and m.kind='image' and a.status='ready'
    order by m.position limit 1
  )) as image from page join user u on u.id=page.updated_by
  order by page.position ${f.sort === "name" ? sql`collate nocase` : sql``} ${direction},page.id ${direction}`;
}

type Row = {
  id: string; slug: string; name: string; owner: string; modified: number; position: string | number;
  status: typeof states[number]; image: string | null; published: string | null; lockVersion: number;
};

export async function readProjects(binding: D1Database, f: Filters) {
  const db = drizzle(binding);
  const [rows, owners] = await Promise.all([
    db.all<Row>(listQuery(f)),
    db.select({ id: user.id, name: user.name }).from(user)
      .where(sql`${user.status} != 'pending'`).orderBy(user.name, user.id).all(),
  ]);
  const more = rows.length > limit;
  if (more) rows.pop();
  if (f.backwards) rows.reverse();
  function link(row: Row | undefined, direction: string) {
    if (!row) return null;
    const params = new URLSearchParams({ sort: f.sort });
    if (f.archived) params.set("view", "archived");
    for (const key of ["q", "status", "owner", "days"] as const) if (f[key]) params.set(key, f[key]);
    params.set(direction, JSON.stringify([row.position, row.id]));
    return `${listing}?${params}`;
  }
  return {
    owners,
    projects: rows.map(row => ({
      id: row.id, name: row.name, status: row.status, owner: row.owner,
      management: { projectId: row.id, lockVersion: row.lockVersion, revisionId: row.published, archived: f.archived },
      minutes: Math.max(0, Math.floor((Date.now() / 1000 - row.modified) / 60)),
      thumbnail: row.image ? mediaPath("live", row.slug, row.image.split(":")[0], row.image.split(":")[1]) : null,
      href: row.published ? `/preview/${row.slug}` : null,
    })),
    previous: (f.backwards ? more : f.cursor) ? link(rows[0], "before") : null,
    next: (f.backwards ? f.cursor : more) ? link(rows.at(-1), "after") : null,
  };
}

export type Results = Awaited<ReturnType<typeof readProjects>>;
