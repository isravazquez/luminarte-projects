# E2 · 3B — Esquema editorial en D1 local

25 de diciembre de 2026. Aplicación principal, Node 24.24.0, npm 11.21.3,
Drizzle ORM 0.45.4, Drizzle Kit 0.31.11 y Wrangler 4.175.0.

## Decisión de acceso (3A, D13 modificada)

Solo `admin` y `employee`. Ambos pueden consultar, crear, editar, previsualizar,
publicar y republicar cualquier proyecto activo sin depender del autor. Se
reservan al administrador gestión de cuentas y permisos, recuperación de
versiones, despublicación, archivo, restauración y cualquier eliminación
definitiva futura. No hay borrado físico ordinario ni endpoint de eliminación.
El rol se restringe en la tabla `user`; la autorización de cada operación a
partir de la sesión corresponde al servidor en E3. Una FK de autoría no
autentica ni autoriza al actor.

## Modelo

- [Identidad](../src/lib/db/schema/auth.ts): `user`, `account`, `session`,
  `verification`, `rate_limit`. Se conservan las columnas, índices y marcas
  temporales en milisegundos del esquema OAuth probado. La instalación nueva
  restringe además `role` en TypeScript y SQL. Sin buzón de pruebas ni alta
  automática. No se importa el administrador remoto.
- [Proyectos](../src/lib/db/schema/projects.ts): `projects` mantiene UUID,
  slug, archivo y autoría. `project_revisions` contiene textos y autores de
  cada versión. Fechas editoriales UTC en segundos. Máximo un borrador y una
  publicación por proyecto mediante índices únicos parciales. La publicación
  anterior solo puede pasar a `historical`, sin editar su contenido. Restaurar
  será copiar a otro borrador. Archivar no despublica; para despublicar se
  conserva la revisión como histórica. El enlace queda bloqueado incluso sin
  publicación vigente. `project_events` identifica al actor y admite una
  referencia opcional a una revisión del mismo proyecto. Al descartar un
  borrador habrá que desvincular sus eventos y medios antes del borrado.
- [Medios](../src/lib/db/schema/assets.ts): `assets` conserva metadatos y
  claves, no binarios. SHA-256 hexadecimal en minúsculas, obligatorio y único
  por proyecto entre recursos listos. JPG/PNG/WebP ≤12 MiB, GLB ≤100 MiB,
  MP4 ≤220 MiB. `revision_assets` asocia recursos listos al borrador mediante
  claves compuestas que comprueban proyecto y tipo. Orden único por tipo,
  un GLB opcional en posición cero, primera imagen como portada. No se exige
  que todas las posiciones sean consecutivas. El contenido listo se conserva;
  una publicación exige claves públicas y las protege mientras estén en uso.
  La existencia y la validación de objetos físicos se comprobarán en E4.

## Instalación y comprobaciones

Desde `luminarte-projects`, con dependencias instaladas y configuración local:

```sh
npm run db:migrate
npm run test:db
npm run test:content
npm run check
npm run build
```

`db:migrate` usa `--local`, `wrangler.jsonc`, binding `DB`, nombre
`luminarte-projects-local`, UUID sintético terminado en `0003` y `remote: false`.
La base de desarrollo quedó con dos migraciones y sin usuarios ni proyectos.
`test:db` aplica dos veces el historial en cada una de dos bases temporales
independientes, compara los catálogos, verifica restricciones con datos
sintéticos y ejecuta `foreign_key_check` y `quick_check`. Elimina solo esas
bases temporales. La CLI añade `/v3` a `--persist-to`; el proxy necesita
recibir la ruta completa.

1. [0000_initial.sql](../migrations/0000_initial.sql): esquema generado,
   diez tablas de aplicación y 23 índices explícitos.
2. [0001_editorial_guards.sql](../migrations/0001_editorial_guards.sql):
   once triggers de integridad entre filas y transiciones. Drizzle Kit no
   representa estos triggers en sus snapshots. Revisar y recrear los afectados
   si una migración futura reconstruye tablas. No usar `INSERT OR REPLACE`
   para cambiar identidades, publicaciones o recursos históricos.

`npm run db:generate` no detectó diferencias. Dos reconstrucciones idénticas,
integridad correcta. Astro Check y TypeScript sin diagnósticos, build correcto,
3/3 pruebas de contenido y nueve propuestas correctas tanto en desarrollo como
en preview. Con los mismos archivos locales de entrada que en 2D coincidieron
los cuerpos, estados, caché y directivas de robots de 11/11 respuestas. El
cliente público sigue usando los [fixtures de 2D](PHASE_2D.md), sin consulta
D1. El archivo no versionado `Footer.ts` sigue afectando al escaneo de Vite
en desarrollo; se comprobó también una copia limpia sin ese archivo.

## Límites de la entrega

Este historial es **para una base nueva local**. No sustituye ni se superpone al
historial experimental `0000_baseline`, `0001_auth`, `0003_google`. No ejecutar
estas migraciones iniciales en la base experimental existente. La transición
futura requerirá su propio diseño, respaldo, ensayo y autorización, preservando
el UUID y vínculo Google del administrador.

`lock_version` y `edit_version` son columnas de control, no implementan por sí
solas el control de concurrencia. En 3C se deberá probar el cambio atómico de
publicación, incluidos conflictos de versión y sentencias que afectan cero
filas. Las operaciones con varios escritores, escala y equivalencia del lector
D1 quedan fuera de 3B. La AR física sigue pendiente antes de producción.
