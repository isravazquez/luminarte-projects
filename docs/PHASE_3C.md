# E2 · 3C — Atomicidad y concurrencia editorial en D1 local

25 de diciembre de 2026. Alcance: operaciones de servidor en la aplicación
principal, sin rutas, componentes, OAuth ni objetos físicos. Solo D1 local.

## Contrato

[`editProject`](../src/lib/db/editorial.ts) recibe el binding D1, el UUID del
actor obtenido por el servidor y una orden tipada. Cada llamada usa un único
`D1Database.batch()` con sentencias preparadas. No hay lecturas de decisión
fuera del lote, transacciones manuales, bloqueos persistentes ni reintentos
automáticos. La última consulta devuelve `lockVersion` y, si existe borrador,
`revisionId` y `editVersion`, tal como quedaron en esa operación.

- `create` recibe un UUID de proyecto estable para el intento y su slug.
  Crea proyecto, primer borrador y eventos. Repetir el UUID da conflicto.
- Las demás acciones requieren la `lockVersion` observada por quien las
  solicita. También aumenta al guardar: una confirmación de archivo anterior
  a ese guardado deja de ser válida. Restaurar el proyecto no vuelve a validar
  formularios antiguos.
- `save`, `publish` y `discard` exigen además el UUID y `editVersion` del
  borrador del mismo proyecto. Guardar sustituye texto y lista completa de
  medios, incrementando `editVersion`. Solo pasar `[]` elimina toda la galería.
  `json_each` permite enviar la lista en un parámetro, sin una consulta por foto.
- `publish` promueve el borrador guardado con sus propias referencias y retira
  la publicación anterior en el mismo lote. El panel deberá guardar primero
  cualquier cambio pendiente y publicar solo la versión confirmada. Se mantienen
  los controles de 3B de recursos listos, orden, pertenencia y claves públicas.
  La validación y copia física en R2 quedan para E4.
- `draft` copia la publicación vigente o empieza vacío. `restore` copia una
  histórica del mismo proyecto, con un UUID nuevo y sin reemplazar un borrador.
  `discard` desvincula eventos y medios antes de eliminar solo el borrador.
  `unpublish` exige el UUID publicado y lo conserva como histórico.
  `archive` y `unarchive` conservan contenido, enlace y publicación.
- El lote verifica cuenta activa y exige administrador para recuperar versiones,
  despublicar, archivar y restaurar proyectos. Ambos roles pueden publicar y
  republicar. La sesión y validación de entrada HTTP corresponden a la integración
  posterior; el cliente no decide el actor.

## Conflictos y fallos

Una escritura condicional sin coincidencias no aborta por sí sola un lote.
[0002_editorial_guard.sql](../migrations/0002_editorial_guard.sql) añade una
vista vacía y un trigger `INSTEAD OF INSERT`. Solo si falla una precondición se
intenta insertar en ella y `RAISE(ABORT, ...)` hace fallar el lote completo.
No se añaden tablas de negocio ni datos temporales persistentes.

`EditorialError` aporta `code` y un mensaje en español. Ante `conflict`,
`archived` o `draft`, conservar el formulario y ofrecer comparar con el estado
actual. No sustituir el formulario por la respuesta del servidor ni reenviar
con una versión recién leída sin decisión del usuario. Si se pierde la
confirmación (`unknown`), consultar el estado antes de repetir. Una repetición
exacta no duplica efectos; puede devolver conflicto, no la respuesta original.
No exponer `cause` al cliente. El servicio no modifica el objeto de entrada;
la persistencia de cambios sin guardar en el navegador será tarea del panel.

## Evidencia local

`npm run test:db` reconstruye dos bases temporales, repite migraciones y compara
catálogos. [Pruebas editoriales](../tests/editorial.mjs): dos empleados y un
administrador sintéticos, con operaciones concurrentes mediante `Promise.allSettled`
sobre la misma D1 local y las mismas versiones iniciales. Se comprueba un solo
éxito por pareja, sin depender del orden de resolución:

| Pareja | Resultado comprobado |
| --- | --- |
| Guardar / guardar | Texto, descripción, GLB, fotos ordenadas, textos alternativos y vídeo del ganador, sin mezcla. |
| Publicar / publicar | Una publicación, autor correcto y un solo evento de publicación. |
| Archivar / guardar | Gana el primero; el segundo no modifica el resultado. Archivar conserva la publicación. |
| Guardar / publicar | Se conserva el nuevo borrador o se publica el contenido observado, nunca una combinación. |

Se comparan las cinco tablas editoriales antes y después de las operaciones
rechazadas. Se probó un guardado con referencia duplicada, republicación sin
clave pública y un fallo inducido en el evento final tras cambiar ambas
revisiones. Los tres revirtieron todos los cambios. También se verificaron
reintentos, permisos, cuenta deshabilitada, recuperación, descarte, enlace tras
despublicar y ausencia de claves foráneas rotas.

Resultados: dos catálogos idénticos, `quick_check` correcto, tres migraciones,
diez tablas, 23 índices explícitos, una vista y doce triggers. La base local
de desarrollo se actualizó desde 3B y quedó sin usuarios ni proyectos.
`npm run db:generate` sin diferencias; `npm run check` (25 archivos) y
`npm run build` correctos. `npm run test:content` 3/3; `npm run test:public -- dev`
y `npm run test:public` 9/9 en cada entorno con fixtures. Coincidieron las
11 respuestas y los 55 archivos públicos de referencia de 2D.

Estos ensayos verifican la semántica local de las operaciones, no capacidad,
latencia ni CPU remota. La medición de escala queda para 3D.
