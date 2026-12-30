# 7H.4 · Actualización de `luminarte-projects-db`

Decisión vigente: un Worker `luminarte-projects`, su binding `DB` existente,
un bucket R2 Standard privado y Google OAuth mediante Better Auth. Sin staging,
segunda D1, Worker auxiliar, Workflow ni nueva preautorización. El laboratorio
anterior queda archivado fuera del árbol de trabajo.

## Punto de partida confirmado por el operador

`b8eddd2e`, OAuth y configuración existentes, Time Travel disponible, integridad
correcta, sin infracciones de claves externas. Historial `0000_baseline`,
`0001_auth`, `0003_google`. Un usuario, una cuenta, cero sesiones, dos proyectos,
dos revisiones y tres asociaciones. No se aplicó `0002_media` ni se desplegó
`mock_mail`. El ensayo reproduce ese historial con datos sintéticos, no una
exportación de la cuenta.

## Compatibilidad

Los números de los archivos de la PoC y la aplicación no son equivalentes.
**No ejecutar `wrangler d1 migrations apply` directamente sobre la PoC.**
El puente reutiliza los seis SQL sin editar el historial. En SQLite 3.54.0,
`ALTER TABLE t RENAME TO old` falla con `CHECK(t.a>0)` o un índice parcial
con `WHERE t.a>0`. El puente elimina únicamente el prefijo de tabla en los
`CREATE TABLE` intermedios de `assets`, `revision_assets`, `revision_options`
y el índice `asset_content` de `0000` y `0004`. `0005` sustituye esas cuatro
definiciones por las definitivas sin modificaciones. No se desactivan controles.
En 3.54.0 se comprobó la reversión exacta ante fallo tardío y la igualdad de
las 70 definiciones finales con las migraciones originales en Node 24 (3.54.1).

| Aplicación | Tratamiento dentro del lote |
| --- | --- |
| `0000_initial` | Colisiona con ocho tablas. Conservar filas en tablas de trabajo dentro de la misma transacción, reconstruir en orden de dependencias y reinsertar. `user` añade restricción de rol. No hay sesiones que trasladar. |
| `0001_editorial_guards` | Instalar sin publicaciones; el trigger de creación normal exige borrador. |
| `0002_editorial_guard` | Incorporar las protecciones editoriales; no confundir con multimedia de la PoC. |
| `0003_identity` | Crear `active_google` y protecciones del administrador y vínculo. No sustituye `0003_google`. |
| `0004_revision_options` | Crear las opciones independientes, inicialmente vacías. |
| `0005_media_uploads` | Reconstruir relaciones, añadir cargas, cuarentena y soporte USDZ. Comprobar referencias después del lote. |

Conservar exactamente `user`, `account`, `rate_limit` y `verification`, incluidos
UUID, vínculo Google y metadatos. El lote comprueba esquema, identidad, historial
y contenido de los ejemplos antes de descartar exclusivamente `ar-lit`, `ar-plain`,
sus dos revisiones y tres asociaciones. No lee ni escribe R2.
Conservar las tres entradas del registro de
migraciones y añadir los seis nombres efectivamente ejecutados en el mismo lote.

## Ensayo local

Tras `npm run build`, ejecutar `node tests/identity.mjs --transition` y
`node --test tests/validation.test.mjs`. [Lote](../validation/upgrade.mjs) y
[escenarios](../tests/transition.mjs). El ensayo compara definiciones con una
instalación limpia (13 tablas, 30 índices explícitos, dos vistas y 25 triggers),
comprueba integridad y fuerza un fallo final para verificar reversión de DDL,
filas e historial. Rechaza aplicación directa, esquema inesperado, administrador
inactivo, referencia desconocida, contenido editado y repetición sobre el destino
actualizado. Comprueba tablas editoriales y multimedia vacías, ambos enlaces
retirados (404 y `no-store`), dos
accesos OIDC simulados y rechazo de un `sub` distinto. No mide CPU remota
ni prueba una restauración real con Time Travel.

## Secuencia mínima pendiente de autorización

1. **Preparación.** Completar [R2](PHASE_7H_5.md) y el [paquete](CI_CD.md).
   D1 rechazó `sqlite_version()` con `SQLITE_ERROR: not authorized to use function`.
   La versión remota queda sin confirmar y no es requisito para intervenir.
   Usar el puente compatible ya ensayado y las comprobaciones de esquema e
   integridad de la ventana. Generar `node validation/upgrade.mjs --sql`
   en Node 24 desde la revisión aprobada.
2. **Cambio coordinado.** Preparar versión integrada y reversión antes
   de abrir una ventana sin escrituras. Confirmar el destino exacto, cotejar DDL
   real con la referencia y aplicar las precondiciones del lote contra el estado
   vigente. Una diferencia exige detenerse, no adaptar datos automáticamente.
   Obtener y guardar en privado un bookmark de [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
   inmediatamente antes de modificar D1. Sin bookmark no continuar.
   Usar una sola [importación por archivo](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
   con Wrangler `d1 execute --remote --file`, sin `BEGIN` ni `COMMIT`. La
   [API de importación](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/import/)
   bloquea D1 mientras importa. La [guía oficial](https://developers.cloudflare.com/d1/get-started/)
   indica que, si la ejecución no se completa, la base vuelve al estado original.
   Esta garantía de recuperación cubre el archivo, no varios comandos, R2 ni el
   despliegue. No presupone que `/import` y `DB.batch()` tengan la misma implementación.
3. **Publicación.** Verificar esquema, integridad, administrador,
   nueve entradas de historial y cero proyectos y medios;
   actualizar una sola vez el mismo Worker con `DB` y `MEDIA_BUCKET` y probar enlaces,
   medios y OAuth real antes de abrir escrituras comerciales. La versión anterior
   lee `revision_assets.storage_key`, columna que desaparece: prever una ventana
   breve de indisponibilidad. Medir consumo real en Free y revisar seguridad.

**Fallo:** mantener las escrituras detenidas. Si el resultado es incierto,
inspeccionar el estado antes de repetir. Si el lote se revirtió, no restaurar
por defecto. Tras un cambio confirmado, la reversión requiere autorización
y coordinación del esquema anterior mediante Time Travel y su versión compatible
del Worker. Restaurar sobrescribe la D1, incluidas escrituras posteriores;
la ventana Free es de siete días y no recupera objetos R2. Conservar los objetos
y mantener la conciliación en simulación, con cuarentena mínima de siete días.
