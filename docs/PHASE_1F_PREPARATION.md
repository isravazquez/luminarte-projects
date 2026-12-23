# 1F.1 · Preparación de staging en Workers Free

**22 de diciembre de 2026 · rama `refactor/cloudflare` · base `6895d09`.**
Solo se hicieron comprobaciones locales y consultas de documentación pública. Sin login en Cloudflare, recursos, cambios DNS, suscripciones ni despliegue. La sección 1F.2 es una guía futura, no un registro de acciones ejecutadas.

## 1. Qué se preparó

Todo el código está en [experiments/cloudflare-poc/staging](../experiments/cloudflare-poc/staging/). Node 24.24.0, npm 11.21.3, Wrangler 4.175.0, Astro 7.5.3, adaptador 14.4.11, Better Auth 1.7.31 y versiones gráficas de [1E](PHASE_1E.md). No se añadieron paquetes.

| Recurso | Nombre propuesto | Acceso |
|---|---|---|
| Worker | `luminarte-projects-staging` | HTTPS `https://luminarte-projects-staging.<subdominio-cuenta>.workers.dev` |
| D1 `DB` | `luminarte-projects-staging-db` | Nueva, sin importar datos locales |
| R2 `MEDIA_PRIVATE` | `luminarte-projects-staging-private` | Sin acceso anónimo; originales y `pending/` |
| R2 `MEDIA_PUBLIC` | `luminarte-projects-staging-public` | Bucket cerrado; solo lecturas de publicados a través del Worker |

`workers.dev` da HTTPS sin tocar los dominios de Luminarte. Es público, no ofrece privacidad por llevar “staging” en el nombre. No asociar rutas, dominios, `r2.dev`, preview URLs ni datos de clientes. Limitar el tiempo de apertura. Los visores nativos necesitan descargar el GLB sin las cookies del operador; una pantalla de Cloudflare Access sobre todo el sitio impediría probar ese flujo. Esta prueba no mide CDN en dominio propio.

El proyecto de desarrollo sigue con su `wrangler.jsonc` y `dist/`. Ese build tiene rutas de diagnóstico y puede incluir `.dev.vars` en el directorio del servidor: **no desplegarlo**. La plantilla `staging/wrangler.json` no es el archivo de despliegue. `staging/prepare.mjs` genera un proyecto separado en `.wrangler/staging-build/` (ignorado), sin heredar variables ni configuración de Cloudflare del usuario durante la compilación. Usa lista de fuentes permitidas, recorta la migración y el esquema del buzón de prueba, excluye mapas, genera tipos, ejecuta Astro Check, build, verificaciones y `wrangler deploy --dry-run` sobre el resultado del adaptador. Solo `dist/client` y los módulos de `dist/server` de **ese proyecto** forman el artefacto.

### Reproducción sin Cloudflare

Desde `luminarte-projects/experiments/cloudflare-poc/`, con la historia Git requerida por 1E:

```sh
export WRANGLER_SEND_METRICS=false ASTRO_TELEMETRY_DISABLED=1
npm ci --no-audit --no-fund
npm run staging:prepare
npm run staging:test
npm run test:presign
```

Sin argumentos, el UUID es un marcador y `STAGING_ORIGIN` acaba en `.invalid`. Se esperan avisos de ausencia de `STAGING_AUTH_SECRET` y `STAGING_GATE`. No resolverlos con los valores de desarrollo. El emulador Miniflare de Wrangler sustituye el origen en memoria, con tráfico saliente bloqueado y secretos aleatorios por ejecución. No se ejecuta ningún script remoto desde npm.

### Evidencia local

| Comprobación | Resultado |
|---|---|
| Astro Check de staging / local | 23 / 54 archivos, sin errores, advertencias ni sugerencias |
| Wrangler dry-run | 24 módulos; 2.310.779 bytes, **2.256,62 KiB**; gzip **517,49 KiB** |
| Estáticos | 49 archivos, máximo 884.102 bytes; no se incluyen capturas, GLB, videos, secretos ni mapas |
| D1 aislada | Tres migraciones, cero usuarios iniciales; operador efímero creado solo para la prueba |
| SSR | Ambas propuestas 200 con `noindex`, referencias correctas y sin cabeceras de diagnóstico |
| R2 emulado | Tres pares original/publicado con SHA-256, GET completo, HEAD, 206 y bytes exactos; claves privadas 404 |
| Autenticación | Origen incorrecto, puerta incorrecta, registro y recuperación bloqueados. Login 200, sesión 204, logout 200 y sesión revocada 401 |
| Regresión | `test:restart` local correcto; `test:presign` preparó los ocho formatos sin conexión |

La prueba ejecuta el Worker compilado con bindings en memoria. No valida el enrutador estático del edge ni la aceptación de los secretos, firmas o recursos por Cloudflare. Los modos remotos de `validate.mjs` y la CLI de `operator.mjs` se revisaron sintácticamente; no se ejecutaron contra servicios.

## 2. Superficie y secretos

- El Worker solo admite el host HTTPS exacto configurado, sin query, `GET /preview/ar-lit` y `/preview/ar-plain`, y `GET/HEAD/OPTIONS /media/published-{uuid}.glb|mp4`. La lectura exige clave vinculada a un proyecto publicado. Los recursos estáticos (fuentes, CSS, marca y módulos) se sirven antes del Worker. No hay panel ni carga a través del Worker.
- Fuera del build: `/`, `/ssr`, `/api/health`, `/api/access/*`, `/protected`, `/login`, `/files`, `/api/media`, simulación `/preview/error`, rutas de recuperación, registro, buzón, benchmarks KDF, rutas SVG de prueba, CRUD, GC y seeds locales. No se copian `.dev.vars`, `.env*`, `test-users.json`, scripts de prueba ni estado local. No usar `auth:setup`, `db:seed`, `db:viewer`, volcados o sesiones de la PoC para poblar staging.
- Solo para medición: `POST /api/auth/sign-in/email`, `GET /api/auth/session` y `POST /api/auth/sign-out` requieren `X-Staging-Secret`. POST exige mismo origen y JSON. Sin la clave no se invoca Better Auth. Se conservan scrypt y las opciones de seguridad de 1C. Las respuestas no devuelven tokens JSON. La puerta no sustituye la contraseña ni el rate limit.
- `STAGING_ORIGIN` es pública. `STAGING_AUTH_SECRET` y `STAGING_GATE` son secretos obligatorios, independientes, de alta entropía (generar 32 bytes aleatorios por valor y codificar en hex). No se usan los secretos locales como alternativa. Si faltan o coinciden, se deniega autenticación. El operador nuevo tiene rol `employee`, correo controlado y contraseña exclusiva, sin ruta para crearlo desde Internet. Las propuestas contienen datos de prueba, no usuarios incorporados.
- Las claves S3 **no van al Worker**. El futuro firmante de laboratorio es un proceso local externo al navegador, con token temporal limitado al bucket privado. No hay endpoint de firma expuesto. `--remote-put` es una prueba del transporte y CORS, no del flujo editorial completo.

## 3. Límites, activación y coste

Según la documentación oficial consultada, Workers Free admite **64 MiB sin comprimir** por Worker, sin un tope gzip independiente. El tamaño de referencia es `Total Upload`. Los estáticos admiten 20.000 archivos de hasta 25 MiB cada uno. El artefacto cumple estos tres límites estáticos. La configuración declara una variable y dos secretos frente a 64 variables permitidas. Repetir el dry-run con el UUID y origen definitivos.

| Servicio | Activación y límites relevantes |
|---|---|
| Workers Free y `workers.dev` | Cuenta verificada, plan Free por defecto, elegir o confirmar subdominio. No requieren contratar Workers Paid ni tarjeta para el uso básico gratuito. 100.000 solicitudes dinámicas/día UTC, 10 ms CPU por invocación, 128 MB por isolate, 1 s de arranque, 50 subrequests por solicitud. Los estáticos servidos sin Worker no gastan invocaciones. |
| D1 Free | Disponible con Workers Free sin suscripción de pago independiente. 500 MB por base, 5 GB por cuenta, 5 millones de filas leídas y 100.000 escritas al día, 50 consultas por invocación. Las filas de índices también pueden contar. |
| Workers Logs | Habilitado para el experimento, muestreo 100 %. Observabilidad Free comparte 0,5 GB de ingestión diaria y siete días de retención. No requiere Logpush de pago. |
| R2 Standard | **Requiere activar suscripción R2 y completar checkout**, aunque se use la franquicia. Prever perfil de facturación y método de pago aceptado (tarjeta o alternativa disponible, p. ej. PayPal). Confirmar requisitos concretos en el panel. No requiere subir Workers a Paid. 10 GB-mes, 1 millón de operaciones A y 10 millones B al mes; egreso R2 gratuito. El exceso puede facturarse. No elegir Infrequent Access para esta prueba. |

Son cuotas compartidas con el resto de la cuenta. Revisar consumo previo, límites y precios al autorizar 1F.2. No considerar las alertas de uso un límite duro de gasto. Si no se autoriza el alta de R2, detener el ensayo integrado antes de crear recursos. No se pudo inspeccionar la situación de facturación de la cuenta sin iniciar sesión.

**Pendiente:** el dry-run no certifica CPU, memoria, arranque real ni admisión remota. En [1C](PHASE_1C.md) scrypt rondó 50 ms locales, un riesgo frente a 10 ms. Si falla, registrar el resultado sin rebajar parámetros, cambiar el plan ni asumir que la latencia HTTP equivale a CPU.

## 4. Guía futura 1F.2 — no ejecutada

### A. Acciones manuales del titular

1. Elegir la cuenta, preferiblemente aislada, comprobar Workers Free, habilitar MFA y confirmar que los cuatro nombres están disponibles. Si existen, no reutilizarlos ni borrarlos. Anotar ID de cuenta y subdominio `workers.dev` sin cambiar uno ya utilizado.
2. Revisar perfil de facturación, uso y franquicias. Autorizar y completar el checkout de R2 solo si se acepta la facturación potencial. Ningún cambio DNS.
3. Autorizar Wrangler mediante login interactivo en navegador o token limitado a la cuenta de pruebas para Workers, D1 y R2. No enviar credenciales por chat. El titular completa el consentimiento. Para analíticas basta el panel; automatizarlas requeriría permisos de lectura adicionales.
4. Crear fuera del repositorio un directorio privado `S` con permisos 0700, archivos JSON 0600 y gestor de secretos. `worker.json`: claves `STAGING_AUTH_SECRET` y `STAGING_GATE`. `operator.json`: `email`, `password` (nueva, aleatoria, ≥24 caracteres) y `gate` (valor de `STAGING_GATE`). No poner secretos en el historial, argumentos, URLs, variables `PUBLIC_*` ni archivos del build.
5. Solo una vez creado el bucket privado, emitir un token S3 **Object Read & Write** para ese único bucket, no un token administrativo. Guardar `account` (ID de cuenta), `accessKeyId` y `secretAccessKey` en `S/r2.json`. Revocarlo al acabar el ensayo PUT.

### B. Operaciones posibles con Wrangler, solo tras autorización

Desde la PoC, con Node 24, usar rutas explícitas. `S` debe apuntar al directorio privado externo. `B` es generado y **se reemplaza entero en cada preparación**. Nunca usar un `wrangler deploy` sin configuración.

```sh
umask 077
W="$PWD/node_modules/.bin/wrangler"
B="$PWD/.wrangler/staging-build"
T="$PWD/staging/wrangler.json"
PRIV=luminarte-projects-staging-private
PUB=luminarte-projects-staging-public
DB=luminarte-projects-staging-db
"$W" login
"$W" whoami
# Confirmar cuenta y ausencia de colisiones en el panel antes de crear.
"$W" d1 create "$DB" --no-update-config --config "$T"
"$W" r2 bucket create "$PRIV" --no-update-config --config "$T"
"$W" r2 bucket create "$PUB" --no-update-config --config "$T"
```

Registrar nombres e ID de D1 de esta ejecución. Establecer `SUBDOMINIO` al segmento anterior a `.workers.dev` de la cuenta y `D1_UUID` al UUID nuevo. No usar el ID de cuenta como UUID de D1.

```sh
npm run staging:prepare -- "$SUBDOMINIO" "$D1_UUID"
npm run staging:test
C="$B/dist/server/wrangler.json"
"$W" d1 migrations apply "$DB" --remote --config "$C"
"$W" d1 execute "$DB" --remote --config "$C" --command 'SELECT count(*) FROM user'
```

Continuar solo si la cuenta, los dos buckets, el UUID, origen, nombres y tamaño del dry-run son correctos y hay cero usuarios. Las migraciones provienen de `B/migrations`, no de la base local. Guardar `objects.json` en `S` para retirada; no regenerarlo a mitad de prueba.

```sh
cp "$B/objects.json" "$S/objects.json"
node staging/operator.mjs < "$S/operator.json" > "$S/operator.sql"
"$W" d1 execute "$DB" --remote --config "$C" --file "$S/operator.sql"
rm "$S/operator.sql"
"$W" r2 bucket cors set "$PRIV" --file "$B/cors.json" --config "$C"
"$W" r2 bucket cors list "$PRIV" --config "$C"
```

`operator.sql` contiene el hash, nunca la contraseña en claro. La política CORS permite solo el origen exacto, PUT y `Content-Type`; expone `ETag` y usa 60 s de caché de preflight. No aplicar esa política al bucket publicado.

Para cada una de las tres filas de `objects.json` asignar `NAME`, `DRAFT`, `KEY`, `MIME` desde `name`, `draft`, `key`, `mime`. Comprobar SHA-256 contra `sha` antes de subir. Solo `lit.glb`, `plain.glb` y `test.mp4` del directorio sintético. Verificar ambas copias con `r2 object get ... --remote --file <archivo-temporal>` y `shasum -a 256` antes de insertar referencias.

```sh
FILE="../../tests/fixtures/baseline/$NAME"
shasum -a 256 "$FILE"
"$W" r2 object put "$PRIV/$DRAFT" --remote --file "$FILE" --content-type "$MIME" --config "$C"
"$W" r2 object put "$PUB/$KEY" --remote --file "$FILE" --content-type "$MIME" --config "$C"
```

Después de las tres filas:

```sh
"$W" d1 execute "$DB" --remote --config "$C" --file "$B/fixtures.sql"
"$W" deploy --config "$C" --secrets-file "$S/worker.json"
"$W" secret list --config "$C"
```

Verificar la URL HTTPS devuelta y que no existan rutas personalizadas, preview URLs ni accesos alternativos a buckets. Si una operación falla, conservar IDs y manifiesto, revisar qué se creó y no repetir insertos a ciegas. El Worker no publica nada desde el bucket privado.

### C. Validación remota y protocolo de medición

`staging/validate.mjs` no se ejecuta por defecto. Requiere la configuración final y un modo remoto explícito. Usar Chromium instalado como en 1E para el tercer comando. Sin trazas de Playwright, depuración de red ni grabar HAR.

```sh
node staging/validate.mjs --remote-web
node staging/validate.mjs --remote-auth < "$S/operator.json"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.wrangler/chrome"
node staging/validate.mjs --remote-put < "$S/r2.json"
```

- **Web:** verifica denegaciones, SSR, `noindex`, claves privadas, HEAD, tipo, tamaño, CORS, 206, `Content-Range` y hash de los tres publicados. Complementar con `OPTIONS`, 416, caché y reproducción real.
- **Auth:** una entrada, sesión, salida y comprobación de revocación. El script usa cookies en memoria. Si hay 1102, 429 o 5xx, parar y revisar antes de continuar. No asumir éxito a partir de un GET público.
- **PUT:** Node firma para una clave aleatoria `pending/` del bucket privado, SigV4, 300 s, `Content-Type` firmado. Chromium usa un documento vacío interceptado localmente bajo el origen exacto de staging. El navegador envía los bytes al host S3 `<ACCOUNT_ID>.r2.cloudflarestorage.com` sin cookies ni Worker. Comprueba ETag, MIME alterado, HEAD, descarga y SHA-256. Intenta borrar en `finally`. Un fallo CORS opaco no demuestra un 403; verificar el estado con cliente S3. Inspeccionar `pending/` aunque falle. Las firmas son reutilizables hasta expirar.
- **Complementos manuales:** comprobar preflight desde origen ajeno sin autorización CORS, expiración con firma corta, PUT repetido sobre la misma clave temporal y ausencia de divulgación pública. Ampliar por separado a MP4 sintéticos de 1, 10, 25, 50 y 100 MB tras revisar cuotas; el script actual prueba un GLB pequeño. No asociar una clave temporal a una revisión. Un dominio personalizado no admite estas firmas.
- **AR:** Safari en iPhone XR y Chrome en Android compatible con ARCore, abrir `/preview/ar-lit` y `/preview/ar-plain`. Verificar antes la descarga directa del GLB HTTPS sin sesión. Marcar 160 × 85 cm en pared, profundidad 16 cm, no redimensionar al inicio. Probar Bloom web, pinza, colocación, escala, retorno y tres aperturas. Registrar si Quick Look genera/abre USDZ y si Scene Viewer entra en AR o solo muestra 3D. Seguir [1E](PHASE_1E.md). WebXR permanece excluido; AR física sin validar.

**Medir por ventanas UTC separadas**: registrar versión del Worker, navegador, región si está disponible, hora, operación, bytes, estado y cantidad. Empezar con una solicitud fría por caso y, si funciona, 20 repeticiones secuenciales, separando logins al menos 3 s y respetando 429. No mezclar las solicitudes de los teléfonos con las series. Para percentiles altos con tan pocas muestras, informar también n y máximo.

| Dato | Fuente y criterio |
|---|---|
| CPU de SSR, login, sesión, logout y media | Workers → Metrics y Logs; filtrar por ruta/método y ventana. `$workers.cpuTimeMs` (redondeado hacia abajo), wall time y startup en panel. Comparar p50, p90, p99 y errores por límite; la hora del cliente no mide CPU. |
| Memoria | Registrar si la cuenta expone medición por isolate. Si no, marcar N/D, recoger `exceededMemory`/1102 y distinguir de `exceededCpu`. No inferir pico de RAM por peso del bundle. |
| Solicitudes y errores | Workers Analytics y logs de invocación, códigos y outcomes. `operation`, `status` y `authStatements` del Worker solo en rutas permitidas. No registrar cookies, cuerpos, firmas o parámetros SQL. Se redactan query y cabeceras sensibles; los logs pueden contener IP. |
| D1 | Panel de la base: consultas, latencia, filas leídas/escritas y almacenamiento antes/después. `authStatements` cuenta sentencias Drizzle de autenticación, no filas ni operaciones internas. Localmente 5/2/7 para login/sesión/logout; no extrapolar. |
| R2 | Metrics por bucket: GET/HEAD, PUT, DELETE, volumen y errores. Separar preparación de fixtures, descargas del Worker y prueba S3. Comparar incrementos A/B y bytes con el manifiesto; ningún PUT grande debería atravesar el Worker. |
| Tamaño | Guardar `Total Upload` y gzip del dry-run final y del despliegue, count de estáticos y máximo. |

### D. Retirada, incluso ante fallo parcial

1. Conservar resultados sanitizados y el inventario. Detener clientes, revocar el token S3 en el panel y esperar a que expiren firmas. Verificar la cuenta y nombres exactos de los recursos creados en esta ejecución.
2. Retirar el Worker con `"$W" delete luminarte-projects-staging --config "$C"` y comprobar que la URL no sirve la aplicación. Confirmar cada operación, sin `--force`. Si no se generó `C`, usar la plantilla `T` para comandos por nombre solo tras comprobar el destino.
3. Por cada par de `S/objects.json`, ejecutar `"$W" r2 object delete "$PRIV/$DRAFT" --remote --config "$C"` y el equivalente para `"$PUB/$KEY"`. Inspeccionar ambos buckets en el panel, retirar restos `pending/` y abortar multipart del ensayo. Borrar solo objetos identificados.
4. Eliminar buckets vacíos con `"$W" r2 bucket delete "$PRIV" --config "$C"` y `"$W" r2 bucket delete "$PUB" --config "$C"`. Eliminar la base con `"$W" d1 delete "$DB" --config "$C"`. Verificar ausencia de los cuatro recursos.
5. Revocar credenciales dedicadas, eliminar archivos temporales de `S`, cerrar sesión de Wrangler si era exclusiva. Revisar métricas, facturación y retención de logs. Borrar buckets no cancela la suscripción R2: si se activó exclusivamente para esta prueba, el titular decide su cancelación tras confirmar que no afecta a otros usos. No modificar el subdominio compartido ni el DNS.

## Fuentes oficiales consultadas

- Workers: [límites](https://developers.cloudflare.com/workers/platform/limits/), [precios](https://developers.cloudflare.com/workers/platform/pricing/), [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [secretos](https://developers.cloudflare.com/workers/configuration/secrets/).
- Wrangler: [configuración](https://developers.cloudflare.com/workers/wrangler/configuration/), [deploy y secretos](https://developers.cloudflare.com/workers/wrangler/commands/workers/), [D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/), [R2](https://developers.cloudflare.com/workers/wrangler/commands/r2/).
- Observabilidad: [métricas](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/), [logs y redacción](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), [cuotas](https://developers.cloudflare.com/observability/pricing/).
- D1: [límites](https://developers.cloudflare.com/d1/platform/limits/), [precios](https://developers.cloudflare.com/d1/platform/pricing/), [analíticas](https://developers.cloudflare.com/d1/observability/metrics-analytics/).
- R2: [alta](https://developers.cloudflare.com/r2/get-started/), [facturación](https://developers.cloudflare.com/billing/get-started/create-billing-profile/), [precios](https://developers.cloudflare.com/r2/pricing/), [tokens](https://developers.cloudflare.com/r2/api/tokens/), [CORS](https://developers.cloudflare.com/r2/buckets/cors/), [firmas](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [métricas](https://developers.cloudflare.com/r2/platform/metrics-analytics/).
