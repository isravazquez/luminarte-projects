# Luminarte Projects — Plan de implementación aprobado

**Principio permanente: simplicidad arquitectónica.** Exigir una necesidad
operativa demostrada antes de añadir infraestructura o mecanismos de gestión.
Preferir los componentes existentes y la recuperación más sencilla verificable.

**30/12/2026 · [7H.4, actualización de la única D1](PHASE_7H_4.md).** Prevalece sobre
las propuestas históricas incompatibles. Astro 7 en un Worker Free, una D1 Free
con Drizzle, un bucket R2 Standard privado y Google OAuth mediante Better Auth
Minimal. Conservar el administrador vinculado y comenzar con cero proyectos.
Recuperación mediante Time Travel. [Inventario](PHASE_7H_2.md)
y [preparación local](PHASE_7H_3.md).

| Fase | Resultado exigido |
| --- | --- |
| 7H · Puesta en servicio | [R2 privado](PHASE_7H_5.md), [lote D1](PHASE_7H_4.md) con bookmark y [una publicación integrada](CI_CD.md). Validar Google, panel, carga, enlace y consumo Free en `workers.dev`. |
| 7I–9 · Uso real | Tras revisión de seguridad, crear, editar y publicar con originales autorizados; comprobar privacidad, histórico, móvil y AR. |
| 10–12 · Producción | Confirmar capacidad, seguridad y recuperación antes de decidir el cambio de tráfico. Mantener la producción actual hasta autorización. |

Decisión: modernizar `luminarte-projects` sobre su interfaz pública actual.
La [línea base](BASELINE.md) documenta el punto de partida. Aprobar el plan no equivale
a haber superado las pruebas ni autoriza por sí solo recursos remotos.

## Decisiones de entrega

[Resultados, riesgo aceptado y criterios de revisión de Workers Free](DECISION_1F_4E.md).
Autenticación validada en la PoC. La capacidad de Free debe medirse con la aplicación integrada.

- El repositorio GitHub existente `isravazquez/luminarte-projects` es la fuente de
  verdad. GitHub Actions ejecutará CI y los despliegues de Cloudflare con el
  Wrangler fijado en el lockfile. No habilitar Workers Builds en paralelo.
- **Workers Free y D1**, Worker `luminarte-projects` y base definitiva
  `luminarte-projects-db`. `workers.dev` será una URL temporal de validación;
  sin staging. Esto sustituye los nombres
  y la topología propuestos en [1F.1](PHASE_1F_PREPARATION.md).
- Solo se habilita `workflow_dispatch` desde `refactor/cloudflare` tras CI
  satisfactoria. No hay despliegue Cloudflare desde `main`, PR o push. Véase
  [CI/CD](CI_CD.md) para el entorno, la publicación y la recuperación.
- Cloudflare ya gestiona DNS de `luminarte.mx`. `projects.luminarte.mx` sigue
  apuntando a Vercel, que continúa en servicio hasta aprobar la migración.
  No añadir rutas ni dominios al Worker durante la validación. El cambio de
  tráfico y la retirada de `workers.dev` requieren una decisión posterior.
- Conservar la cuenta Google vinculada, sin registro público. Los ejemplos de
  la PoC quedan como fixtures locales. No introducir clientes en esta validación.

## Política permanente de recuperación

- Código consolidado: Git y GitHub. Antes de una tarea con riesgo para trabajo
  pendiente, guardar y verificar sólo las diferencias y archivos únicos afectados.
- Conservar como máximo dos respaldos completos recientes más hitos justificados.
  Antes de retirar otro, verificar que el contenido único tiene recuperación
  comprobada y que ningún proceso lo usa. No eliminar archivos protegidos.
- Excluir `node_modules`, `dist`, `.astro` y cachés. Reutilizar instalaciones
  vigentes o reconstruir desde el lockfile. Cerrar y retirar laboratorios al
  concluir las pruebas, tras conservar las evidencias necesarias.
- Conservar una referencia autorizada de los originales. Para datos operativos,
  usar Cloudflare: Time Travel en D1 y referencias con cuarentena en R2.
  Un bookmark no prolonga la retención ni recupera objetos.

## Alcance

- Sin importar históricos de Strapi. Previsión: 40 al mes, 480 al año,
  4 800 en diez años. Conservar indefinidamente las propuestas y sus URLs activas.
- Cuentas individuales preautorizadas en D1. Solo Google OAuth/OIDC, sin contraseña
  ni registro público. [Validación local 1F.4B](PHASE_1F_4B.md). Publicar y editar son operaciones distintas.
- Astro estable, TypeScript estricto y panel propio. Conservar `/preview/{slug}`,
  marca, galería, modelo, Bloom, AR, WhatsApp, metadatos y eventos de analítica.
- Workers Free y Static Assets, D1, Drizzle ORM, Drizzle Kit, Wrangler, Better Auth,
  R2 y recuperación en Cloudflare. Objetivo: cero suscripciones fijas iniciales,
  no una garantía de coste cero por consumo.
- Retirar Strapi, VPS y adaptador Vercel en las fases correspondientes. No incorporar
  Supabase, Cloudflare Access ni otro framework de UI.

## Orden y criterios de salida

| Entrega | Fase | Trabajo y verificación | Jornadas orientativas |
|---|---|---|---:|
| E1 | 0. Línea base | Revisar Git y versiones, reproducir build con lockfile, registrar advertencias, recursos 3D, fixtures locales, capturas y comportamiento esperado. | 0.5–1 |
| E1 | 1. Viabilidad | Prototipo aislado y descartable. Completar las pruebas de la sección siguiente y revisar sus resultados antes de continuar. | 3–5 |
| E2 | 2. Astro | Actualizar a combinación estable validada, adaptar runtime y bindings, retirar adaptador Vercel, regularizar dependencias 3D sin regresión visual. | 1–2 |
| E2 | 3. Datos | Esquema e índices definitivos; reconstruir D1 vacía desde SQL versionado, validar integridad y atomicidad. | 1.5–3 |
| E3 | 4. Identidad | Alta controlada, roles, sesiones, revocación y recuperación verificadas, sin registro abierto. | 2–4 |
| E3 | 5. Contenido | Resolver la revisión publicada desde D1; compilar sin `CMS_URL` ni `CMS_TOKEN`. Probar ausencia de llamadas a Strapi. | 1–1.5 |
| E3 | 6. Panel | Buscar, filtrar, paginar (25), crear, editar y previsualizar borradores. Probar colisiones, concurrencia y autoría. | 2–3 |
| E4 | 7. Archivos | Cargas directas, validación, progreso, reintento, reemplazo y orden. Verificar aislamiento de borradores y limpieza segura. | 3–5 |
| E4 | 7J. Compatibilidad multimedia real | Tras la revisión de seguridad para cargas reales y antes de producción, probar el corpus preparado por LuminArte según los criterios siguientes. | Por evaluar |
| E4 | 8. Publicación | Probar publicar, modificar, descartar, despublicar, archivar y restaurar sin perder la versión vigente ante un fallo. | 2–3 |
| E5 | 9. Página pública | Comparar con la línea base, incluyendo dispositivos reales, enlaces, acciones comerciales y previsualización social. | 1.5–2.5 |
| E5 | 10. Rendimiento y seguridad | Repetir presupuestos de CPU, revisar caché, permisos, secretos, validación y rutas sin autenticación. | 1.5–3 |
| E6 | 11. Recuperación | Validar recuperación en Cloudflare y documentar límites para datos, medios y acceso administrativo. | Por revisar |
| E6 | 12. Lanzamiento | Revisar dominio, reversión, métricas y recorrido integral con tres usuarios. Publicar solo tras autorización. | 1–2 |

Las fases 0–6 están cerradas. La ejecución pendiente se agrupa en los tres bloques
del inicio. El lanzamiento exige cerrar 7J, 10 y 11.

### 7J · Compatibilidad multimedia antes de producción

Tras 7I y con autorización expresa, LuminArte preparará fotografías originales,
MP4 de iPhone H.264 y HEVC, GLB comerciales y USDZ con capas USDA y USDC.
Incluir modelos animados, materiales emisivos y texturas. Registrar herramienta,
versión y ajustes de exportación. Contrastar los resultados de preparación,
vista previa, guardado, reproducción, Bloom y Quick Look en dispositivos físicos.
Comprobar SHA-256 del original, recursos internos, mensajes de rechazo,
memoria y coste de CPU, distinguiendo laboratorio de Workers real.

Registrar por muestra qué funciona, qué se rechaza y por qué. Decidir con
LuminArte las restricciones y alternativas antes del lanzamiento y repetir la
revisión de seguridad. Se conserva el perfil de [7D](PHASE_7D.md), incluido
el rechazo **provisional** de capas USDC y de video HEVC/H.265 (`hvc1` y
`hev1`); el MP4 actual requiere H.264/AVC compatible. No se anticipan conversiones, servicios ni
infraestructura. La compatibilidad futura sigue abierta.

## Fase 1: validación técnica previa a la implementación definitiva

1. **Astro + Workers.** Comprobar versiones estables y sus requisitos mutuos,
   fecha de compatibilidad, build, TypeScript, bindings privados, ruta dinámica,
   prerender y recursos locales. Revisar la transición del adaptador hacia `cf`:
   no introducir una beta ni cambiar Wrangler sin revisar la decisión.
2. **D1 + Drizzle.** Usar tablas temporales de proyectos y archivos. Drizzle Kit
   genera SQL; revisarlo y versionarlo. Wrangler aplica y registra las migraciones
   una sola vez (configurar `migrations_dir` y, si procede, `migrations_pattern`).
   Probar consultas indexadas, duplicados, claves foráneas, paginación y reversión de
   un `batch()` fallido. No usar `push` directo en producción ni dos historiales.
3. **Better Auth + Drizzle + D1.** Generar el esquema oficial de la versión y plugins
   seleccionados. Probar alta administrativa y rechazo del alta pública, login correcto
   e incorrecto, usuario desconocido o inactivo, expiración, logout, revocación,
   permisos, vinculación por `sub` y recuperación administrativa. Comprobar fallos parciales: D1
   no ofrece transacciones interactivas convencionales; `batch()` no sustituye
   automáticamente todas las operaciones de un adaptador.
4. **CPU de Google OAuth.** El login por contraseña costó 94–113 ms de CPU al fallar y
   102–183 ms al acertar. Se descarta. Medir inicio, callback inicial y posterior,
   denegación, consulta de sesión, acceso y logout por separado con todas las
   verificaciones activas. La viabilidad de Free requiere medición remota posterior.
5. **CPU de SSR.** Contrastar HTML mínimo, layout, proyecto vacío, solo GLB, 5 fotos,
   10 fotos y 2 vídeos, 30 elementos, consultas D1, caché, lista de 25 y editor
   autenticado. Medir CPU, duración total, tamaño, consultas, filas y errores en frío
   y caliente. Nunca procesar los binarios durante el SSR.
6. **R2.** Autorizar en servidor, registrar pendiente, firmar PUT temporal sobre una
   clave nueva, transferir directamente, verificar existencia, tamaño, tipo y proyecto
   antes de confirmar. Probar fotos de 0.5 y 10 MB, GLB de 1/10/50 MB y vídeos de
   50/150/220 MB. Probar interrupción, expiración, exceso de tamaño, falsos MIME,
   archivo ajeno, inexistente, confirmación duplicada y reescritura con URL aún válida.
7. **Visor y AR.** Verificar HTTPS, CORS, MIME, GET/HEAD, caché, vídeos con Range/206,
   GLB con y sin emisión, zoom, giro, bloqueo táctil, Bloom, progreso y errores.
   En Android probar Scene Viewer y en iOS Quick Look vía USDZ temporal: escala,
   pared, materiales y regreso al navegador. Comparar con el comportamiento nativo
   anterior sin exigir que AR reproduzca el posprocesamiento web.
8. **Mediciones remotas.** Solo con autorización, empezar por SSR, Worker y D1 en
   `workers.dev` y medir el login protegido. Añadir R2 posteriormente, sin duplicar
   entornos permanentes. En Workers Logs consultar `$workers.cpuTimeMs`,
   `$workers.wallTimeMs`, `$workers.outcome`, errores `exceededCpu`, arranques y
   métricas D1. Los cronómetros JS y la emulación local no certifican la cuota real.
   No registrar secretos, correos, cookies, tokens ni URLs firmadas.

Muestra orientativa: 200 solicitudes por escenario SSR principal y caché, 100 para
lista y sesión, 30–50 por tipo de login, 10–20 por alta y cambio, 50 autorizaciones
de subida. Respetar límites de intentos. Informar mediana, p95, p99 solo si la muestra
es representativa, máximo, errores y latencia. Ampliar la muestra cuando sea preciso.

**Objetivos de validación antes del lanzamiento:** reconfirmar los límites Free (referencia: 10 ms de CPU/invocación,
128 MB, 100 000 solicitudes dinámicas/día). Objetivos p95: público ≤5 ms,
panel ≤7 ms, autenticación habitual ≤8 ms; p99 con margen bajo el límite y sin
fallos reproducibles. Si falla SSR, revisar importaciones, consultas, caché y
precomputación al publicar sin perder metadatos sociales. Para incidencias de login,
seguir los [criterios de revisión operativa](DECISION_1F_4E.md). Ante
incompatibilidad de D1, revisar adaptador y operaciones. No cambiar automáticamente
arquitectura, cuotas ni mecanismos de autenticación.

## Organización y dependencias previstas

```text
public/vendor/                       módulos 3D y mapas reproducibles
src/components/                      experiencia pública existente
src/components/admin/                formularios, listado, assets, publicación, usuarios
src/layouts/                         BaseLayout, AdminLayout, AuthLayout
src/lib/auth/                        server, permissions, email
src/lib/db/                          client y schema/{auth,projects,assets,index}
src/lib/projects/                    queries, service, publishing, slug, types
src/lib/storage/                     r2, uploads, validation, urls
src/pages/preview/[slug].astro       lectura de la versión publicada
src/pages/admin/                     login Google, account
src/pages/admin/users/               index, new
src/pages/admin/projects/            index, new, [id]/{edit,preview}
src/pages/api/auth/[...all].ts       Better Auth
src/pages/api/admin/                 projects, assets, users
src/styles/                          global.css y admin.css
src/middleware.ts, src/env.d.ts       protección administrativa y tipos
migrations/                          SQL generado y metadatos
tests/                               unit, integration, fixtures
```

Configuración prevista: `astro.config.mjs`, `drizzle.config.ts`, `wrangler.jsonc`
según compatibilidad, `.dev.vars.example` sin valores privados, `tsconfig.json`,
`package.json`, lockfile y documentación. Crear módulos solo cuando sean necesarios.

- Mantener Astro, Tailwind, plugin Vite y Montserrat. Incorporar `@astrojs/cloudflare`
  y retirar `@astrojs/vercel`. Declarar explícitamente `three` y
  `@google/model-viewer-effects` tras verificar la copia local; mantener inicialmente
  `@google/model-viewer` 4.1.0 y Three 0.172.0.
- `better-auth` para identidad; `drizzle-orm` para acceso tipado; `drizzle-kit`,
  Wrangler, TypeScript y `@astrojs/check` para migraciones y comprobaciones.
- Evaluar una sola opción de firma S3: `aws4fetch` o SDK S3 con presigner. Evaluar
  Vitest, integración Workers y Playwright según valor real. No incorporar un
  framework backend adicional, colas, microservicios ni transcodificación en Workers.

## Modelo preliminar y reglas de negocio

Identificadores propios como texto, fechas UTC, bytes enteros, referencias e índices.
Better Auth gestiona `user`, `account`, `session` y `verification`; no duplicar
credenciales. Los campos exactos dependen de la versión validada.

| Entidad | Campos principales |
|---|---|
| `projects` | `id`, `slug` único, `draft_revision_id`, `published_revision_id`, `created_by`, `updated_by`, `created_at`, `updated_at`, `published_at`, `archived_at` |
| `project_revisions` | `id`, `project_id`, `revision_number`, `edit_version`, `name`, `description`, autores y fechas |
| `assets` | `id`, `project_id`, `kind`, `storage_key` única, `original_name`, `mime_type`, `size_bytes`, dimensiones, `status`, `uploaded_by`, `created_at` |
| `revision_assets` | `revision_id`, `asset_id`, `role`, `position`, `alt_text` |
| `project_events` | `id`, `project_id`, `user_id`, `action`, `created_at` |

Indexar slug, fecha de modificación, relaciones y orden, claves de objetos, estados
pendientes, eventos por proyecto y fecha y sesiones según Better Auth. Validar que
revisiones y objetos pertenecen al proyecto. Detectar escrituras concurrentes con
`edit_version`. Derivar estado de las referencias, no duplicarlo en otra columna.

- **Acceso:** `admin` gestiona cuentas y revocación; `employee` carece de operaciones
  administrativas. Preautorizar correo en D1; tras validar la identidad de Google
  vincular un único `sub` al UUID interno. Ni el correo ni el rol se aceptan del cliente.
  Proteger cada petición por sesión, estado y rol. Mantener cookies seguras, CSRF,
  origen exacto y límites de intentos. En 1F.4D diseñar transferencia sin perder
  historial, desactivación con revocación y protección atómica del último administrador
  activo vinculado. Sin endpoint de alta inicial ni excepción permanente de administrador.
- **Panel:** reutilizar de Masgrafix la estructura de navegación, formularios,
  listado, mensajes y patrón de subida. No reutilizar sesión compartida, credenciales,
  cliente Supabase, arrays JSONB ni subida binaria por servidor. Generar slug normalizado,
  resolver colisiones y bloquear regeneración tras publicar. Autoría desde la sesión.
- **Medios:** `projects/{project-id}/{models|images|videos}/{asset-id}.{ext}`.
  Resolver URLs al presentar. Un bucket privado, autorización D1 por solicitud
  y entrega por el Worker con `no-store`. Límites: JPG/PNG/WebP 12 MiB, GLB 100 MiB,
  MP4 220 MiB. Validar contenido con lecturas acotadas según formato. Estados
  `pending`, `ready`, `failed`. Un GLB opcional y galerías ordenadas; primera foto
  como portada. Conservar originales; USDZ opcional de hasta 100 MiB.
- **Publicación:** crear borrador, reutilizar referencias de la revisión vigente,
  preparar y verificar objetos antes del cambio atómico en D1. Registrar evento e
  invalidar caché. Reintentos idempotentes y conciliación: R2 y D1 no comparten
  transacción. Descartar no altera lo publicado. No borrar objetos con referencias.
  Archivar no despublica. Sin caducidad de proyectos ni eliminación física habitual.
  La despublicación de la página no revoca por sí sola URLs públicas o copias descargadas.
- **Lectura:** contrato con `id`, `slug`, `name`, `description`, `modelUrl`, imágenes
  y vídeos ordenados. 200 publicado, 404 ausente o sin publicación, indisponibilidad
  temporal distinguible de 404, 401/redirección sin sesión, 403 sin permisos.
  Estáticos directos, HTML público con caché breve e invalidación; caché prolongada
  solo para URLs versionadas. Nada de caché compartida para panel, sesiones o firmas.

## Infraestructura manual, pruebas y recuperación

- **Local:** fixtures, build, tipado, D1 emulada, integridad SQL, flujos de identidad,
  permisos, concurrencia, errores de subida, publicación y comparaciones visuales.
  Pruebas unitarias de slugs, roles, formatos, URLs y portada; integración para
  migraciones, sesiones y fallos parciales; recorrido completo desde alta hasta
  republicación y despublicación.
- **Cloudflare:** confirmar Free y verificar `DB` y `MEDIA_BUCKET` conforme a
  [CI/CD](CI_CD.md). Publicación manual con autorización y permisos mínimos. Secretos
  solo en servidor. Conservar IDs públicos opcionales de GA4 y Clarity únicamente
  para la experiencia pública. Validar red real y AR física antes del lanzamiento.
- **Recuperación:** Time Travel de D1 no recupera binarios R2 eliminados.
  Mantener cuarentena mínima de siete días y conciliación en simulación por defecto.
  Revisar recuperación y seguridad antes de cargas reales y de producción.
- **Salida final:** demostrar login → crear → subir → previsualizar → publicar →
  compartir → revisar en móvil y AR → solicitar ajustes → editar sin afectar la
  versión vigente → republicar → recuperar desde respaldo. Revisar costes, reversión
  del despliegue y ausencia de dependencias del antiguo CMS.
