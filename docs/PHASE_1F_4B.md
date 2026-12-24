# 1F.4B · Google OAuth/OIDC en el Worker de validación

**24 de diciembre de 2026 · Solo local.** Rama `refactor/cloudflare`, base `9ad3824` según Git local. Node 24.24.0, Astro 7.5.3, adaptador Cloudflare 14.4.11, Wrangler 4.175.0, Drizzle ORM 0.45.4, Better Auth 1.7.31 Minimal estático. Sin cambios de versiones. No se han utilizado credenciales de Google ni se ha consultado la infraestructura. El despliegue anterior no contiene estos cambios.

## 1F.4B.1–3 · Identidad

- Se retiraron el acceso por contraseña, recuperación y altas de operador en la PoC. Los ensayos históricos KDF quedan aislados. `staging` solo sirve fixtures. El laboratorio multimedia usa sesiones de prueba inyectadas en D1 efímera desde el test, sin endpoint para emitirlas. El flujo de Google se verifica en el artefacto `validation`, no con `astro dev`.
- El servidor construye la petición social; el formulario no acepta parámetros del usuario. Google solicita `openid email profile`, sin acceso offline ni scopes acumulados. Better Auth gestiona código, PKCE S256, estado asociado al navegador, cuenta y sesión. No se exponen endpoints de tokens, enlace, registro ni otros proveedores.
- En esta versión el `getUserInfo` de Google decodifica el JWT del intercambio de código. El hook propio exige antes `verifyGoogleIdToken` del mismo paquete (RS256/JWKS, emisor Google, audiencia, vigencia y antigüedad). También comprueba `azp` si existe, `sub`, `exp` y `email_verified === true`. No se admite un ID token enviado por el navegador. Google Testing no sustituye a la autorización local.
- Se busca primero `(google, sub)` activo. Un correo distinto con el mismo sujeto verificado no cambia el UUID ni el correo guardado. Un nuevo sujeto solo puede reclamar un Gmail preautorizado, en minúsculas, sin transformar alias o puntos. Gmail es el único dominio inicial de esta validación. Antes de admitir Workspace o direcciones externas habrá que definir prueba de titularidad y política de `hd`.
- Sin `requireLocalEmailVerified=false`, sin altas ni enlace automático de Better Auth. `D1.batch` inserta desde el usuario pendiente y activa exclusivamente por el ID de la nueva cuenta. Si falla la activación, revierte el lote. Si el vínculo queda confirmado pero falla la sesión posterior, se puede repetir el login del mismo sujeto. La sesión no forma parte del lote. El hook de sesión exige el UUID autorizado en esa petición y vuelve a comprobar acceso. Ni la cuenta ni el perfil se actualizan desde tokens en logins posteriores. Se verifica en D1 la ausencia de contraseña, access, refresh e ID tokens.

## 1F.4B.4 · D1 y procedimiento futuro, pendiente de aprobación

1. Confirmar Worker, UUID y subdominio de [CI/CD](CI_CD.md); guardar bookmark y hora antes de cualquier cambio. Contrastar solo en lectura el historial `0000_baseline.sql`, `0001_auth.sql` sin `mock_mail`, integridad, ejemplos, ausencia de usuarios, cuentas, sesiones y verificaciones y ausencia de duplicados. Detenerse ante diferencias.
2. Revisar y autorizar por separado **solo** `0003_google.sql` y el registro correspondiente en `d1_migrations`. SHA-256 `e180d81b6b11bbf9829e1acc9b1e12f985246eb233d18ce9af7a838b3695e89e`. Se usó `ALTER TABLE ADD COLUMN` con `CHECK` y valor predeterminado `disabled` en vez de reconstruir `user`. Índices únicos `(provider_id,account_id)` y `(user_id,provider_id)`. No aplicar `0002_media.sql`, los SQL de ejemplos ni el directorio local completo. El workflow preparado solo comprueba el resultado, no aplica el cambio. La operación remota requerirá su propio procedimiento aprobado.
3. Verificar esquema, historial, `foreign_key_check`, `quick_check` y referencias públicas. Solo con autorización adicional preparar `validation/bootstrap.sql` con un UUID v4 nuevo como parámetro `?1` (plantilla, no script de despliegue). Esperar exactamente una fila `admin`, `pending`, `0`, para `luminarte.mx@gmail.com`. No marcar el correo verificado a mano ni insertar cuenta o sesión. Una segunda ejecución no debe afectar filas. La comprobación de este correo en el preflight es temporal, no una excepción en el Worker.
4. Tras un futuro acceso autorizado, confirmar UUID inalterado, una sola cuenta de Google, `active`, correo verificado y ausencia de tokens persistentes sin imprimir datos personales. No promover nunca al primer visitante. El preflight admite cero usuarios o solo ese administrador pendiente/activo. Adaptarlo antes de habilitar más usuarios en 1F.4D.

## 1F.4B.5–6 · Rutas y sesión

`GET /login` sirve un formulario HTML sin scripts ni secretos incorporados. `POST /login` comprueba la clave privada en tiempo constante. El ticket `__Host-validation` dura 15 minutos, firmado con HMAC de origen y vencimiento, sin el secreto original. `Secure`, `HttpOnly`, `SameSite=Lax`, sin dominio. Al caducar, volver a introducir la clave para operar o cerrar sesión. La puerta temporal no concede permisos por sí misma.

| Ruta | Control |
|---|---|
| `GET /preview/ar-lit`, `/preview/ar-plain` | SSR público, sin query ni autenticación |
| `POST /api/auth/sign-in/social` | Formulario vacío, origen exacto, puerta válida, destino fijo Google |
| `GET /api/auth/callback/google` | Única excepción para query; parámetros acotados y sin duplicados, estado y código o cancelación, puerta válida |
| `GET /api/auth/session`, `/protected` | Sesión D1 de una hora sin refresco ni caché; cuenta activa y rol admitido |
| `GET /protected/admin` | Además, rol `admin`; empleado recibe 403 |
| `POST /api/auth/sign-out` | Origen y puerta; verifica la sesión anterior antes de devolver éxito y borrar cookies |

Límites Better Auth por IP: cinco inicios en diez segundos, quince callbacks por minuto. Las solicitudes privadas sin puerta reciben 404. El formulario inicial de la puerta usa la clave aleatoria de 256 bits; no tiene contador propio. La caducidad de la puerta no revoca la sesión en D1. Deshabilitar bloquea el uso; la revocación permanente requiere eliminar también las sesiones antes de reactivar. El panel, transferencia y protección atómica del último administrador corresponden a 1F.4D.

## 1F.4B.7 · Evidencia local

Desde `experiments/cloudflare-poc` con Node 24, dependencias y assets sincronizados. Para el laboratorio completo utilizar estado nuevo y aislado, sin heredar `.dev.vars` ni usuarios de pruebas anteriores.

- `npm run db:migrate`, `db:seed`, `auth:setup`, `db:viewer`, `check`, `node_modules/.bin/tsc --noEmit`, `npm run build`, `test:db`, `test:scale` (5.000), `test:restart`, `test:presign` y `test:media`: satisfactorios. Se corrigió la expectativa de cuatro migraciones del laboratorio. Multimedia con R2 emulado, hasta 100 MB; requiere FFmpeg local. La variante de staging aislada también pasó preparación, dry-run y `staging:test` sin login.
- `node --test validation/preflight.test.mjs validation/http.test.mjs`: 8/8. Smoke simulado de 13 rutas, propagación y fallos. Actualización del esquema anterior con dos propuestas, dos revisiones, tres recursos y dos contadores preservados; bootstrap único. YAML y sintaxis Bash de ambos workflows comprobados localmente. No se ejecutó el runner de GitHub.
- `npm run validation:build`, `node validation/migrate.mjs --local initialize`, `node validation/migrate.mjs --local verify`, `npm run validation:test`: correctos. Solo `0000`, `0001` filtrada y `0003`. Sin R2 en este artefacto. Red de Miniflare interceptada, Google y JWKS simulados con clave efímera. El build local avisa de la ausencia intencionada de secretos.
- Casos cubiertos: origen y ticket incorrectos o caducados, inyección de proveedor, rol, registro y destino, correo no verificado, alta no autorizada, firma, audiencia, emisor y expiración inválidos, estado ausente/alterado/reutilizado, cancelación, código incorrecto, PKCE, callback concurrente con sujetos distintos, persistencia tras reinicio, permisos, caducidad, bloqueo, revocación, reutilización de cookie y 429. Fallo inducido durante activación: sin cuenta ni sesión. Fallo de borrado en logout: 503 y sesión aún válida; al reintentar tras retirar el fallo, eliminación y 401 al reutilizarla.
- Prueba adicional en Chromium por HTTPS con resolución a loopback y proveedor simulado: formulario, puerta, redirección a Google, retorno desde otro origen, protegido 200, salida y cero sesiones. No acredita la configuración real de Google.
- [Protocolo visual](PHASE_1E.md), Chromium y WebKit: siete de ocho pares con cero píxeles distintos en la primera pasada; Chromium `off` presentó 151/1.296.000, máximo un nivel por canal, región x=758–860, y=300–330. Al repetir ese caso: cero. Sin cambio visual reproducible. Pasaron visor, interacción táctil, zoom, giro, Bloom, galería, errores GLB y exportación USDZ. AR física no verificada.

## 1F.4B.8 · Coste local y decisión pendiente

`npm run bench:auth` después del build de validación (macOS y Python 3). Diferencia de tiempo de usuario y sistema de procesos hijos `workerd` por `proc_pid_rusage` y `mach_timebase_info`. Incluye emulación D1 y trabajo del runtime; excluye CPU del proveedor en Node. Tiempo transcurrido del cliente local con `performance.now()`. Últimas 25 muestras por operación, rango más próximo, sin descartar picos en esa ventana. Nuevas invitaciones sintéticas para las primeras vinculaciones. `node validation/test.mjs --queries` ejecuta por separado un proxy de prueba sobre el binding: cuenta `prepare()`, no filas ni viajes a red; no intercepta el binding importado por Astro.

| Operación | CPU P50/P95 ms | Tiempo local P50/P95 ms | prepare() |
|---|---:|---:|---:|
| SSR consecutivo | 3,10 / 4,57 | 3,22 / 3,67 | 1 lectura por código |
| Inicio | 2,99 / 4,23 | 3,78 / 4,76 | 3 |
| Callback con vínculo y sesión | 7,76 / 9,98 | 9,67 / 12,38 | 14 |
| Callback vinculado y sesión | 7,44 / 9,32 | 9,02 / 10,29 | 12 |
| Callback denegado | 6,25 / 9,05 | 8,10 / 10,96 | 10 |
| Sesión | 2,57 / 5,38 | 2,87 / 7,11 | 3 |
| Protegida | 3,10 / 6,39 | 3,07 / 5,93 | 3 |
| Logout | 5,06 / 7,93 | 5,78 / 7,94 | 8 |

Una observación de arranque de Miniflare: CPU 126,12 ms / tiempo 144,01 ms. Primer SSR: 12,33 / 13,17 ms. No son CPU de un isolate remoto ni Startup Time de publicación. La creación de sesión se mide dentro del callback. Una corrida exploratoria previa con otra secuencia y tareas concurrentes registró P95 de 21,06 ms en callback vinculado y 11,27 ms en logout; la variabilidad importa. El P95 posterior de 9,32 ms tampoco deja el margen buscado de 8 ms. No extrapolar una mejora porcentual frente a las contraseñas medidas en Cloudflare.

Wrangler dry-run: 1.712,75 KiB frente a 1.704,83 (+7,92), gzip 419,37 frente a 416,68 (+2,69), entrada 1.062.252 bytes, 13 módulos, sin implementación Kysely. Los textos del inicializador Minimal que mencionan Kysely no son la dependencia.

**Pendiente:** en 1F.4C, solo tras aprobación, configurar las dos entradas Google de [CI/CD](CI_CD.md), revisar recuperación y autorizar separadamente migración, alta y publicación manual con `initialize_d1=false`. Confirmar redacción de query y no exportar HAR, cuerpos, cookies, códigos ni tokens. Medir inicio, primera vinculación (una vez), callbacks sucesivos, rechazo, sesión, protegido, logout y SSR alternado. Registrar UTC, ruta sin query, estado, Ray ID, versión, CPU, wall time, outcome, cliente, D1 y arranques identificables. Separar muestras esporádicas y consecutivas, respetar 429 y detenerse ante 1102, `exceededCpu`, `exceededMemory` o 5xx. Un HTTP 200 no certifica el límite. Decidir Workers Free en 1F.5 con datos reales; sin nuevas optimizaciones por ahora.

## Inventario de cambios locales

`M` modificado, `A` nuevo sin seguimiento, `D` retirado. Se excluyen los dos archivos locales preexistentes `src/components/Footer.ts` y `experiments/cloudflare-poc/validation/measure.mjs`. No usar los modos históricos de contraseña de este último.

```text
M .github/workflows/cloudflare-ci.yml
M .github/workflows/cloudflare-deploy.yml
M docs/CI_CD.md
M docs/IMPLEMENTATION_PLAN.md
A docs/PHASE_1F_4B.md
A experiments/cloudflare-poc/migrations/0003_google.sql
A experiments/cloudflare-poc/migrations/meta/0003_snapshot.json
M experiments/cloudflare-poc/migrations/meta/_journal.json
M experiments/cloudflare-poc/package.json
M experiments/cloudflare-poc/scripts/bench.ts
D experiments/cloudflare-poc/scripts/client.ts
M experiments/cloudflare-poc/scripts/https-server.ts
M experiments/cloudflare-poc/scripts/scale.ts
M experiments/cloudflare-poc/scripts/setup.ts
D experiments/cloudflare-poc/scripts/test-auth.ts
M experiments/cloudflare-poc/scripts/test-media.ts
M experiments/cloudflare-poc/scripts/viewer-assets.ts
M experiments/cloudflare-poc/src/auth/options.ts
M experiments/cloudflare-poc/src/auth/server.ts
M experiments/cloudflare-poc/src/db/auth-schema.ts
M experiments/cloudflare-poc/src/pages/api/access/[scope].ts
M experiments/cloudflare-poc/src/pages/api/auth/[...action].ts
M experiments/cloudflare-poc/src/pages/api/media.ts
M experiments/cloudflare-poc/src/pages/files.astro
M experiments/cloudflare-poc/src/pages/login.astro
M experiments/cloudflare-poc/staging/fixtures.mjs
D experiments/cloudflare-poc/staging/operator.mjs
M experiments/cloudflare-poc/staging/prepare.mjs
M experiments/cloudflare-poc/staging/test.mjs
M experiments/cloudflare-poc/staging/validate.mjs
M experiments/cloudflare-poc/staging/worker.ts
M experiments/cloudflare-poc/staging/wrangler.json
M experiments/cloudflare-poc/validation/auth.mjs
A experiments/cloudflare-poc/validation/bootstrap.sql
A experiments/cloudflare-poc/validation/cpu.mjs
M experiments/cloudflare-poc/validation/http.mjs
M experiments/cloudflare-poc/validation/http.test.mjs
M experiments/cloudflare-poc/validation/migrate.mjs
M experiments/cloudflare-poc/validation/preflight.mjs
M experiments/cloudflare-poc/validation/preflight.test.mjs
M experiments/cloudflare-poc/validation/test.mjs
M experiments/cloudflare-poc/validation/worker.ts
M experiments/cloudflare-poc/validation/wrangler.json
```
