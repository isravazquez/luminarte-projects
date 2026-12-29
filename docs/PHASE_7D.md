# 7D · Integridad, validación y promoción de medios

**Resultado local, 28 de diciembre de 2026.** Verificación y promoción probadas
con datos sintéticos. USDC sigue bloqueado **provisionalmente**. No se autoriza
la entrada de archivos reales con estas pruebas. 7E no se ha iniciado.

Base: [7B](PHASE_7B.md) y [7C](PHASE_7C.md), `refactor/cloudflare` en
`f445556e6027b13564868e9ba268dab3c704499c`. Punto de recuperación
`.git/recovery-7d-0oletbli/`: bundle completo, índice, inventario y copia de
322 archivos con SHA-256, incluidos los cambios sin commit de 7B y 7C.
Al retomar, la copia de trabajo y la copia probada coincidían. Se conservaron
los resultados anteriores y se ampliaron los ensayos de USDZ. Node 24,
Miniflare, workerd, D1 y R2 exclusivamente locales. Sin dependencias nuevas,
migraciones, cambios de configuración, uso de la D1 habitual ni recursos remotos.

## Garantías y límites

1. `POST /api/media/uploads`, acción `verify`, admite solo el ID de reserva.
   Mantiene las protecciones de la API privada y no acepta destino, checksum
   alternativo, estado ni autorización del navegador. Revalida sesión, autoría,
   grupo, vencimiento, proyecto, archivo y versiones editoriales en D1.
2. El verificador resuelve la clave de servidor y comprueba longitud, extensión,
   tipo declarado y estructura binaria. Cada GET exige el ETag previsto y
   comprueba también versión y tamaño de R2. El ETag **no** es el SHA-256.
3. Tras inspeccionar el objeto, se abre nuevamente el flujo condicionado a
   esa misma versión. Se entrega `R2ObjectBody.body` directamente a `put`
   con `sha256` esperado y `etagDoesNotMatch: "*"`. R2 comprueba los bytes
   durante la escritura y devuelve el checksum. Se exige coincidencia de
   `checksums.toJSON().sha256`, tamaño, MIME, reserva y versión de perfil.
   No hay `tee`, conversión, descarga completa a un buffer JS ni cambio de
   los bytes originales. El hash declarado por el cliente solo es la expectativa;
   no demuestra por sí solo autenticidad, inocuidad o decodificabilidad.
4. La firma temporal solo permite escribir el provisional. Cambiarlo antes
   de la lectura final provoca rechazo; cambiarlo después no modifica el destino.
   Una colisión de destino no autoriza sobrescritura ni borrado. Si R2 termina
   y D1 falla, se recupera el objeto comprobando checksum y procedencia. Si
   la operación se cancela entretanto, no se crea una referencia editorial.
   Los residuos privados pertenecen a la conciliación y cuarentena de 7B/7G.
5. Solo tras estas comprobaciones se alcanza `prepared`. El guardado de 7B
   confirma el grupo en D1; no publica. Se conserva la deduplicación por
   `(project_id,sha256)` de activos listos. La copia entre proyectos comprueba
   de nuevo los bytes y crea objetos propios. El ensayo de reutilización
   mantuvo seis activos; el de copia produjo doce claves distintas.
6. Una operación con un USDZ rechazado no guarda parcialmente su GLB.
   El visor previo, Bloom, `ios-src` opcional y la generación temporal cuando
   no hay USDZ personalizado conservan el contrato existente. No se descarta
   silenciosamente un USDZ elegido para simular un guardado satisfactorio.

## Perfiles implementados

Son perfiles estructurales conservadores, **no decodificadores completos**.
Un daño en tránsito cambia el SHA-256. Si el original ya estaba dañado y el
cliente calculó su hash sobre esos mismos bytes, solo se detectan los defectos
cubiertos por los analizadores. No se garantiza la reproducción de cada cuadro
o textura. Los límites siguientes son de inspección, no una modificación de los
topes comerciales aprobados. Pueden rechazar originales válidos más complejos.

| Formato | Controles y restricciones |
|---|---|
| JPEG | SOI/EOI, segmentos, tablas, dimensiones, componentes, SOF0/SOF2 de 8 bits y comienzo de escaneo. Cabecera hasta 256 KiB. Sin decodificación de coeficientes. |
| PNG | Firma, IHDR, dimensiones y profundidad, paleta, IDAT contiguos, cabecera zlib, CRC de chunks en flujo, IEND y fin exacto. No APNG ni descompresión completa. |
| WebP | RIFF, tamaño, límites de chunks y dimensiones VP8/VP8L/VP8X. Perfil estático; sin decodificación de todos los píxeles. |
| GLB | glTF 2.0, JSON UTF-8, BIN único, rangos, strides, atributos, accesores, mallas, grafo de escena, texturas integradas y extensiones admitidas. Rechazo de URI, incluidas `data:`, ciclos en la escena recorrida y recursos externos. No se renderiza ni se comprueban todos los valores del BIN. |
| MP4 | Perfil progresivo, marcas compatibles, `moov`, `mdat`, tablas temporales, offsets, muestras, referencias internas, AVC y opcionalmente `mp4a` con `esds`. SPS/PPS y prefijos NAL de primera y última muestra de video. Sin decodificar toda la pista ni certificar el códec de audio. No HEVC ni MP4 fragmentado en este perfil. |
| USDZ | ZIP almacenado, sin cifrado, directorio central y cabeceras locales coherentes, alineación de 64 bytes, rutas y nombres acotados, sin solapamientos, CRC, capa raíz de texto y texturas PNG/JPEG internas. Permite `timeSamples`. No es un parser completo de OpenUSD. USDC y capas no demostrables se rechazan provisionalmente. |

Límites de trabajo: 64 lecturas acotadas por inspección, 1 MiB por lectura
materializada, 3 MiB acumulados de metadatos; los flujos CRC se contabilizan
aparte. Imágenes de hasta 16384 por dimensión y 64 millones de píxeles. JSON
GLB hasta 1 MiB, 16 imágenes, cinco millones de vértices contados y profundidades
acotadas. MP4 con hasta dos pistas, 100000 muestras por pista y `moov` de
hasta 1 MiB. USDZ con una raíz USDA de hasta 256 KiB, hasta ocho imágenes,
directorio de 64 KiB y 12 MiB agregados de CRC de entradas de textura.
Los topes individuales siguen siendo 12/100/220/100 MiB y 500 MiB por revisión.
**100 MiB de USDZ no equivalen a 100 MiB de contenido analizable** en el
perfil provisional. No se han elevado los presupuestos sin medir el coste.

Ante la necesidad de garantizar decodificación completa de imágenes, video o
escenas, mantener el bloqueo de los perfiles no demostrables y evaluar el mismo
validador aislado descrito abajo. No delegar esa garantía solo en el navegador.
Se conserva el seguimiento de [seguridad de 6](PHASE_6_SECURITY.md); no se
introdujo procesamiento de SVG, HTML, CSS, XML ni extractores ZIP genéricos.

## Mediciones: distinguir workerd local, Node local y Cloudflare

`node tests/integrity-scale.mjs` ejecutó los módulos TS en el isolate de
aplicación de **workerd local**, con R2 emulado. Originales sintéticos por
partes de 8 MiB; PNG con chunk auxiliar, GLB con BIN ampliado y MP4 con caja
`free` para llegar al límite. Ensayan tamaño exacto, integridad y streaming;
no representan el máximo número de polígonos, texturas o fotogramas.

| Archivo | Lecturas de estructura | Bytes de estructura | Tiempo transcurrido local | CPU de referencia SHA-256 en Node |
|---|---:|---:|---:|---:|
| PNG 12 MiB | 2 | 12582912 en flujo | 345 ms | 15,122 ms |
| GLB 100 MiB | 3 | 356 | 1904 ms | 45,243 ms |
| MP4 220 MiB | 10 | 1060 | 3478 ms | 103,122 ms |

El SHA-256 abarcó los **230686720 bytes** del MP4, no solo 1060. La primera
medición de 981 bytes precedió al examen de NAL y cabeceras de cortes H.264.
Una alteración del primer corte detectada por FFmpeg había pasado el control de
contenedor inicial. Se añadieron comprobaciones de prefijo y referencias PPS/SPS
y el caso se conserva en regresión. La cifra vigente es 1060 bytes.

`Runtime.getHeapUsage` por inspector local cada 25 ms, máximos observados
en bytes por categoría (no sumar como pico simultáneo ni interpretar como RSS):

| Archivo | Muestras | Heap JS usado | Backing storage | Heap del entorno |
|---|---:|---:|---:|---:|
| PNG | 15 | 4065136 | 2923677 | 773784 |
| GLB | 74 | 4124888 | 2948601 | 773784 |
| MP4 | 135 | 4257644 | 3031544 | 773784 |

No se observó un buffer JS del tamaño del video. El muestreo puede perder
picos entre lecturas y no incluye la memoria completa del proceso ni del
servicio R2. `process.cpuUsage()` no está implementado en este workerd y
`process.memoryUsage()` devuelve ceros. La última columna de CPU mide
`hash.update` en el proceso **Node generador** sobre bloques. No mide el
Worker, el binding ni el coste facturado. Tampoco el tiempo transcurrido
es CPU. No hay medición remota de los 10 ms de CPU o 128 MB de Workers Free.
Confirmar con autorización posterior el comportamiento de checksums y escrituras
condicionales de R2 real, CPU p95 por perfil, memoria, concurrencia, tiempos
de espera y recuperación. No inferir compatibilidad remota de estas cifras.

## Investigación USDC — decisión todavía abierta

### Evidencia local

Apple USD Tools 0.25.11 disponibles en macOS, sin nuevas instalaciones.
`usdcat`, `usdzip` y `usdchecker --arkit --strict` se utilizaron solo sobre
escenas sintéticas de laboratorio. No se usan en producción ni se transforman
originales en la aplicación.

- El cubo con traslación animada pasó en USDA y USDC. Para un segundo escenario
  se creó una malla con UV, `UsdPreviewSurface`, textura PNG, rugosidad y
  traslación en tiempos 0, 12 y 24. Los paquetes USDA y USDC pasaron el
  comprobador estricto. `usdcat` produjo la misma representación textual,
  incluidas las muestras de animación y las conexiones del material. El PNG
  extraído de ambos coincidió byte a byte. No es una prueba de render en iOS.
- `usdzip --arkitAsset` **generó una raíz USDC tanto desde USDA como desde
  USDC** y reubicó la textura en `0/red.png`. Los dos paquetes pasaron la
  comprobación y conservaron las muestras, los nodos de material y los bytes
  del PNG del ejemplo. Este modo puede aplanar composición o transformar datos:
  no se propone como conversión automática.
- Cuando la textura faltaba, Apple detectó `UnresolvableDependency` en ambas
  variantes. Al colocar el PNG al lado, fuera del paquete, se convirtió en una
  **advertencia** `AssetNotInPackage`, que `--strict` convirtió en fallo. Una
  referencia ausente solo en el tiempo 24 también produjo fallo en ambos casos.
  El manual local indica que no todas las reglas validan todas las muestras
  temporales. Un resultado satisfactorio aislado no prueba el cierre de todas
  las dependencias posibles.
- El Worker aceptó la escena USDA texturizada, rechazó la textura ausente y
  bloqueó ambas versiones binarias sin intentar interpretar una cadena de
  bytes como prueba de seguridad. Se conservaron cuatro paquetes pequeños
  en `tests/fixtures/media-7d/`. El caso de USDC válido con GLB ya preparado
  bloqueó la confirmación de todo el grupo, sin proyecto ni USDZ definitivo.
- Dos USDZ de **104857600 bytes exactos**, con PNG sintético ampliado mediante
  un chunk privado, pasaron el control estricto local de Apple. El Worker los
  rechazó: `media:complexity` en USDA por el límite de CRC de textura y
  `media:usd-profile` en USDC. Son límites explícitos del perfil, no errores
  de red ni una reducción del máximo comercial.
- `/usr/bin/time -l` en macOS para el USDC texturizado pequeño: 0,10 s
  transcurridos, 0,20 s de usuario + 0,17 s de sistema y 37175296 bytes de RSS
  máxima. Para el USDC de 100 MiB: 0,10 s, 0,21 + 0,17 s y 37142528 bytes.
  Son ejecuciones individuales de una herramienta nativa multiproceso/hilo
  con coste de arranque, datos simples y posible caché. No estiman una ejecución
  WASM ni demuestran que se decodificó una textura de 100 MiB.

### Compatibilidad y opciones

USDZ es el paquete; USDC es una codificación binaria de una capa. Una raíz
`.usd` también puede contener USDC. No confiar en la extensión, ni en buscar
URLs como cadenas, ni en verificar solo nombres, alineación y CRC. El flujo
Apple probado ya produce USDC. Para Blender, Maya USD, Houdini/Solaris,
Reality Composer Pro y otros exportadores, la combinación de versión, preset,
empaquetado y material determina la salida. **No se ensayaron esos programas**.
Solicitar exportaciones sintéticas representativas de las herramientas reales
antes de cerrar la matriz de compatibilidad. Las animaciones esqueléticas,
variantes, materiales personalizados y texturas adicionales requieren ensayos
específicos. Validar en Apple Quick Look físico además de `usdchecker`.

| Alternativa | Fidelidad y seguridad | Coste / Workers Free | Mantenimiento |
|---|---|---|---|
| Perfil USDA actual | Conserva los originales que admite; bloquea USDC incluso si es correcto. No requiere convertir para leer la propuesta GLB. | Menor trabajo; confirmar CPU real. | Bajo, compatibilidad limitada. Provisional. |
| Preparación local voluntaria con USD Tools | Detecta errores antes de subir. Puede preparar explícitamente otra exportación USDA si la herramienta lo permite. Una conversión puede cambiar composición, animación o rutas. El cliente puede omitir el control, falsear el informe o cambiar bytes. | Sin CPU de análisis en Workers; exige herramientas en el equipo. | Bajo a medio. Ayuda editorial, insuficiente para autorizar USDC. |
| Preparador de confianza bajo control de Luminarte con informe firmado | Analiza los bytes originales sin convertirlos y acredita la validación. Solo es fiable si el operador no puede utilizar el firmante para certificar contenido arbitrario. No guardar una clave de confianza en la aplicación web ni distribuirla a equipos no administrados. | Análisis en entorno controlado; Worker verifica firma, contexto y SHA-256. Pendiente medir. | Medio/alto: distribución, aislamiento, rotación, revocación y soporte multiplataforma. Requiere aprobación. |
| Validador aislado con OpenUSD bajo control del servicio | Máxima cobertura de formatos sin alterar los originales. Resolver solo recursos internos, aplicar reglas semánticas y límites, emitir resultado ligado al objeto. | Separar CPU intensiva del Worker Free. Evaluar ejecución aislada dentro de Cloudflare para respetar almacenamiento exclusivo; disponibilidad, plan y costes por confirmar. | Alto: servicio, aislamiento, actualizaciones y observabilidad. Requiere aprobación de arquitectura y presupuesto. |
| OpenUSD/WASM o lector binario propio en el Worker | WASM no demuestra aislamiento de resolución ni cobertura por sí mismo. Un lector parcial puede omitir dependencias en campos, variantes o datos comprimidos. | Tamaño de bundle, arranque, CPU y memoria de escenas complejas sin demostrar en Free. | Muy alto; no se recomienda un parser propio. Un cambio a Workers Paid tampoco proporciona automáticamente un runtime nativo. |

**Recomendación:** mantener el rechazo provisional y usar preparación local
como diagnóstico, sin concederle autoridad para aprobar un archivo. Para
admitir USDC de manera general, priorizar un ensayo autorizado de un validador
OpenUSD aislado y gestionado por Luminarte, sin modificar los originales ni
crear un almacenamiento externo. Si se desea seguir estrictamente en Free y
hay una estación administrada, estudiar el preparador de confianza antes
de contratar infraestructura. No se implementó ninguna de las dos opciones.

Requisitos comunes para cualquier opción de confianza: resolución de recursos
limitada al paquete desde el inicio, sin red, rutas del host ni plugins no
autorizados; considerar referencias, subcapas, payloads, variantes, clips,
atributos de tipo asset y muestras temporales. Limitar bytes, memoria, tiempo
y complejidad. Fallar cerrado ante datos desconocidos o validación incompleta.
Vincular la evidencia a SHA-256, longitud, versión de perfil, proyecto, reserva,
vigencia y resultado, con protección contra reutilización fuera de contexto.
Verificar el digest de los bytes recibidos en R2 independientemente del informe.
Un manifiesto del navegador o un comprobante sin esa vinculación no autoriza
la promoción. Mantener almacenamiento y recuperación exclusivamente en Cloudflare.

## Validaciones reproducibles

- `npm run test:integrity`: seis formatos, 58 rechazos estructurales, cuatro
  paquetes USDZ texturizados adicionales y pruebas de autorización, SHA-256
  incorrecto, comparación byte a byte, concurrencia, colisión, sustitución antes,
  durante y después de inspección, cancelación entre R2 y D1, fallo tardío de D1,
  reintento, copia, deduplicación, publicación, historial e integridad de FK.
- `node tests/integrity-scale.mjs`: límites y memoria descritos arriba. Solo
  usa inspector local en loopback. No comparte persistencia con desarrollo.
- `npm run check`: 72 archivos, 0 errores, 0 advertencias, 4 sugerencias previas.
  Build Astro, editor aislado, ocho distribuciones 3D, `test:db`, `test:auth`
  (incluida la acción privada `verify` en el Worker compilado), `test:transfers`,
  `test:content` 4/4 y `test:public` 9/9 satisfactorios.
- Fuentes locales de la investigación: `usdchecker --help`, `usdchecker --arkit
  --dumpRules`, `usdzip --help` y `usdcat --help`. Referencias para revisión
  posterior: [USDZ](https://openusd.org/release/spec_usdz.html),
  [herramientas OpenUSD](https://openusd.org/release/toolset.html),
  [Quick Look](https://developer.apple.com/augmented-reality/quick-look/) y
  [binding R2](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).
