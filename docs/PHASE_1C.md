# E1 · Fase 1C — Better Auth en Astro, Workers y D1 local

Referencia: [Fase 1B](PHASE_1B.md), commit `4778953`. Todo el código está
en [experiments/cloudflare-poc](../experiments/cloudflare-poc/). La prueba
no requiere cuentas externas, recursos Cloudflare remotos ni proveedor de correo.

## Versiones y migración

Better Auth **1.7.31** (estable en npm al consultar), `@better-auth/core` y
`@better-auth/drizzle-adapter` 1.7.31, `@better-auth/utils` 0.5.3. El adaptador
oficial se importa desde `better-auth/adapters/drizzle`, proveedor SQLite con
`transaction: false`. Se mantienen Node 24.24.0, npm 11.21.3, Astro 7.5.3,
`@astrojs/cloudflare` 14.4.11, Wrangler 4.175.0, Drizzle ORM 0.45.4,
Kit 0.31.11 y TypeScript 6.0.3.

El CLI oficial generó `src/db/auth-schema.ts` desde `scripts/auth-config.ts`
y las opciones compartidas. Para regenerar en caso de cambiar el esquema,
revisar primero los cambios que se van a sobrescribir:

```sh
npm exec --yes --package=auth@1.7.31 -- auth generate --config scripts/auth-config.ts --output src/db/auth-schema.ts
npm run db:generate -- --name=auth
```

Kit generó `0001_auth.sql` y sus metadatos. Wrangler aplicó únicamente esa
migración a la base de la Fase 1B. Las 13 sentencias solo crean tablas e índices.
Los SHA-256 de los resultados completos ordenados por `rowid` coincidieron antes
y después para `projects`, `project_revisions` y `revision_assets`. Se conservaron
los diez proyectos, incluidos los nueve escenarios públicos.

| Tabla | Uso local |
|---|---|
| `user` | Correo único, nombre y rol adicional no editable desde el cliente |
| `account` | Cuenta `credential` con hash de Better Auth, vinculada al usuario |
| `session` | Token único, usuario, vencimiento y datos de sesión |
| `verification` | Identificador de verificación almacenado mediante la opción `hashed` |
| `rate_limit` | Contadores persistentes por clave de limitación |
| `mock_mail` | Solo para esta prueba: último token por destinatario cifrado mediante `symmetricEncrypt` de Better Auth; sin ruta HTTP de lectura |

Los timestamps de Better Auth se guardan en milisegundos, a diferencia de los
segundos del esquema experimental de proyectos. No se usan transacciones SQL
interactivas. El alta local asocia usuario y cuenta mediante un `batch()` por
persona. No se asume atomicidad de varios pasos internos de Better Auth: hay que
probar fallos intermedios y concurrencia antes de usarlos en producción.

## Configuración local y permisos

- `auth:setup` genera un secreto aleatorio en `.dev.vars` y credenciales
  sintéticas en `.wrangler/test-users.json`, con permisos `0600` al crearlos.
  Ambos están ignorados por Git. No se imprimen ni se incrustan en el JS.
  El plugin genera una copia de `.dev.vars` en `dist/server/` para preview.
  `postbuild` limita sus permisos a `0600`; no distribuir ese directorio.
  Se comprobó que el secreto no aparece en `dist/client`. Las tres rutas
  de archivos privados devolvieron 403 en desarrollo.
  Repetir la preparación no sustituye cuentas existentes. Conservar esos archivos
  junto con el estado local durante la prueba.
- Acceso manual en `https://127.0.0.1:8788/login` con el certificado local de
  Wrangler. La UI permite entrar, consultar sesión, probar permisos, visitar
  `/protected` y salir. El cliente automatizado acepta el certificado autofirmado
  únicamente en esa dirección de loopback.
- `disableSignUp: true` y lista explícita de POST: inicio, cierre, solicitud y
  confirmación de recuperación. No se publica el manejador completo, ni endpoints
  de alta, ni tokens en las respuestas JSON. Origen HTTPS exacto obligatorio,
  rechazo de `cross-site`, controles internos de Better Auth activos.
- Wrangler con `--local-protocol https` solo reenviaba el origen como HTTP y
  producía 403. Se añadió `--upstream-protocol https` para preservar HTTPS.
  Las pruebas públicas 1A/1B siguen en sus puertos HTTP originales.
- Sesión de una hora sin renovación automática. Cookie `__Secure-`, `Secure`,
  `HttpOnly`, `SameSite=Lax`, `Path=/`. Páginas protegidas y respuestas privadas
  usan `no-store`. La sesión se consulta en el servidor, no desde el rol del cliente.
- Máximo cinco intentos de login en diez segundos. Se usa `cf-connecting-ip`
  como cabecera de confianza en el experimento. Verificar el origen de esa
  cabecera y los contadores bajo concurrencia en el entorno final. Un entorno
  sin IP identificable puede compartir un único contador.

| Usuario sintético | `/protected` y sesión | `/api/access/admin` | `/api/access/owner` |
|---|---|---|---|
| Principal (`owner`) | 200 | 200 | 200 |
| Secundario (`admin`) | 200 | 200 | 403 |
| Empleado (`employee`) | 200 | 403 | 403 |
| Sin sesión | 401 | 401 | 401 |

## Contraseñas y recursos

El paquete instalado usa `scrypt` con `N=16384`, `r=16`, `p=1`, salida de 64
bytes, sal aleatoria de 16 bytes representada en hexadecimal, normalización
NFKC y comparación `timingSafeEqual`. El formato persistido es `sal:derivación`
en hexadecimal, sin parámetros incorporados. No se sustituyó el algoritmo ni
se rebajaron sus parámetros. La inspección de `dist/server` confirmó la
importación de `scrypt` de `node:crypto` con `nodejs_compat`, en lugar de
inferir la implementación a partir de la prueba de Node.

La memoria de trabajo estimada de scrypt (`128 × N × r`) es **32 MiB por
operación**; el código pasa `maxmem` de 64 MiB. Ninguna cifra es una medición
de la memoria total del isolate. Cloudflare documenta 128 MB por isolate,
compartidos por solicitudes concurrentes. No se puede deducir un número seguro
de operaciones simultáneas a partir del RSS del proceso local.

Better Auth permite configurar `emailAndPassword.password.hash/verify` y
documenta Argon2id con `@node-rs/argon2`. Esa biblioteca nativa de Node no es
una sustitución directa en Workers; Cloudflare no soporta `node:crypto.argon2`
ni `argon2Sync` según su guía. Ante falta de CPU, conservar la derivación
segura y evaluar con autorización otro presupuesto de CPU o un entorno de
ejecución separado para Better Auth. No se probó otro proveedor ni algoritmo.

## Resultados y límites de la validación

- `npm ci`: 392 paquetes. Se mantienen los avisos de obsolescencia de
  `@esbuild-kit` y `node-domexception` y los avisos de scripts de instalación.
  `npm run check`: 30 archivos, 0 errores, avisos o sugerencias.
  `tsc --noEmit` y `npm run build` correctos.
- `test:db`, `test:scale`, `npm test -- dev` y `test:restart` correctos.
  Se reconstruyeron las dos migraciones en una base vacía. Con 5.000 proyectos,
  `size_after` fue 1.515.520 bytes con las tablas nuevas vacías. Se mantuvieron
  las cuatro lecturas de la propuesta y 26 frente a 4.525 para cursor y offset.
  Se verificaron 19 solicitudes en desarrollo, 20 en cada arranque del build
  y la misma respuesta publicada antes y después de reiniciar.
- El logger de Drizzle de autenticación incrementa un contador por solicitud
  mediante `AsyncLocalStorage`, sin registrar SQL, parámetros ni credenciales.
  `X-Poc-Auth-Queries` fue cero en las rutas públicas probadas, incluso al abrir
  `completo` con la cookie de cada rol, y positivo al consultar una sesión
  válida. El contador mide solo el cliente de autenticación instrumentado.
  No se usa middleware global de sesión.
- `test:auth`: tres arranques HTTPS del build. Login correcto en los tres roles,
  usuario desconocido y contraseña incorrecta 401, alta pública 404, tres usuarios
  al finalizar. El sexto intento dentro de la ventana devuelve 429. La matriz
  de permisos se verificó por HTTP, directamente contra el servidor.
- Origen extraño, origen ausente y `Sec-Fetch-Site: cross-site` rechazados
  con 403. Cierre de sesión desde otro origen rechazado sin invalidar la sesión;
  cierre válido seguido de reutilización de cookie: 401. Cookie alterada: 401.
  Se comprobaron los atributos de `Set-Cookie`. No se automatizó un navegador.
- Las sesiones válidas sobrevivieron al reinicio. Para comprobar expiración se
  adelantó `expires_at` al pasado en D1 con Wrangler detenido, conservando la
  cookie original. El siguiente proceso denegó la consulta y la ruta protegida.
- Recuperación: respuesta pública idéntica para correo registrado y desconocido,
  un mensaje local para el empleado, token de 600 s consumido una vez, segundo
  uso 400. La sesión previa y la contraseña antigua dejaron de funcionar; la nueva
  contraseña funcionó. El script restaura el hash sintético original y elimina
  las sesiones de prueba. Al cierre: tres usuarios, tres cuentas, cero sesiones
  y buzón vacío. No se probó tiempo de entrega ni envío de correo externo.

## Mediciones locales

**El presupuesto de Workers Free no está validado.** La señal de riesgo más
clara es el coste de scrypt, incluso sin Astro ni D1. La referencia publicada
es 10 ms de CPU por solicitud en Free. No equiparar las cifras siguientes a
`$workers.cpuTimeMs` ni a `$workers.wallTimeMs` del servicio.

| Operación | Transcurrido mediana (ms) | p95 (ms) | CPU local mediana (ms) | p95 (ms) |
|---|---:|---:|---:|---:|
| Hash Better Auth, Node | 67,20 | 101,88 | 64,41 | 74,98 |
| Verificación, Node | 59,38 | 62,36 | 59,37 | 62,32 |
| Hash Better Auth, Worker aislado | 54,19 | 55,70 | 50 | 70 |
| Verificación, Worker aislado | 53,79 | 55,97 | 50 | 60 |
| Login válido, Astro + D1 | 61,72 | 121,78 | 70 | 110 |
| Login incorrecto, cuenta existente | 60,66 | 79,05 | 60 | 80 |
| Sesión existente | 9,13 | 14,19 | 10 | 20 |
| Página protegida SSR | 7,18 | 9,15 | 10 | 20 |

**Método:** macOS arm64, dos calentamientos excluidos y 30 muestras secuenciales
por fila. Mediana de las posiciones 15 y 16; p95 por rango más próximo (29).
`performance.now()` en el cliente mide el tiempo transcurrido, incluyendo HTTP
local y la recepción del cuerpo cuando corresponde. El Worker aislado usa
`better-auth/crypto`, un secreto sintético en memoria, HTTP local y la misma
fecha de compatibilidad y `nodejs_compat`; no recibe contraseñas del cliente.
La aplicación completa usa HTTPS con la limitación de intentos activa: hubo
seis respuestas 429 adicionales por serie de login, excluidas junto con las
esperas de 10,5 s antes de reintentar. Se midieron 30 éxitos y 30 rechazos 401.

CPU en Node: delta de `process.cpuUsage()` (usuario + sistema). En Workers:
delta de la suma del tiempo de proceso de los dos `workerd` locales del
experimento según `ps -axo time,comm` de macOS, muestreado antes y después de
cada operación. Incluye trabajo del emulador y procesos auxiliares; la resolución
por proceso es de 10 ms. Por ello no permite diferenciar con precisión operaciones
cercanas al límite Free, ni aislar el coste facturable del Worker de aplicación.
No se midieron picos de memoria, carga concurrente ni arranques fríos.

## Reproducción

En `experiments/cloudflare-poc/`, Node 24.24.0. Usar datos sintéticos aislados:
las pruebas modifican temporalmente el hash del empleado y revocan las sesiones
de las tres cuentas. No ejecutar dos servidores sobre la misma base.

```sh
export WRANGLER_SEND_METRICS=false ASTRO_TELEMETRY_DISABLED=1
npm ci --no-audit --no-fund
npm run db:migrate
# Solo en una base nueva, para crear las nueve propuestas y los borradores:
npm run db:seed
npm run auth:setup
npm run check
node_modules/.bin/tsc --noEmit
npm run test:db
npm run test:scale
npm run dev
# En otra terminal: npm test -- dev
# Detener dev con Ctrl+C o node_modules/.bin/astro dev stop si quedó en segundo plano.
npm run build
npm run test:restart
npm run test:auth
```

Para repetir mediciones usar solo un servidor a la vez, sin otras solicitudes
ni instancias `workerd` del proyecto. El muestreo de CPU requiere macOS y el
formato de `ps` indicado. En cada caso iniciar el servidor y ejecutar el cliente
en otra terminal desde el mismo directorio:

| Servidor local | Cliente |
|---|---|
| `npm run kdf:preview` (8789) | `npm run bench:kdf` |
| `npm run auth:preview` (8788) | `npm run bench:auth` |

Detener cada servidor al terminar. El benchmark crea sesiones válidas; para
limpiarlas y comprobar de nuevo el flujo esperar a que expiren las ventanas de
limitación (60 s sin actividad) y ejecutar `npm run test:auth`. No cambiar
`.dev.vars` sin reconstruir el artefacto.

**Recomendación:** mantener los parámetros predeterminados. Antes de decidir
sobre Workers Free, medir en un entorno autorizado CPU, duración, memoria,
errores y concurrencia con el mismo build y separar el coste de D1 del de
derivación. Probar además recuperación concurrente, fallos parciales y la
integración de correo elegida. No se ha ejecutado ninguna prueba remota.

## Fuentes oficiales

- Better Auth: [Astro](https://www.better-auth.com/docs/integrations/astro),
  [Drizzle](https://www.better-auth.com/docs/adapters/drizzle),
  [correo, contraseña y recuperación](https://www.better-auth.com/docs/authentication/email-password),
  [seguridad](https://www.better-auth.com/docs/reference/security),
  [cookies](https://www.better-auth.com/docs/concepts/cookies) y
  [limitación de intentos](https://www.better-auth.com/docs/concepts/rate-limit).
- Cloudflare: [compatibilidad criptográfica](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/),
  [límites de Workers](https://developers.cloudflare.com/workers/platform/limits/),
  [métricas](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/)
  y [transacciones en D1](https://developers.cloudflare.com/d1/sql-api/sql-statements/#transactions).
