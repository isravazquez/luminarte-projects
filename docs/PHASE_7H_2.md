# 7H.2 · Inventario aprobado, 29 de diciembre de 2026

Referencia de código `5fba061`. Inventario de sólo lectura; no acredita el estado
en una fecha posterior. Las 24 decisiones de 7H.1 siguen vigentes.

## Evidencia automatizada

- Worker `luminarte-projects`, dominio `luminarte-projects.luminarte.workers.dev`,
  tres versiones, versión 3 `b8eddd2e` al 100 %, compatibilidad `2026-12-10`.
  `ASSETS`, `DB`, cliente y secreto Google, `VALIDATION_ORIGIN`, `VALIDATION_GATE`
  y `VALIDATION_AUTH_SECRET`. Sin binding R2. Login y dos propuestas sintéticas
  con noindex y no-store; dos GLB idénticos a las referencias.
- Cuenta, D1, cliente Google y origen coincidentes entre Worker y entorno GitHub.
  Wrangler local devolvió 10000 para D1, Time Travel y R2; no se ampliaron permisos.
- Repositorio público, rama predeterminada `main`, CI satisfactoria en `5fba061`,
  cuatro jobs. Entorno `cloudflare-validation` sólo para `refactor/cloudflare`,
  cuatro secretos y cuatro variables; sin secretos ni variables globales de Actions.
  Sin protección de ramas, sin revisor obligatorio y con bypass administrativo.
  Acciones oficiales fijadas por SHA en los workflows, no exigido globalmente.

## Confirmaciones del operador en los paneles

| Recurso | Estado |
| --- | --- |
| Workers | Free. Tres invocaciones, tres HTTP 200, 0 % errores. CPU mostrada 17 ms y Wall Time 407 ms. Intervalo y estadístico desconocidos: no inferir promedio, p95 ni viabilidad. |
| D1 | Cinco bases, 741,38 kB en conjunto. Existe `luminarte-projects-db`, no `luminarte-projects-app-db`. Cuatro bases ajenas excluidas. |
| Esquema experimental | `0000_baseline.sql`, `0001_auth.sql`, `0003_google.sql`; `quick_check` ok, `foreign_key_check` vacío. Dos proyectos, dos revisiones, tres asociaciones multimedia. |
| Identidad | Un usuario, una cuenta, cero sesiones. Administrador activo verificado y vinculado a Google, sin contraseña ni tokens OAuth persistidos. |
| Recuperación | Time Travel 7 días; bookmark privado conservado, sin ampliación de retención. Respaldo SQL adicional y prueba de restauración pendientes. |
| R2 | Paid activo, 0 USD; 320 operaciones B, 0,03 GB-mes, 882 objetos y 861,76 MB en dos buckets de SaveTheDate. `luminarte-projects-media` todavía no existe. |
| Permisos | Token de cuenta de validación: D1 Write y Workers Scripts Write, alcance de cuenta, sin R2 explícito. Vence 22/01/2027 23:59:59 CST. No ampliar por anticipado. |
| Google | Luminarte Projects Validation, cliente web externo, un usuario de prueba autorizado. `openid`, `userinfo.email`, `userinfo.profile`, sin permisos sensibles ni restringidos. |

Callback exacto `https://luminarte-projects.luminarte.workers.dev/api/auth/callback/google`.
Dominio autorizado `luminarte.workers.dev`. Correos de soporte y desarrollo configurados.
Estado aparentemente de pruebas; confirmar publicación, marca, logotipo, web,
privacidad y condiciones antes de producción.

## Dictamen

Favorable para [7H.3 local](PHASE_7H_3.md). Workers Free y D1 Free; R2 Standard
privado con ubicación automática y franquicia compartida. Excluir completamente
SaveTheDate de credenciales, operaciones y mantenimiento. Antes del uso real,
comprobar consumo diario Workers/D1, clase A, cuotas compartidas, vigencia
del token, permisos mínimos del binding y recuperación. No hay aprobación de
cambios remotos, publicación OAuth, Workers Paid ni Access.
