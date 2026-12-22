# E1 · Fase 1D — Multimedia con R2 local

**22 de diciembre de 2026 · `refactor/cloudflare` · base `984e14a`.**
El [experimento](../experiments/cloudflare-poc/) validó almacenamiento, integridad,
permisos y distribución HTTP sobre los bindings locales de Wrangler. **La subida
directa al servicio S3 de R2 no está validada.** Se prepararon PUT prefirmados
sin conexión y sin credenciales reales. Las transferencias de prueba se hicieron
por separado, pasando por el Worker local.

## Entorno y arquitectura probada

Node 24.24.0, npm 11.21.3, Astro 7.5.3, `@astrojs/cloudflare` 14.4.11,
Wrangler 4.175.0, Drizzle ORM 0.45.4, Kit 0.31.11 y Better Auth 1.7.31.
Se añadió solo `aws4fetch` 1.0.20 como dependencia de desarrollo para comprobar
la generación de firmas. Se conservaron las versiones previas y las opciones de
autenticación. Los dos bindings de `wrangler.jsonc` tienen `remote: false`.

```text
/files → /api/media → Better Auth → MEDIA_PRIVATE (borradores)
                                ↘ D1 assets (metadatos y referencias)
Publicación explícita → copia con clave distinta en MEDIA_PUBLIC
/media/{clave} → D1: clave publicada y proyecto publicado → MEDIA_PUBLIC
```

- `MEDIA_PRIVATE` y `MEDIA_PUBLIC` son dos espacios del emulador. El nombre
  del segundo no habilita acceso público de Cloudflare. El Worker local
  autoriza las lecturas públicas mediante D1; no existe una ruta pública al
  binding privado. En local, incluso la distribución de publicados usa Worker.
- `/files` requiere sesión. Principal y administrador pueden subir, reemplazar,
  publicar, retirar y eliminar; empleado solo consulta. En esta PoC todos los
  usuarios sintéticos pertenecen al mismo equipo. El servidor obtiene el autor
  de Better Auth y comprueba rol y origen en las mutaciones. No confía en el
  estado de los controles de la interfaz.
- La migración `0002_media.sql` fue generada por Kit y aplicada por Wrangler
  sobre D1 local. Se reconstruyeron las tres migraciones en estado vacío.
  `assets`: UUID, `project_id` y `uploaded_by` con FK, `original_name`,
  `storage_key`, `public_key` opcional, `mime`, `size_bytes`, `sha256`,
  `position`, `created_at` en segundos Unix. Índice por proyecto, posición e ID.
  Las claves de objeto son UUID independientes del ID lógico, nombre y slug.
- La unicidad `(project_id, sha256)` rechaza el mismo contenido en un proyecto;
  otro proyecto puede utilizarlo. Se admite el mismo nombre con bytes distintos.
  El reemplazo conserva ID y fecha de creación, cambia la clave y registra al
  último responsable. No se conserva historial ni se alteran las referencias
  sintéticas `revision_assets` de la Fase 1B. La publicación individual de esta
  PoC no equivale aún a publicar una revisión completa de un proyecto.

## Resultados

`npm run test:media` crea un directorio temporal ignorado en `.wrangler/`, usa
`--local --persist-to`, genera un proyecto publicado y otro solo con borrador,
crea usuarios sintéticos y abre dos procesos HTTPS sucesivos sobre el build.
El estado pesado se elimina en `finally`. Se usaron FFmpeg, Python 3 y los
GLB y MP4 sintéticos de la Fase 0. El USDZ contiene un USDA mínimo en ZIP sin
compresión con datos alineados a 64 bytes.

| Formato | MIME | Tope experimental | Operaciones HTTP locales |
|---|---|---:|---|
| GLB | `model/gltf-binary` | 100 MiB | Correctas |
| USDZ | `model/vnd.usdz+zip` | 100 MiB | Correctas |
| JPEG | `image/jpeg` | 12 MiB | Correctas |
| PNG | `image/png` | 12 MiB | Correctas |
| WebP | `image/webp` | 12 MiB | Correctas |
| AVIF | `image/avif` | 12 MiB | Correctas |
| MP4 | `video/mp4` | 220 MiB | Correctas |
| WebM | `video/webm` | 220 MiB | Correctas |

Para cada formato se verificaron alta, lectura privada, rechazo de la clave
privada en la ruta pública, publicación explícita, descarga completa y por
rangos, persistencia tras reiniciar, retirada y borrado. Se comparó el SHA-256
del origen con las descargas. El binding comprueba `sha256` durante el PUT;
el Worker valida extensión, MIME, longitud y los primeros 512 bytes como máximo.
Es una comprobación de contenedor, no una decodificación completa ni un análisis
del contenido. Las claves no incluyen el nombre proporcionado por el usuario.

### Volumen

Se amplió el MP4 sintético añadiendo una caja ISO BMFF `free` hasta cada tamaño
decimal. Son cinco archivos distintos con el mismo nombre y poca complejidad
de vídeo. Los límites del código se expresan en MiB, no en MB decimales.

| Tamaño | Bytes recibidos | SHA-256 antes y después del reinicio |
|---:|---:|---|
| 1 MB | 1.000.000 | Coincide |
| 10 MB | 10.000.000 | Coincide |
| 25 MB | 25.000.000 | Coincide |
| 50 MB | 50.000.000 | Coincide |
| 100 MB | 100.000.000 | Coincide |

El Worker pasa `request.body` al binding como flujo; no lee el archivo completo
en memoria. La UI experimental sí usa `file.arrayBuffer()` para SHA-256 en el
navegador. Para cargas grandes conviene medir memoria en móvil y evaluar una
biblioteca incremental o checksums por parte. No se ensayaron 220 MiB, conexiones
reales de clientes, cargas concurrentes ni límites de CPU o red de Cloudflare.

### Permisos, distribución e integridad

| Prueba | Resultado |
|---|---|
| Sin sesión / empleado intentando escribir / origen ajeno | 401 / 403 / 403 |
| Archivo solo privado o proyecto sin publicación | Clave privada pública 404; publicar en proyecto solo borrador 409 |
| Extensión no admitida, MIME incorrecto o firma binaria falsa | 415; no se confirmó ninguna referencia |
| Imagen declarada de 13 MiB | 413 por `Content-Length`, sin tener que terminar la carga |
| SHA-256 deliberadamente erróneo / duplicado | 422 / 409 |
| Lectura privada | `private, no-store`, sin `Access-Control-Allow-Origin` |
| Publicada | `GET`/`HEAD` 200, MIME, longitud, `Accept-Ranges: bytes`, `public, max-age=31536000, immutable`, cero consultas de autenticación |
| CORS de la ruta pública | `OPTIONS` 204, `GET, HEAD, OPTIONS`, `Range` permitido y `Access-Control-Allow-Origin: *` sin credenciales |
| `bytes=1-15`, `bytes=-8`, inicio fuera del archivo | 206 con bytes exactos y `Content-Range`, 206 de sufijo, 416 respectivamente. No se implementaron rangos múltiples. |
| Reemplazo GLB inválido y luego válido | El primero preservó el original; el segundo cambió clave y contenido manteniendo ID |
| Tras retirar la publicación | URL anterior 404 en origen. No garantiza invalidación de copias cacheadas. |

Estos resultados demuestran transporte HTTP de GLB y vídeos. No se confirmó
reproducción en navegadores, códecs, Quick Look, Scene Viewer, AR física ni
CORS real del dominio S3. La UI se consultó por HTTP; no se automatizó un navegador.

### Fallos parciales y limpieza

1. Se cortó la conexión durante un PUT de 1 MB tras escribir 256.000 bytes.
   No apareció una fila ni un objeto parcial persistente. El error de red
   intencional de Wrangler es esperado. No hay reanudación en este PUT simple.
2. Un trigger exclusivo de la base temporal rechazó un INSERT tras completar
   el PUT en R2. Se obtuvo 500 sin referencia en D1. La conciliación encontró
   y eliminó exactamente un huérfano, sin eliminar objetos referenciados.
3. Se borró un PNG directamente del binding privado. El auditor detectó la
   referencia faltante y se comprobó su restauración desde el fixture.
   La herramienta no inventa ni reconstruye datos perdidos.
4. No se puede borrar ni sustituir un objeto publicado sin retirarlo primero.
   El cambio en D1 comprueba la versión de las claves; se elimina el objeto
   anterior después de cambiar la referencia. Un fallo al borrar deja trabajo
   para conciliación. Al final se comprobaron cero filas de archivos y cero
   objetos en ambos buckets de prueba.

D1 y R2 no comparten una transacción. Si el resultado de una escritura D1 es
incierto, conservar el objeto hasta comprobar referencias. `npm run media:gc`
solo informa; `npm run media:gc -- --apply` elimina huérfanos de los prefijos
propios de la PoC con al menos 24 horas. Usar sin escritores activos. La prueba
aislada omite esa espera. En producción habría que conciliar todas las revisiones,
reservas y cargas en curso con paginación, reintentos e idempotencia.

## PUT directo prefirmado: alcance y propuesta

`npm run test:presign` usa `aws4fetch` con credenciales aleatorias efímeras,
servicio `s3`, región `auto` y un host reservado `.invalid`. Se generaron ocho
firmas SigV4 con vencimiento de 300 segundos, método PUT, clave aleatoria y
`Content-Type` y `host` firmados. Se preparó la solicitud del cliente con
`credentials: "omit"`. El firmante no recibe cuerpo ni se imprimen URLs.
No hubo red, comprobación de aceptación por un servidor S3 ni carga directa real.

**Flujo recomendado para la futura validación remota autorizada:**

1. Better Auth comprueba permisos y proyecto. El Worker reserva en D1 un ID,
   tamaño y MIME esperados, autor, vencimiento y clave privada `pending/…`.
2. Firmar solo esa clave en el endpoint S3 de R2 con credenciales limitadas.
   Devolver el URL temporal al navegador. El navegador envía los bytes
   directamente a R2 con el mismo MIME, sin cookie de sesión ni proxy de Astro.
   En el bucket privado permitir CORS únicamente al origen de la aplicación
   para `PUT` y los encabezados usados; comprobar preflight y exposición de ETag.
3. Confirmar desde el servidor: propietario y proyecto de la reserva, existencia,
   tamaño, checksum compatible y encabezado real. Una URL firmada no asegura por
   sí sola el tamaño ni es de un solo uso. No confiar en un ETag multipart como
   hash del archivo. Validar rechazo de URLs vencidas, MIME cambiado, sobrescritura,
   confirmación repetida y objetos ajenos.
4. Promover a una clave final distinta e inmutable con copia interna y verificación
   de versión/integridad antes de activar la referencia. Evitar que reutilizar
   el PUT temporal modifique una publicación. Para conexiones inestables evaluar
   multipart directo con reintento por parte y cancelación de cargas incompletas.
5. Publicar solo recursos confirmados de la revisión elegida en el segundo
   bucket. Preparar la copia antes de cambiar el puntero D1, proteger el cambio
   contra concurrencia y reconciliar errores. Para evitar visibilidad prematura
   estricta se necesita una puerta de acceso, no solo una clave difícil de adivinar.

## Subdominio propuesto

`media.projects.luminarte.mx` sería un origen HTTPS de lectura exclusiva para
objetos públicos, con URLs versionadas, reglas de caché y CORS para los orígenes
necesarios. No asociar el bucket privado ni habilitar acceso alternativo `r2.dev`.
Los PUT prefirmados deben usar el endpoint S3 de la cuenta, **no el dominio
personalizado**. La integración real deberá probar CDN, `Range`, MIME, CORS,
acceso de visores nativos y purga tras despublicar. El dominio público directo
no consulta D1: para revocación inmediata evaluar caché breve o acceso mediado,
no prometer revocación de copias ya descargadas. No se configuraron DNS ni dominios.

## Reproducción

Desde `experiments/cloudflare-poc/`, con Node 24, FFmpeg con AVIF/WebP/VP9 y
Python 3. Usar las credenciales sintéticas locales de [Fase 1C](PHASE_1C.md).

```sh
export WRANGLER_SEND_METRICS=false ASTRO_TELEMETRY_DISABLED=1
npm ci --no-audit --no-fund
npm run db:migrate
# Solo si la base es nueva, antes de añadir archivos:
npm run db:seed
npm run auth:setup
npm run check
node_modules/.bin/tsc --noEmit
npm run build
npm run test:presign
npm run test:media
npm run media:gc
npm run auth:preview
```

Abrir `https://127.0.0.1:8788/login` y luego `/files`. Detener el servidor
antes de ejecutar pruebas que usan el mismo puerto o estado. No ejecutar
conciliación durante un build: el proxy local también monta `dist/client`.

**Regresión:** `npm ci` instaló 393 paquetes. Astro Check: 41 archivos, cero
errores, advertencias o sugerencias. TypeScript y build correctos. Pasaron
`test:db`, `test:scale` (5.000 proyectos), `test:auth`, `npm test -- dev`
y `test:restart`. Las pruebas de CPU de 1C se conservan, no se repitieron.

## Documentación oficial consultada

- [R2 con Workers y desarrollo local](https://developers.cloudflare.com/r2/get-started/workers-api/)
  y [referencia de bindings](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).
- [URLs prefirmadas](https://developers.cloudflare.com/r2/api/s3/presigned-urls/),
  [CORS](https://developers.cloudflare.com/r2/buckets/cors/) y
  [compatibilidad S3](https://developers.cloudflare.com/r2/api/s3/api/).
- [Subida simple y multipart](https://developers.cloudflare.com/r2/objects/upload-objects/),
  [límites](https://developers.cloudflare.com/r2/platform/limits/) y
  [dominios personalizados y caché](https://developers.cloudflare.com/r2/buckets/public-buckets/).
