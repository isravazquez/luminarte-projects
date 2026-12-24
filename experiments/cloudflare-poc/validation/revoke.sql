-- Recuperación manual independiente. Enlazar el UUID interno del administrador de validación.
-- No eliminar usuarios, vínculos ni tokens de otras identidades. No devolver cookies.
DELETE FROM session
WHERE user_id = ?1 AND EXISTS (
  SELECT 1 FROM user WHERE id = session.user_id AND role = 'admin'
);
