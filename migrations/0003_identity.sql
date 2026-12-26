-- Solo cuenta como administrador quien ya puede iniciar sesión con Google.
CREATE VIEW active_google AS
SELECT u.id, u.role, a.account_id AS subject FROM user u JOIN account a ON a.user_id=u.id
WHERE u.status='active' AND u.email_verified=1 AND u.role IN ('admin','employee')
  AND a.provider_id='google' AND length(a.account_id)>0;
--> statement-breakpoint
CREATE TRIGGER keep_last_admin BEFORE UPDATE OF status,role,email_verified ON user
WHEN (NEW.status!='active' OR NEW.role!='admin' OR NEW.email_verified!=1)
  AND EXISTS (SELECT 1 FROM active_google WHERE id=OLD.id AND role='admin')
  AND NOT EXISTS (SELECT 1 FROM active_google WHERE id!=OLD.id AND role='admin')
BEGIN
  SELECT RAISE(ABORT,'identity:last_admin');
END;
--> statement-breakpoint
-- No hay borrado ni reasignación ordinaria del vínculo, tampoco por cascada.
CREATE TRIGGER keep_google_link BEFORE DELETE ON account WHEN OLD.provider_id='google'
BEGIN
  SELECT RAISE(ABORT,'identity:permanent_link');
END;
--> statement-breakpoint
CREATE TRIGGER fixed_google_link BEFORE UPDATE OF user_id,provider_id,account_id ON account
WHEN OLD.provider_id='google' AND
  (NEW.user_id!=OLD.user_id OR NEW.provider_id!=OLD.provider_id OR NEW.account_id!=OLD.account_id)
BEGIN
  SELECT RAISE(ABORT,'identity:permanent_link');
END;
--> statement-breakpoint
CREATE TRIGGER active_session BEFORE INSERT ON session
WHEN NOT EXISTS (SELECT 1 FROM active_google WHERE id=NEW.user_id)
BEGIN
  SELECT RAISE(ABORT,'identity:inactive');
END;
--> statement-breakpoint
CREATE TRIGGER revoke_access AFTER UPDATE OF status,role,email_verified ON user
WHEN NEW.status!=OLD.status OR NEW.role!=OLD.role OR NEW.email_verified!=OLD.email_verified
BEGIN
  DELETE FROM session WHERE user_id=OLD.id;
  SELECT RAISE(ABORT,'identity:revocation') WHERE EXISTS (SELECT 1 FROM session WHERE user_id=OLD.id);
END;
