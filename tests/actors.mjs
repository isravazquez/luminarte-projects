// Solo para D1 desechable. Las pruebas HTTP obtienen sesiones por OAuth real simulado.
export async function syntheticActor(db, userId) {
  const sessionId = crypto.randomUUID();
  const now = Date.now();
  await db.batch([
    db.prepare("UPDATE user SET email_verified=1 WHERE id=?").bind(userId),
    db.prepare(`INSERT INTO account(id,provider_id,account_id,user_id,updated_at)
      VALUES (?,'google',?,?,?) ON CONFLICT(user_id,provider_id) DO NOTHING`)
      .bind(crypto.randomUUID(), crypto.randomUUID(), userId, now),
    db.prepare("INSERT INTO session(id,user_id,token,expires_at,updated_at) VALUES (?,?,?,?,?)")
      .bind(sessionId, userId, crypto.randomUUID(), now + 3600000, now),
  ]);
  return { userId, sessionId };
}
