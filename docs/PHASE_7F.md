# 7F · Entrega autorizada y streaming

Validación del 28 de diciembre de 2026, únicamente con medios sintéticos en
una copia local aislada de `refactor/cloudflare`. Punto anterior verificado:
`.git/recovery-7f-35xzk3vg/`, 343 archivos con SHA-256, índice y bundle completo.
Sin dependencias, migraciones, cambios de versión ni recursos remotos. El
`wrangler.jsonc` local conecta el binding `MEDIA_BUCKET` de 7C–7E a la
simulación de R2 con `remote: false`. D1 y R2 del panel y de la regresión
pública tienen persistencias de prueba separadas.

## Contrato

`src/pages/media/[...path].ts` entrega la respuesta del Worker. Las URL
se generan desde el identificador del activo y el MIME autorizado, nunca
desde un nombre suministrado por el diseñador ni desde una ruta de R2.

| Solicitud | Comprobación en cada petición |
|---|---|
| `/media/live/{slug}/{uuid}.{ext}` | Proyecto del slug, revisión `published` vigente, vínculo exacto del activo, tipo y proyecto, estado `ready` y clave pública asignada. No requiere sesión. Archivar no retira lo publicado. |
| `/media/private/{projectId}/{uuid}.{ext}` | Sesión vigente mediante Better Auth y D1, cuenta autorizada, proyecto activo y revisión del editor: borrador si existe, en su defecto publicación. Ambos roles pueden editar proyectos activos. Sin acceso a históricos por URL. |

La identificación privada es estable ante cambios del nombre del borrador.
La portada del listado procede de la publicación. Las miniaturas del editor y
su visor privado usan la ruta privada. La vista pública, sus metadatos y los
enlaces `src` e `ios-src` usan el mismo origen que la propuesta. No hay
redirecciones a R2, claves internas, URL firmadas de lectura ni acceso al
espacio provisional. El puente local de 7E ya no resuelve archivos directamente.

La consulta de D1 es el punto de autorización de cada petición, también
durante un salto de reproducción. Al publicar una sustitución, el enlace
anterior deja de responder si el activo no se reutiliza. Un recurso conservado
en la nueva publicación mantiene su enlace. Despublicar bloquea solicitudes
nuevas; una respuesta ya autorizada puede terminar y no se pueden retirar
bytes descargados. Restaurar el activo y publicarlo de nuevo vuelve a autorizarlo.

## HTTP

- `GET` → 200 con el flujo nativo de R2. `HEAD` → 200 con metadatos sin cuerpo.
  `Range` se aplica a GET. Se admite un intervalo cerrado, abierto o sufijo.
  Respuesta 206 con longitud del tramo, `Content-Range` y `Accept-Ranges: bytes`.
  `If-Range` coincide con el ETag del activo inmutable o se devuelve el cuerpo
  completo. No se usa el ETag físico de R2.
- Se comprueban tamaño, MIME y checksum SHA-256 almacenado frente a D1 antes
  de entregar el flujo, sin recalcular el hash ni materializar el cuerpo en JS.
  Una operación R2 por éxito, sin HEAD previo al GET. Los errores de D1 y los
  rangos no admisibles no requieren leer R2.
- `Cache-Control: no-store` (privado: `private, no-store`), `nosniff`, exclusión
  de indexación, `Content-Disposition: inline` y extensión correspondiente.
  JPEG, PNG, WebP, MP4, `model/gltf-binary` y `model/vnd.usdz+zip`. Solo la
  respuesta pública admite lectura CORS sin credenciales; la privada limita
  recursos al mismo origen. Se conservan Model Viewer, Bloom y modos AR.
- 401 sin sesión privada, 403 por solicitud privada entre sitios, 404 para
  recursos ausentes, retirados, ajenos o incompatibles con la URL, 405 para
  métodos no admitidos, 416 para rangos inválidos, múltiples o imposibles
  (`bytes */tamaño`), 503 para fallos de servicio o metadatos inconsistentes.
  Las respuestas de error de la ruta no revelan información del almacenamiento.

## Consumo estimado por visita pública

Mediciones locales, no CPU facturada. `node tests/delivery-scale.mjs` reproduce
100 y 5.000 proyectos con cuatro revisiones y opciones editoriales. Seis fotos,
un MP4 y un GLB: 20 filas leídas para el HTML; 4 por consulta de medios, sin
escrituras. Se realizaron 64 consultas de entrega por escala. El plan usa
índices de slug, publicación, vínculo y activo, sin barrido del histórico.
Tiempo transcurrido local de la consulta a través del adaptador para 5.000
proyectos: mediana 3,08 ms y p95 3,32 ms; a 100, 3,93 y 5,10 ms. No son
tiempos de CPU de Workers ni una predicción de latencia remota.

| Escenario | Peticiones dinámicas incl. HTML | Operaciones R2 de lectura | Filas D1 estimadas |
|---|---:|---:|---:|
| Una petición por archivo | 9 | 8 | 52 |
| Reproducción completa, patrón observado de 2 GET de video | 10 | 9 | 56 |
| Seis saltos, patrón observado de 9 GET de video | 17 | 16 | 84 |

Fórmula para esa propuesta: `1 + N` peticiones dinámicas y `20 + 4N` filas,
siendo N las peticiones válidas de medios. No se cuentan los estáticos
servidos por Assets. La prueba del navegador también incluía el enlace
opcional USDZ: no se descargó durante la visita web. Una asociación extra
puede añadir lecturas al HTML. Abrir AR, repetir vistas, mostrar previsualizaciones
sociales o reintentar rangos puede añadir solicitudes. Los accesos privados
incluyen las consultas de identidad. Con 1.000 visitas completas como la segunda
fila serían unas 10.000 solicitudes dinámicas, 9.000 lecturas R2 y 56.000 filas
D1, sin contar otros usos. No asumir capacidad garantizada del plan Free.

## Pruebas y resultados

- `npm run check`: 75 archivos, cero errores y advertencias, cuatro sugerencias
  previas. Build SSR, `test:db`, `test:content`, `test:auth`, `test:transfers`,
  `test:integrity` y `test:public` correctos. Las nueve propuestas de regresión,
  incluida la de 30 fotos, comprueban los archivos del Worker con D1 y R2
  locales. Se usa PNG sintético en vez de servir SVG de referencia.
- `test:auth` usa el Worker compilado: borrador, ambos roles, sesión revocada,
  extensión incorrecta, objeto ausente o alterado, rangos, `If-Range`, fallo
  inducido de D1, archivo, recuperación, despublicación y doce lecturas
  concurrentes con el cambio de publicación. Una URL cruzada entre dos proyectos
  publicados reales del laboratorio también devolvió 404.
- `node tests/editor-media.mjs --max`: recuperación del editor y copia
  independiente con MP4 de 220 MiB. Desde Chromium, dos rangos privados de
  1.024 y 2.048 bytes devolvieron 206. Lectura en flujo del original completo:
  230.686.720 bytes, primer bloque a 6 ms y fin a 1.155 ms locales. El mayor
  bloque observado en el navegador fue 1.179.648 bytes. No mide memoria del
  isolate ni del emulador de almacenamiento.
- `node tests/delivery-browser.mjs [slug]` contra `demo:panel` con el Chromium
  experimental ya disponible (`TEST_CHROME`). Sin slug genera y publica una
  propuesta sintética en el simulador. Se compararon los nueve originales
  byte a byte y 16 rangos de 64 KiB simultáneos. Model Viewer cargó el GLB
  público y el privado. Se verificaron enlace, cabeceras y bytes de USDZ.
  Los saltos a 25, 2, 30, 7, 19 y 1 s reanudaron la reproducción en 339, 14,
  4, 10, 22 y 14 ms locales en una ejecución. Otra ejecución sin saltos
  completó los 32 s y 800 fotogramas. Los tamaños de `Content-Range` no son
  bytes efectivamente transferidos si el navegador cancela una descarga.
- Video sintético de 33.813.729 bytes, preparado desde la copia aislada:

```sh
ffmpeg -f lavfi -i 'testsrc2=size=1280x720:rate=25:duration=32' \
  -c:v libx264 -preset ultrafast -crf 18 -g 25 -pix_fmt yuv420p \
  -movflags +faststart ../recorrido.mp4
```

La verificación nativa de Quick Look y Scene Viewer en dispositivos físicos,
el coste real en Cloudflare y el corpus de [7J](IMPLEMENTATION_PLAN.md) siguen
pendientes. Se conserva íntegro el perfil de 7D, incluido el rechazo provisional
de USDC. No se ha iniciado 7G.
