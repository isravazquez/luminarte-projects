-- Una precondición fallida debe abortar el batch, no solo afectar cero filas.
-- La vista no almacena datos. El servicio inserta solo cuando hay un conflicto.
CREATE VIEW editorial_guard AS SELECT NULL AS reason WHERE 0;
--> statement-breakpoint
CREATE TRIGGER editorial_abort INSTEAD OF INSERT ON editorial_guard
BEGIN
  SELECT CASE NEW.reason
    WHEN 'access' THEN RAISE(ABORT, 'editorial:access')
    WHEN 'archived' THEN RAISE(ABORT, 'editorial:archived')
    WHEN 'draft' THEN RAISE(ABORT, 'editorial:draft')
    ELSE RAISE(ABORT, 'editorial:conflict')
  END;
END;
