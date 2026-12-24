-- Solo para revisión y aprovisionamiento explícito. No forma parte de las migraciones.
-- Vincular el parámetro ?1 a un UUID v4 nuevo generado fuera de D1.
INSERT INTO user(id,name,email,role,status,email_verified)
SELECT ?1,'Luminarte','luminarte.mx@gmail.com','admin','pending',0
WHERE length(?1)=36 AND substr(?1,15,1)='4'
  AND NOT EXISTS (SELECT 1 FROM user)
  AND NOT EXISTS (SELECT 1 FROM account)
  AND NOT EXISTS (SELECT 1 FROM session)
RETURNING role,status,email_verified;
