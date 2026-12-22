# E1 · Fase 1B — D1 y Drizzle en local

**22 de diciembre de 2026 · `refactor/cloudflare` · referencia `8ae0904`.**
Se validaron la migración desde cero, las consultas y la persistencia en el
[experimento](../experiments/cloudflare-poc/). La ruta pública consulta D1 local
sin Strapi, sin servidor de fixtures y sin credenciales. Esta prueba no mide
latencia, CPU, cuotas ni facturación de Cloudflare en producción.

## Versiones y configuración

Se fijaron las versiones estables `drizzle-orm` **0.45.4** y `drizzle-kit`
**0.31.11** publicadas en npm. Se conservaron las versiones e integridades de
todas las dependencias anteriores del lockfile del experimento:
Node 24.24.0 LTS, npm 11.21.3, Astro 7.5.3, `@astrojs/cloudflare` 14.4.11,
Wrangler 4.175.0, workerd 1.20261210.1, TypeScript 6.0.3 y Astro Check 0.9.12.
La aplicación principal conserva su propio manifiesto y lockfile.

- `wrangler.jsonc`: binding `DB`, UUID ficticio, `remote: false`, directorio
  `migrations`. Se conserva `ASSETS`. Se retiró `FIXTURE_ORIGIN` de la PoC.
- `scripts/local.ts`: `getPlatformProxy` de Wrangler con `remoteBindings: false`.
  El estado en `.wrangler/state/v3` se comparte con desarrollo y preview, fuera
  de Git. No hay endpoints de escritura. `wrangler types` genera `Env` localmente.
- `drizzle.config.ts`: dialecto SQLite sin conexión remota. `tsconfig.json`
  extiende el modo estricto de Astro e incluye esquema, configuración y scripts TS.

## Modelo reducido

| Tabla | Campos y garantías |
|---|---|
| `projects` | `id` de texto, `slug` único no vacío en minúsculas ASCII, números o guiones, `created_at`, `updated_at`. Índice `(updated_at,id)` para orden estable. |
| `project_revisions` | `id`, FK `project_id`, `state`, `name`, `description`, fechas. `CHECK` y único `(project_id,state)` permiten como máximo un `draft` y un `published` por proyecto. |
| `revision_assets` | FK `revision_id`, `kind`, `position`, `storage_key`. PK `(revision_id,kind,position)`. Posiciones no negativas, un solo `model` en 0 y orden independiente de `image` y `video`. |

Las relaciones son 1:N con borrado en cascada. Las fechas son segundos Unix UTC;
`unixepoch()` inicializa ambas, pero las actualizaciones deben escribir la fecha
explícitamente. No hay trigger que propague cambios al proyecto.
Se simplificó el [modelo aprobado](IMPLEMENTATION_PLAN.md): no hay historial
ilimitado, punteros a revisiones, catálogo compartido de archivos ni autoría.
La prueba reemplaza la revisión pública anterior y despublica pasando a borrador
cuando ese espacio está libre. No resuelve el caso de dos borradores en conflicto.

### Lectura pública y datos

`src/db/public.ts` genera una consulta parametrizada por slug con `INNER JOIN`
a la revisión **publicada** y `LEFT JOIN` a sus medios, ordenados por tipo y
posición. La ausencia de publicación devuelve 404, nunca el borrador. Una sola
sentencia evita combinar contenido y archivos de dos lecturas distintas.
`/preview/[slug]` no acepta parámetros para seleccionar versión. Se mantienen
`X-Robots-Tag` y `no-store` en las propuestas servidas por el experimento.

`scripts/seed.ts` recrea por ID sintético los nueve casos de la [Fase 0](BASELINE.md):
`solo-modelo`, `luminoso`, `fotos`, `video`, `completo`, `vacio`, `texto`,
`galeria`, `sin-emision`. Añade un borrador distinto para `completo` y un décimo
proyecto `solo-borrador`. Se ejecutó dos veces sin duplicados. Los SVG numerados
se prerenderizan localmente; los GLB y el MP4 se representan por referencias,
sin servir binarios ni probar el visor. El marcador privado solo está en
los datos de prueba, no en los SVG públicos.

## Migraciones y reproducción

Desde `experiments/cloudflare-poc/` con Node 24.24.0 y los puertos 4325 y 8787 libres:

```sh
export WRANGLER_SEND_METRICS=false ASTRO_TELEMETRY_DISABLED=1
npm ci --no-audit --no-fund
npm run check
node_modules/.bin/tsc --noEmit
npm run db:generate
npm run db:migrate
npm run db:seed
npm run test:db
npm run test:scale
npm run dev
# En otra terminal en el mismo directorio: npm test -- dev
# Detener dev con Ctrl+C antes del build.
npm run build
npm run test:restart
```

La primera generación usó `npm run db:generate -- --name=baseline`.
Drizzle Kit produjo `migrations/0000_baseline.sql`, `meta/0000_snapshot.json`
y `meta/_journal.json`. Regenerar sin cambios no produjo más SQL. Wrangler
aplicó siete sentencias mediante `d1 migrations apply DB --local`. Solo
Wrangler registra aplicaciones en `d1_migrations`; los metadatos de Kit sirven
para calcular diferencias, no para ejecutar otra cadena de migraciones.

`test:scale` crea un directorio vacío en `.wrangler/`, aplica dos veces el mismo
historial y verifica una migración registrada y cero proyectos antes de cargar.
Wrangler añade `v3` a `--persist-to`, mientras que `getPlatformProxy` necesita
la ruta con `/v3` explícito. Se corrigió esa diferencia tras observar que el
proxy abría otra base vacía. El directorio temporal se elimina al terminar.

## Resultados automatizados

| Prueba | Resultado local |
|---|---|
| `npm ci` | 373 paquetes. Avisos de `node-domexception`, dos paquetes `@esbuild-kit` obsoletos y scripts de instalación sin `allowScripts`. |
| `npm run check`, `tsc --noEmit`, `npm run build` | 16 archivos en Astro Check, cero errores, advertencias o sugerencias. TypeScript y compilación correctos. |
| `test:db` | Alta, consulta por slug, edición, fecha de modificación, eliminación en cascada, orden de fotos y vídeos, dos páginas sin solapamiento y búsqueda por slug. |
| Integridad | Rechazo de slug repetido, FK inexistente, segundo borrador, posición duplicada o negativa y modelo fuera de posición 0. |
| Publicación | Sin publicación no hay lectura. Se publicó, se editó otro borrador sin alterar la respuesta pública, se sustituyó la publicación y se despublicó. |
| Atomicidad | Un `db.batch()` eliminó el proyecto y luego intentó insertar una revisión huérfana. Falló por FK y la lectura posterior recuperó íntegramente la versión original y sus vídeos. |
| HTTP en desarrollo | 19 solicitudes correctas. Se conservan SSR, JSON, estáticos y los nueve casos. El test de salud ahora verifica el binding `DB`. |
| Artefacto y persistencia | `test:restart` arrancó y detuvo dos procesos `wrangler dev --local` sobre el build. 20 comprobaciones por arranque, más una lectura de `completo` por proceso: HTML idéntico sin volver a sembrar. HTML prerenderizado, TXT y CSS sin marca del Worker. |
| Aislamiento HTTP | `solo-borrador` devuelve 404 incluso con `?state=published`. `completo?state=draft&revisionId=completo-draft` entrega únicamente la versión publicada. Se buscó texto y clave multimedia privados en todas las respuestas de `smoke.mjs`. |

El slug `error` está reservado para inyectar un fallo sintético que ejercita el
502 de la Fase 1A. El log asociado es esperado; no simula la infraestructura de
una caída real de D1. `missing` responde 404.

## Escala: 5.000 proyectos independientes

Base nueva con 5.000 slugs `local-00001` a `local-05000`, una revisión publicada
y una referencia de imagen por proyecto. Carga determinista con CTE recursiva
y `INSERT SELECT` en un lote de tres sentencias. `foreign_key_check` sin errores.
Los contadores proceden de `D1Result.meta` local, no de un panel remoto.

| Inserción | Filas de datos | `rows_read` | `rows_written` | `size_after` acumulado (bytes) |
|---|---:|---:|---:|---:|
| Proyectos | 5.000 | 5.001 | 20.000 | 528.384 |
| Revisiones | 5.000 | 5.000 | 15.000 | 1.146.880 |
| Referencias | 5.000 | 10.000 | 10.000 | 1.433.600 |

**1,37 MiB** para esta distribución, incluidos índices, sin archivos binarios.
`PRAGMA page_count` devolvió `SQLITE_AUTH`; se utilizó `size_after`.
Las 45.000 escrituras reportadas para 15.000 registros reflejan también el
mantenimiento de índices. No extrapolar a proyectos con muchos medios o versiones.

| Consulta | Devueltas | Leídas | `EXPLAIN QUERY PLAN` resumido |
|---|---:|---:|---|
| Consulta pública real `local-02500` | 1 | 4 | `SEARCH` por `projects_slug_unique`, `revision_state` y PK de `revision_assets` |
| Slug inexistente, solo proyecto | 0 | 0 | `SEARCH projects_slug_unique` |
| `LIKE '%049%'`, límite 25 | 25 | 4.909 | `SCAN` del índice de slug |
| `GLOB 'local-049*'`, límite 25 | 25 | 25 | `SEARCH` por rango del índice de slug |
| Primera página | 25 | 25 | `SCAN` ordenado de `projects_recent` |
| `OFFSET 4500` | 25 | 4.525 | `SCAN` de `projects_recent` |
| Cursor `(updated_at,id)` | 25 | 26 | `SEARCH` por rango de `projects_recent` |

Todas las consultas indicaron cero escrituras. El test compara las filas de la
página profunda con las del cursor, incluido el orden. El cursor ya es conocido;
buscarlo desde cero tiene otro coste. Prefijo y subcadena tienen semánticas
distintas: usar prefijo sobre slugs normalizados cuando sea suficiente y medir
aparte la búsqueda libre por nombre antes de elegir índices adicionales.

## Límites y recomendaciones

1. D1 rechaza `BEGIN`, `COMMIT`, `ROLLBACK` y `SAVEPOINT` explícitos. Se comprobó
   que `db.transaction()` de Drizzle D1 0.45.4 intenta emitir `begin` y falla.
   Para varias sentencias conocidas usar `db.batch()`; no permite decidir la
   sentencia siguiente desde JavaScript según resultados intermedios.
2. Un `UPDATE` que afecta cero filas no es un error SQL. No asumir que revierte
   un lote. Antes de usar publicación concurrente, implementar cambios de puntero
   con versión esperada, `WHERE` y `RETURNING`, y probar conflictos. El reemplazo
   con borrado de esta prueba solo se ejercitó con IDs conocidos y un escritor.
3. D1 admite 100 parámetros vinculados por consulta. La semilla divide los medios
   en grupos de 20 filas de cuatro campos (80 parámetros). Mantener lotes acotados.
4. Priorizar paginación por cursor y consultas indexadas. Validar de nuevo con
   distribuciones reales y mediciones remotas autorizadas antes de concluir
   sobre CPU, latencia, concurrencia o costes. Esta fase no valida autenticación,
   almacenamiento de objetos ni el diseño definitivo.

### Documentación oficial consultada

- Cloudflare D1: [migraciones](https://developers.cloudflare.com/d1/reference/migrations/),
  [API y batch](https://developers.cloudflare.com/d1/worker-api/d1-database/),
  [transacciones](https://developers.cloudflare.com/d1/sql-api/sql-statements/#transactions)
  y [límites](https://developers.cloudflare.com/d1/platform/limits/).
- Drizzle: [Cloudflare D1](https://orm.drizzle.team/docs/connect-cloudflare-d1),
  [Drizzle Kit generate](https://orm.drizzle.team/docs/drizzle-kit-generate)
  y [Batch API](https://orm.drizzle.team/docs/batch-api).
