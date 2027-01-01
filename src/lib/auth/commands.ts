import { z } from "astro/zod";
import { invitationEmail } from "./invitations";
import { requireAccess, type Actor } from "../db/access";
import { richText } from "../admin/format";

const role = z.enum(["admin", "employee"]);
const id = z.uuid();
const version = z.int().nonnegative();
const project = { projectId: id, lockVersion: version };
const revision = { ...project, revisionId: id };
const draft = { ...revision, editVersion: version };
const slug = z.string().min(3).max(120).regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/);
const media = z.array(z.strictObject({
  assetId: id, kind: z.enum(["model", "image", "video", "usdz"]), position: version, altText: z.string().nullable(),
  modelAssetId: id.nullable().optional(), keepWithNewModel: z.boolean().optional(),
}));

// No aceptar autoría, identificadores de sesión o permisos enviados por el navegador.
export const editorialCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("write"), projectId: id, name: z.string().trim().min(1).max(160),
    base: z.strictObject({ lockVersion: version,
      draft: z.strictObject({ revisionId: id, editVersion: version }).nullable() }).nullable(),
    richText, media, coverId: id.nullable(), bloom: z.enum(["auto", "on", "off"]),
    copyFrom: id.optional(),
  }),
  z.strictObject({ action: z.literal("create"), projectId: id, slug }),
  z.strictObject({ action: z.enum(["draft", "archive", "unarchive"]), ...project }),
  z.strictObject({ action: z.literal("unpublish"), ...revision }),
  z.strictObject({ action: z.literal("delete"), confirmed: z.literal(true), ...project }),
  z.strictObject({ action: z.enum(["publish", "discard"]), ...draft }),
  z.strictObject({
    action: z.literal("save"), ...draft, slug: slug.optional(), name: z.string().trim().min(1), description: z.string(), media,
  }),
]);

const target = { userId: id, expected: version.optional() };
const displayName = z.string().trim().min(1).max(150);
export const userCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("invite"), email: z.string().trim().toLowerCase().max(254).refine(invitationEmail),
    name: displayName, role: role.default("employee"),
  }),
  z.strictObject({ action: z.enum(["disable", "activate", "revoke"]), ...target }),
  z.strictObject({ action: z.literal("role"), ...target, role }),
  z.strictObject({ action: z.literal("rename"), ...target, name: displayName }),
]);

export async function manageUser(db: D1Database, actor: Actor, command: z.infer<typeof userCommand>) {
  const batch = [requireAccess(db, actor, true)];
  const userId = command.action === "invite" ? crypto.randomUUID() : command.userId;
  if (command.action === "invite") {
    batch.push(db.prepare(`INSERT INTO user(id,name,email,role,status) VALUES (?,?,?,?,'pending')`)
      .bind(userId, command.name, command.email, command.role));
  } else {
    if (actor.userId === userId && (command.action === "role" || command.action === "disable")) {
      throw new Error("identity:self");
    }
    batch.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict'
      WHERE NOT EXISTS (SELECT 1 FROM user WHERE id=? AND updated_at=coalesce(?,updated_at))`)
      .bind(userId, command.expected ?? null));
    if (command.action === "rename") {
      batch.push(db.prepare("UPDATE user SET name=?,updated_at=max(updated_at+1,?) WHERE id=?")
        .bind(command.name, Date.now(), userId));
    } else if (command.action === "role") {
      batch.push(db.prepare("UPDATE user SET role=?,updated_at=max(updated_at+1,?) WHERE id=?").bind(command.role, Date.now(), userId));
    } else if (command.action === "revoke") {
      batch.push(db.prepare("DELETE FROM session WHERE user_id=?").bind(userId));
      batch.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict'
        WHERE EXISTS (SELECT 1 FROM session WHERE user_id=?)`).bind(userId));
    } else {
      // La reactivación sin vínculo devuelve la invitación a pendiente.
      batch.push(db.prepare(`UPDATE user SET status=CASE
        WHEN ?='disable' THEN 'disabled'
        WHEN email_verified=1 AND EXISTS (SELECT 1 FROM account WHERE user_id=user.id AND provider_id='google')
          THEN 'active' ELSE 'pending' END, updated_at=max(updated_at+1,?) WHERE id=?`).bind(command.action, Date.now(), userId));
    }
  }
  batch.push(db.prepare("SELECT id,role,status FROM user WHERE id=?").bind(userId));
  const result = await db.batch(batch);
  return result[result.length - 1].results[0];
}
