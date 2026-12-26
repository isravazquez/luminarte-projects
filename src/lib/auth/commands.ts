import { z } from "astro/zod";
import { gmail } from "./options";
import { requireAccess, type Actor } from "../db/access";

const role = z.enum(["admin", "employee"]);
const id = z.uuid();
const version = z.int().nonnegative();
const project = { projectId: id, lockVersion: version };
const revision = { ...project, revisionId: id };
const draft = { ...revision, editVersion: version };
const slug = z.string().min(3).max(120).regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/);

// No aceptar autoría, identificadores de sesión o permisos enviados por el navegador.
export const editorialCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), projectId: id, slug }),
  z.strictObject({ action: z.enum(["draft", "archive", "unarchive"]), ...project }),
  z.strictObject({ action: z.enum(["restore", "unpublish"]), ...revision }),
  z.strictObject({ action: z.enum(["publish", "discard"]), ...draft }),
  z.strictObject({
    action: z.literal("save"), ...draft, slug: slug.optional(), name: z.string(), description: z.string(),
    media: z.array(z.strictObject({
      assetId: id, kind: z.enum(["model", "image", "video"]), position: version, altText: z.string().nullable(),
    })),
  }),
]);

export const userCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("invite"), email: z.string().trim().toLowerCase().max(254).regex(gmail),
    name: z.string().trim().min(1).max(150), role: role.default("employee"),
  }),
  z.strictObject({ action: z.enum(["disable", "activate", "revoke"]), userId: id }),
  z.strictObject({ action: z.literal("role"), userId: id, role }),
]);

export async function manageUser(db: D1Database, actor: Actor, command: z.infer<typeof userCommand>) {
  const batch = [requireAccess(db, actor, true)];
  const userId = command.action === "invite" ? crypto.randomUUID() : command.userId;
  if (command.action === "invite") {
    batch.push(db.prepare(`INSERT INTO user(id,name,email,role,status) VALUES (?,?,?,?,'pending')`)
      .bind(userId, command.name, command.email, command.role));
  } else {
    batch.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict'
      WHERE NOT EXISTS (SELECT 1 FROM user WHERE id=?)`).bind(userId));
    if (command.action === "role") {
      batch.push(db.prepare("UPDATE user SET role=?,updated_at=? WHERE id=?").bind(command.role, Date.now(), userId));
    } else if (command.action === "revoke") {
      batch.push(db.prepare("DELETE FROM session WHERE user_id=?").bind(userId));
      batch.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict'
        WHERE EXISTS (SELECT 1 FROM session WHERE user_id=?)`).bind(userId));
    } else {
      // La reactivación sin vínculo devuelve la invitación a pendiente.
      batch.push(db.prepare(`UPDATE user SET status=CASE
        WHEN ?='disable' THEN 'disabled'
        WHEN email_verified=1 AND EXISTS (SELECT 1 FROM account WHERE user_id=user.id AND provider_id='google')
          THEN 'active' ELSE 'pending' END, updated_at=? WHERE id=?`).bind(command.action, Date.now(), userId));
    }
  }
  batch.push(db.prepare("SELECT id,role,status FROM user WHERE id=?").bind(userId));
  const result = await db.batch(batch);
  return result[result.length - 1].results[0];
}
