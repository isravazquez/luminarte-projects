export type Actor = { userId: string; sessionId: string };

// Validar de nuevo al escribir: la sesión pudo expirar o revocarse desde la petición.
export function requireAccess(db: D1Database, actor: Actor, admin: boolean) {
  return db.prepare(`INSERT INTO editorial_guard SELECT 'access' WHERE NOT EXISTS (
    SELECT 1 FROM session s JOIN active_google u ON u.id=s.user_id
    WHERE s.id=? AND s.user_id=? AND s.expires_at>unixepoch('subsecond')*1000
      AND (?=0 OR u.role='admin')
  )`).bind(actor.sessionId, actor.userId, Number(admin));
}
