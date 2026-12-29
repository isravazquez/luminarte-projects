# 7B · Contratos multimedia, reservas y migración local

Base `f445556`. **Implementación local validada el 28 de diciembre de 2026.**
Los siete puntos técnicos, las 18 decisiones de 7A y `0005_media_uploads`
están aprobados. Las mediciones siguientes sustituyen las previsiones del diseño
original, conservado más abajo como referencia para las fases posteriores.

## Resultado de implementación

Trabajo en copia aislada de la rama `refactor/cloudflare`, Node 24, datos
sintéticos y persistencias locales desechables. Recuperación verificada en
`.git/recovery-7b-1rnzaelq/` (bundle completo, índice, hashes de 307 archivos y
diseño previo). Sin uso de la base habitual, cambios remotos ni despliegues.

- `migrations/0005_media_uploads.sql`, journal, snapshot y esquemas Drizzle:
  13 tablas, 30 índices explícitos, 2 vistas y 25 triggers. Sin desactivar FK.
  Recreación de los nueve triggers dependientes, con protección de asociación
  en `media_update`. Nuevos: `media_model`, `media_pin`, `asset_pin`, `upload_pin`
  y `upload_transition`. Una nueva generación aislada de Drizzle no detectó diferencias.
- `src/lib/storage/contracts.ts`: manifiesto, límites, MIME, tamaños, partes,
  digest declarado y claves independientes. Clave provisional `pending/{uuid}`;
  definitiva `projects/{proyecto}/{uuid}.{ext}` sin nombre aportado por el usuario.
- `reservations.ts`: una fila por posición, incluida `reuse` para fijar activos
  conservados sin otra transferencia. Reserva por 24 h, verificación con arrendamiento
  de 120 s y versión, cancelación por grupo, expiración por lotes, recibo mínimo
  y purga de grupos terminales completos tras al menos siete días. La huella
  SHA-256 de intención determina la idempotencia, no acredita los bytes del archivo.
- `editorial.ts`: confirmación y recibo en el mismo lote D1, validación de acceso,
  conflicto de versiones y conservación de parejas al retirar, restaurar o copiar.
  Los límites conjuntos se comprueban con metadatos D1 antes de sustituir las
  referencias, dentro del lote; la excepción heredada compara IDs y posiciones
  con la revisión de origen. No es un límite sobre inserciones SQL arbitrarias.
  La asociación a otro GLB requiere decisión explícita si se conserva el USDZ.
- `quarantine.ts`: primera comprobación, reclamación exclusiva tras 604800 s
  con segunda comprobación y cierre condicionado a identidad y versión. Los
  contratos se invocaron desde pruebas; sin tarea programada ni DELETE real en R2.
- Proyección de `ios-src` solo si existe pareja; el editor conserva el USDZ
  bajo el GLB, fuera de la galería, al volver a guardar. La captura de archivos,
  avisos, controles de sustitución y transporte pertenecen a la integración
  posterior. No hay endpoints de carga ni acceso al bucket. `prepared`, copia
  y ausencia de objetos se simularon en el límite del contrato, sin validar
  binarios, firmas S3, integridad remota, animación ni Quick Look físico.

### Reconstrucción y recuperación

`npm run test:db`: dos reconstrucciones iguales mediante Wrangler local,
reaplicación sin cambios, `foreign_key_check` vacío y `quick_check=ok`.
`tests/migration-media.mjs` ejecutó también los SQL históricos hasta `0004`
en una D1 separada y `0005` mediante `DB.batch`. Con proyecto archivado,
tres estados de revisión, 30 imágenes, 90 referencias y tres opciones, se
forzó un aborto al final, comparando el esquema y todas las filas originales
antes y después del rollback. Al reintentar, se conservaron los valores y se
verificó la nueva columna nula. La galería admite cambios de texto y publicación;
una composición modificada con 29 se rechaza y una con 20 se guarda.

| Reconstrucción local | Inicial (bytes) | Pico observado | Final | Filas leídas | Escritas |
|---|---:|---:|---:|---:|---:|
| Heredada pequeña | 258048 | 372736 | 315392 | 2377 | 717 |
| 5000 proyectos enriquecidos | 153137152 | 227905536 | 153792512 | 342191 | 1030141 |

Ensayo adicional `node tests/migration-media.mjs --scale`: 2,89 s locales
para el lote, 50000 activos, 160000 asociaciones y 20000 opciones conservados,
FK e integridad correctas. Pico = máximo `meta.size_after` entre sentencias;
no incluye memoria del proceso ni archivos auxiliares. **La reconstrucción
grande supera 10 veces las 100000 escrituras diarias de referencia.** No
extrapolar su viabilidad a D1 Free remota. Mantener el arranque aprobado
desde vacío; reevaluar cualquier transición sobre una base ya poblada.

### Coste de los contratos y pruebas de fallo

| Operación local | Lecturas | Escrituras |
|---|---:|---:|
| Reservar 5 archivos, 500 MiB declarados | 52 | 35 |
| Repetir reserva | 9 | 0 |
| Confirmar proyecto y 5 activos ya preparados | 141 | 86 |
| Recuperar recibo tras respuesta perdida | 9 | 0 |
| Primera cuarentena sin referencias, >1000 reservas | 2 | 3 |

Son métricas de las operaciones indicadas, no del ciclo completo de transferencia.
Con claves sintéticas, 1000 reservas añadieron 966656 bytes y 1000 cuarentenas
163840 bytes en la última corrida. Los planes de cuarentena usan `upload_pending`,
`upload_final`, `upload_source` y `asset_references`. Verificados límites exactos
y exceso, multipart desde 32 MiB, concurrencia de dos reservas de 25 posiciones,
sesión inválida, vencimiento, reanudación con versión obsoleta, cancelación,
error terminal, aborto tardío al confirmar, repetición, deduplicación, remapeo
entre proyectos, retirada activa y diferida, sustitución explícita e historial.
En la carrera entre reclamación y asociación solo una puede ganar; la versión
o identidad incorrecta no cierra la orden. Los plazos se simularon con fechas
sintéticas, sin cambiar el reloj del sistema.

### Escala y regresiones

`node tests/scale/run.mjs` con las cuatro combinaciones de `--rich` y `--usdz`,
20 muestras por operación y tamaño. Cuatro revisiones por proyecto, un USDZ
reutilizado en las cuatro cuando corresponde. MB decimales de D1 local:

| Proyectos | Plano | Enriquecido | Plano + USDZ | Enriquecido + USDZ |
|---:|---:|---:|---:|---:|
| 5000 | 140,91 | 153,74 | 154,07 | 166,73 |
| 10000 | 282,62 | 308,03 | 308,84 | 334,01 |
| 20000 | 565,41 | 616,60 | 617,54 | 668,31 |

Las 12 combinaciones pasaron tras adaptar la expectativa del simulador de
dos operadores (9 vínculos con USDZ, 8 sin él). Listado normal: 156 lecturas.
Consulta pública: 19/20/21/22 respectivamente, sin barrido completo. Volver
a publicar: 38/8 lecturas/escrituras sin USDZ y 40/8 con él. Restauración
enriquecida: 95/44 y 104/48. La búsqueda por nombre sigue creciendo con el
volumen: 9004, 18004 y 36004 lecturas. A 5000 enriquecidos con USDZ los índices
ocuparon 85,93 MB. Para 4800 proyectos equivalentes se estiman 160 MB,
unos 200 MB con margen del 25 %. Las cuatro variantes de 20000 exceden
500 MB. Los tiempos locales no miden CPU de Workers ni cuotas facturadas.

`npm run check` (0 errores, 0 advertencias, 4 sugerencias preexistentes),
`npm run build`, compilación del editor aislado, `npm run test:content` (4/4),
`npm run test:auth` con proveedor simulado, `npm run test:public` (9/9) y
ocho distribuciones 3D verificadas. Sin nuevas dependencias. Mantener la
revisión de seguridad antes de admitir archivos reales y antes de producción.

## Diseño de referencia aprobado y trabajo posterior

## Decisiones vigentes

1. Un único bucket privado R2 Standard, sin dominio público de bucket ni `r2.dev`.
   Astro 7, Worker Free y D1 Free; autorización D1 en cada lectura. Mismo dominio
   para la entrega. Solo la transferencia de subida usa el endpoint S3 de R2.
2. Zona unificada y vista local inmediata. Subir solo al guardar. Conservar los
   originales y advertir sobre peso sin convertir, comprimir ni bloquear por
   recomendación de peso. Progreso en bytes, cancelación y reintentos por archivo
   o parte. Guardar y publicar siguen siendo acciones distintas.
3. Tamaños enteros positivos en bytes. PUT si `< 32 MiB`; desde **32 MiB inclusive**
   multipart de 8 MiB, última parte posiblemente menor. Dos transferencias
   simultáneas inicialmente. No persistir porcentajes ni una fila por parte.
4. Por revisión: hasta 20 JPEG/PNG/WebP de 12 MiB cada uno, tres MP4 de 220 MiB,
   un GLB de 100 MiB y un USDZ opcional asociado al GLB de 100 MiB.
   Máximo conjunto **524.288.000 bytes**, incluyendo medios reutilizados y USDZ.
   No sumar dos veces original y sustitución ni contar otras revisiones.
5. SHA-256 único entre activos listos del mismo proyecto. Copias físicas
   independientes entre proyectos. Historial multimedia indefinido sin interfaz
   de historial. Sin eliminación editorial definitiva.
6. `Cache-Control: no-store` para los medios controlados. Sin redirección a
   objetos R2 ni autorización por conocimiento de la clave. Archivar no retira
   una publicación. Restaurar nunca republica.
7. Limpieza automática con cuarentena mínima de siete días y doble comprobación.
   Solo Cloudflare para almacenamiento y recuperación. Se sustituye la previsión
   de Synology del plan inicial; tampoco se presupone otro bucket de respaldo.

## Diagnóstico y compatibilidad

- `0000` limita `assets.asset_format` a tres tipos. Un cambio de enum en TypeScript
  no basta. `assets.project_id` exige un proyecto ya creado; la reserva de un
  proyecto nuevo debe existir sin crear un borrador vacío.
- `0001` protege el contenido listo, el estado editorial y las claves publicadas;
  `0002` permite abortar el lote; `0003` protege identidad y sesiones; `0004`
  referencia la portada mediante `(revision_id, cover_id)` en `revision_assets`.
  Las cinco migraciones permanecen intactas.
- `src/lib/db/editorial.ts` copia relaciones en creación de borrador, recuperación
  y retirada activa o diferida al restaurar. Ampliar también las comparaciones
  de integridad, el guardado antiguo, descarte, copia desde conflicto y portada.
  La copia actual con prefijos `fixtures/` no es una copia R2.
- `src/lib/auth/commands.ts`, los tipos de contenido y `src/lib/admin/editor.ts`
  solo conocen tres tipos. El editor usa hoy `public_key`; necesitará URLs
  privadas para borradores. `preview.ts` filtra la galería por «no modelo»:
  cambiar a lista explícita de imagen/video para no mostrar un ZIP como imagen.
  Revisar selector, contadores, inspección, CSP del editor y visor. Evitar
  lecturas de binarios en SSR y mantener la proyección pública de una consulta.
- `tests/fixtures/baseline/server.mjs` incluye **30 fotos** en `galeria`.
  El esquema anterior tampoco limitaba a tres videos ni a 500 MiB. Antes de
  migrar, inventariar excesos por revisión en la copia sintética. Nunca truncar,
  modificar históricos ni despublicar. **Decisión aprobada:** conservar la
  lectura y reproducción exacta de conjuntos heredados, incluidos despublicar,
  recuperar y editar texto sin cambiar los medios. Para cualquier alta, copia a
  otro proyecto o conjunto multimedia modificado, exigir los límites completos.
  Comparar contra una revisión previa del mismo proyecto en servidor, nunca
  aceptar una excepción enviada por el cliente. Sembrar la muestra heredada
  antes de `0005` y mantener 9/9; no relajar la API ni modificar la muestra.

## Diseño de `0005_media_uploads`

Una única migración posterior a `0004`, con Drizzle, snapshot y journal
correspondientes. Sin retroeditar SQL ni snapshots anteriores. Dos tablas nuevas
propuestas: reservas temporales y candidatos de limpieza. La segunda evita
convertir una reserva expirada en la única prueba de que falta borrar un objeto.

### Activos y relación por revisión

| Lugar | Cambio e invariantes |
|---|---|
| `assets` | Añadir `kind=usdz`, MIME `model/vnd.usdz+zip`, tamaño 1–104.857.600 bytes al CHECK. Conservar `model` para GLB, estados, SHA-256, claves únicas, titular y protección de contenido. |
| `revision_assets` | Añadir `model_asset_id` nullable, obligatorio solo para `usdz`; GLB y USDZ con posición cero. La unicidad existente `(revision_id,kind,position)` limita cada uno a uno. |
| Relación USDZ | FK compuesta `(revision_id,model_asset_id)` a la PK `(revision_id,asset_id)` de la misma tabla, sin cascada. Comprobación de inserción de que el destino es `model`, no el propio USDZ. Las FK existentes comprueban proyecto, tipo y revisión. Prohibir cambiar la asociación por UPDATE. |
| `revision_options` | Sin cambio funcional. Preservar FK de portada, texto, Bloom y protecciones. USDZ no puede ser portada. |

Insertar GLB antes de USDZ también en `INSERT … SELECT` (orden explícito).
Al sustituir, retirar primero las opciones dependientes y el vínculo USDZ,
después el GLB, y reconstruir dentro del mismo lote. Sin borrar el activo
histórico. En la duplicación remapear los dos UUID y la portada. No aceptar
`ready` USDZ de nueva creación fuera del lote que confirma también su GLB.
Una reserva provisional no es un activo editorial. Un USDZ retirado sin otras
referencias puede quedar físicamente en cuarentena, nunca como USDZ utilizable
sin modelo. No crear una relación global GLB→USDZ: un mismo GLB puede tener
variantes distintas en revisiones diferentes.

Controlar cantidades y suma en el servicio y con una comprobación SQL final
que aborte el lote antes de confirmarlo. Usar los tamaños verificados de D1,
no el total enviado por el cliente. Aplicar a todas las vías de escritura;
controlar en publicación que se trata del borrador guardado y validado.
Evitar sumar toda la revisión por cada fila insertada; la excepción histórica
impide un simple trigger universal de 20 filas durante la copia.

### `media_uploads`: una fila por archivo que requiere trabajo

| Grupo | Datos y reglas |
|---|---|
| Identidad | `id` UUID PK, `operation_id` de guardado, `slot` estable, `user_id` FK a usuario, huella canónica de petición. Unicidad `(operation_id,slot)`. Mismo ID con contenido distinto → 409. |
| Destino | UUID objetivo, modo `new`, `edit` o `copy`, versiones base y revisión esperada cuando corresponda. UUID de destino sin FK obligatoria mientras el proyecto no exista; comprobar ausencia en alta y existencia/versión en edición dentro del lote. En copia, registrar procedencia autorizada y proteger el activo origen mientras se lee. |
| Archivo | Tipo, MIME, nombre acotado, bytes esperados, SHA-256 hexadecimal, ID de activo previsto, clave temporal y definitiva de servidor. USDZ identifica el GLB previsto del manifiesto. En deduplicación resolver al ID real antes de asociar. |
| Transporte | `put`, `multipart` o `copy`, ID multipart cuando proceda; identificador de versión/ETag del objeto verificado. No guardar URLs firmadas, credenciales, sesión, binarios ni manifiestos completos por fila. |
| Control | Estado, versión monotónica de reserva, vencimiento, arrendamiento temporal de verificación, fechas UTC, error acotado y resultado mínimo confirmado (revisión y versiones). |

CHECK de estados, método/tamaño, formato, digest y coherencia de campos
dependientes. Usuario y destino inmutables. Servidor valida la pertenencia de
todas las filas del lote, el número de archivos y la huella de la intención
completa. No confiar en IDs del cliente como autorización. Referencias de
procedencia y resultado temporales no deben bloquear el descarte posterior.

Índices propuestos: único `(operation_id,slot)` para reintento y confirmación,
`(user_id,status,expires_at)` para cuotas, `(status,expires_at)` para barrido,
únicos parciales de claves temporal y final reservadas, e índice parcial de
activo de origen para copias vigentes. Derivar claves desde UUID cuando sea
posible y eliminar índices redundantes tras revisar planes. Las claves reservadas
son de objetos nuevos, no del activo reutilizado.

### `media_gc`: registro mínimo y temporal de cuarentena

`storage_key` PK, ID de activo si existe, `first_unreferenced_at`,
`next_check_at`, estado `quarantined` o `deleting`, versión de control,
identidad del objeto y último error acotado. Índice `(state,next_check_at)`.
Sin FK que impida conservar la orden de borrado tras retirar metadatos.
No representa una segunda biblioteca de archivos. Alternativa: reutilizar
`media_uploads` con filas artificiales incluso para objetos sin reserva;
ahorra una tabla pero mezcla permisos de usuario y operaciones de limpieza.

### Ejecución futura y reversibilidad

1. Solo en D1 local desechable tras autorización. Probar desde vacío y desde
   `0004` poblada con datos sintéticos de las tres clases de revisión, archivos,
   portadas y proyectos archivados. Guardar inventario, hashes lógicos y planes.
2. SQLite no amplía el CHECK de `assets` con un simple ADD COLUMN. Preparar
   tablas de reemplazo y copiar explícitamente padre → vínculos → opciones,
   conservando IDs y valores; asociación nueva a NULL en datos anteriores.
   Sustituir las antiguas en orden inverso de dependencias. Verificar los
   destinos de las FK tras renombrar. Recrear índices y los nueve triggers
   dependientes, incluido `revision_public_media` sobre `project_revisions`.
   No confiar en desactivar FK ni en la regeneración automática de triggers.
3. Validar atomicidad del procedimiento con el ejecutor D1 local, fallo inducido,
   `foreign_key_check`, `quick_check`, igualdad de filas y equivalencia pública.
   Medir pico de espacio, duración y escrituras de reconstrucción. Si no cabe
   en los límites, detener la transición y revisar antes de proponer otra vía.
4. Comparar dos reconstrucciones y reaplicación sin efectos. Actualizar las
   expectativas exactas de `tests/schema.mjs`. Reversión durante el ensayo:
   recuperar la copia previa íntegra. Una vez existan USDZ reales, no volver
   a `0004` descartando asociaciones; requerir plan compatible de recuperación.

## Contratos de servicio (no son endpoints implementados)

Cada petición privada revalida Better Auth, `active_google`, permisos, origen
y protección CSRF en mutaciones. Ambos roles editan proyectos activos. Solo
administradores gestionan archivados, retirada y recuperación. Mantener
`AUTH_GATE`, `lock_version`, `edit_version` y validación de autoría del servidor.

| Operación | Entrada → resultado |
|---|---|
| Reservar | Intención, destino, versiones, posiciones, activos conservados, sustituciones y manifiesto de archivos → IDs, modo, plazos y deduplicación por proyecto. No crea proyecto visible. |
| Autorizar transferencia | Reserva propia vigente y número de parte válido → PUT temporal solo a `pending/`, firma corta (~10 min), MIME y condiciones admitidas. Renovar bajo demanda; nunca entregar permisos sobre claves finales. |
| Consultar / reanudar | Usuario y operación → estado y partes recibidas verificadas con R2. Tras recarga puede requerir reseleccionar el mismo archivo. Sin polling continuo. |
| Completar / preparar | Verificar partes, orden, tamaño y versión; completar multipart en servidor. Validar estructura y SHA-256 real antes de preparar clave nueva `projects/{uuid}/{tipo}/{uuid}.{ext}`. |
| Confirmar guardado | Intención original y todas las reservas preparadas → lote D1 único con proyecto si es nuevo, activos, asociaciones, opciones, evento, versiones y resultado idempotente. No publica. |
| Cancelar | Revocar confirmación y nuevas firmas, abortar multipart si existe, poner residuos en cuarentena. Una cancelación tardía no deshace un guardado confirmado. |
| Duplicar | Resolver borrador o publicación autorizada, o manifiesto explícito de conflicto. Copiar y verificar internamente todos los objetos a claves propias antes de crear el destino en D1. Nunca compartir propiedad entre proyectos. |
| Leer | `/admin/media/{id}` con sesión o `/media/{public-id}.{ext}` con autorización de publicación actual en D1 antes de GET, HEAD, Range o 304. Entregar flujo R2, MIME fijo, `nosniff`, `no-store`, ETag y 206/416. Sin exponer `storage_key`. |

Estados de reserva: `reserved → uploading → verifying → prepared → committed`.
Una copia interna puede pasar de `reserved` a `verifying`. Reintentar una parte
no cambia de estado. Fallos transitorios conservan la fase y permiten retomar
con versión y arrendamiento; `failed`, `cancelled`, `expired` son terminales
sin confirmación. Una operación con archivos pendientes no confirma parcialmente.
Conservar el resultado del grupo al menos siete días para resolver respuestas
perdidas; una vez purgado consultar la versión real, no recrear automáticamente.
Plazo recuperable propuesto de 24 h, condicionado a reautorización. `assets`
mantiene sus tres estados; `prepared` no equivale a `ready`.

Errores: 401 sesión ausente, 403 operación privada prohibida, 404 público
inaccesible, 409 versión o intención incompatible, 413 exceso, 415 formato,
422 integridad, 429 cuota, 503 fallo temporal. No devolver detalles internos.

## USDZ, Apple y perfil de validación

- GLB sigue siendo el modelo principal para visor, Bloom y Android. `ios-src`
  solo con URL autorizada del USDZ de la misma revisión. Sin atributo,
  `model-viewer` genera USDZ temporalmente en Apple. No generar en servidor ni
  incluir USDZ en galería, portada o reproductor MP4. No abrir acceso anónimo
  a borradores para que Quick Look funcione.
- Selección conjunta en cualquier orden; rechazar el guardado de un USDZ sin
  GLB. Mostrar la asociación solo cuando exista. Al cambiar GLB: pedir sustituir,
  conservar explícitamente o retirar USDZ. Validar en servidor la decisión
  contra la versión previa. Al quitar GLB, quitar el vínculo USDZ del borrador
  con aviso. Nunca mutar la pareja histórica. Al volver a otra revisión,
  restaurar exactamente su pareja. Una copia debe remapear ambos IDs.
- Admitir animaciones compatibles sin modificar bytes. El prototipo 1D solo
  comprobaba la primera cabecera ZIP, método sin compresión, alineación y
  extensión de la capa raíz. No basta. Verificar mediante rangos acotados el
  directorio central, límites y coherencia de las entradas locales, raíz USD,
  alineación de datos a 64 bytes, ausencia de cifrado, compresión, recorridos
  de ruta, solapamientos, duplicados y contenido activo no permitido. No extraer
  genéricamente ni aceptar ZIP arbitrario. Revisar dependencias externas de
  las capas: una inspección de ZIP no demuestra que USDC sea autocontenido.
  Si no se puede validar el perfil con seguridad en Free, no activar el formato
  sin consultar. Probar animaciones y apertura en iOS físico; no prometer
  compatibilidad por extensión ni sustitución automática si falla el personalizado.
- Para todos los formatos comprobar tipo real, longitud y estructura, limitar
  lecturas, dimensiones y complejidad. GLB autocontenido, MP4 y fotos sin
  transformación. Mantener fuera SVG, CSS, HTML, XML y feeds; aplicar el
  [registro de seguridad](PHASE_6_SECURITY.md) antes de cargas y producción.
  No ampliar CSP salvo el endpoint S3 necesario ni registrar firmas.

## Consistencia, limpieza y recuperación

- R2 y D1 no comparten transacción. Verificar provisional, fijar versión y
  promover a clave distinta no escribible por el cliente. No equiparar ETag
  multipart a SHA-256 ni aceptar el hash del cliente como verificación.
  Probar escritura por binding con flujo de longitud conocida y SHA-256
  esperado; no cargar 220 MiB en memoria. Si no cumple CPU/integridad,
  detener y replantear antes de habilitar cargas reales.
- Si dos reservas compiten por el mismo digest, gana el índice parcial de
  `assets`. Releer y reutilizar solo dentro del proyecto si la intención y la
  versión siguen vigentes; poner la copia sobrante en cuarentena. Si cambian
  permisos o versión, no modificar el borrador anterior. Un error de resultado
  incierto exige releer el recibo antes de reintentar, nunca borrar a ciegas.
- Verificar objetos del borrador y volver a validar versión en el lote de
  publicación. Mantener la publicación previa si falla. Una clave pública no
  concede acceso. Tras despublicar, nuevas lecturas públicas devuelven 404;
  ante fallo D1, 503 sin bytes. No se revocan descargas ni flujos ya iniciados.
- Primera comprobación de orfandad: ninguna referencia en `revision_assets`
  de cualquier estado, tampoco en archivados, reservas, copias, confirmaciones
  o recuperaciones activas. Registrar identidad y primer instante sin referencias.
  Si reaparece una referencia, cancelar la cuarentena y reiniciar el plazo
  ante una futura orfandad. Nunca inferir orfandad de una consulta fallida.
- Tras **7 × 24 h** o más, segunda comprobación completa en lote D1 y toma
  exclusiva de `deleting`. Bloquear desde ese momento cualquier nueva
  asociación, reutilización o reserva de esa clave. Comprobar identidad en
  R2, eliminar solo la clave inmutable reclamada y cerrar la orden al confirmar
  ausencia. Si se interrumpe, reanudar desde la orden. Si la identidad difiere,
  aislar y alertar. Índices y lotes pequeños con cursor; sin escaneo por petición.
  No aplicar expiración ciega de 48 h a objetos completos. Interrumpir multipart
  incompleto una vez vencida la reserva no elimina un activo confirmado.
- **Solo Cloudflare:** D1 Free ofrece siete días de Time Travel para metadatos,
  no restaura bytes R2. Suspender limpieza y escrituras durante la recuperación,
  conciliar el inventario antes de reabrir y revisar sesiones y publicaciones.
  El historial protege frente a sustituciones lógicas, no frente a pérdida
  del bucket, borrado físico o compromiso de la cuenta. No hay copia externa,
  RPO/RTO garantizados ni recuperación asegurada de un binario perdido.
  Ante ausencia de bytes referenciados, alertar y devolver indisponibilidad;
  no quitar referencias ni sustituir por otro archivo. No utilizar Synology.

## Presupuesto y resultados de esta revisión

- Inspección local de `0000`–`0004`: 11 tablas, 23 índices explícitos, dos
  vistas, 20 triggers. La propuesta sumaría dos tablas y hasta siete índices
  explícitos; reutilizar la PK compuesta de vínculos. Añadir guardas de
  asociación y exclusión durante borrado. Medir coste de FK inversa antes de
  decidir si hace falta índice parcial adicional para `model_asset_id`.
- `model-viewer` instalado selecciona `iosSrc` o `prepareUSDZ()` según presencia
  del primero. El experimento 1D probó USDZ sintético mínimo y hasta 100 MB
  en transferencias locales; firma S3 offline, sin demostrar subida real.
- Aritmética de límites: 33.554.431 bytes → PUT; 33.554.432 → 4 partes;
  100 MiB → 13; 220 MiB → 28. Los máximos individuales suman 1.100 MiB:
  comprobar siempre el global de 500 MiB. Máximo 25 relaciones por revisión.
- Proyección, no medición del nuevo esquema: 4.800 proyectos y cuatro
  revisiones con USDZ implican hasta 19.200 vínculos USDZ; entre 4.800 y
  19.200 objetos adicionales si se usa en todos y se reutiliza o cambia en
  cada revisión. Con 1 KiB estimado por vínculo e índices y 1 KiB por activo
  e índices, serían unos 25–39 MB adicionales, más tablas operativas y
  espacio libre de SQLite. Contrastar con los 147 MB base de 6G y el tope
  de 500 MB por D1. A 40 proyectos × 10 cargas/mes, siete días de recibos
  equivalen a unas 93 filas con ritmo uniforme; dimensionar también picos,
  reintentos y residuos. Medir tamaño real, no asumir estos presupuestos.
- R2 adicional: 4.800 × 100 MiB ≈ 503,3 GB con un USDZ máximo por proyecto,
  sin sustituciones; cuatro distintos multiplican por cuatro. Con 25 % de
  adopción a 20 MiB serían 25,2 GB extra (~0,47 USD/mes marginales a
  0,0185 USD/GB-mes una vez consumida la franquicia). El límite por revisión
  no limita el historial total.
- Workers Free: 100.000 solicitudes/día, 10 ms CPU, 128 MB por isolate.
  D1 Free: 5 millones de filas leídas y 100.000 escritas/día. No hacer
  comprobaciones pesadas ni listados en SSR. Validar MIME y rangos con
  presupuestos explícitos, limitar concurrencia y medir por separado
  firma, verificación, copia y autorización. Los tiempos locales no son CPU
  remota. A 1.000 visitas con 15 peticiones de medios más HTML se estiman
  16.000 invocaciones/día antes de administración, bots y AR adicional.
- Tras aprobación: verificar límites exactos y +1 byte, USDZ huérfano o ajeno,
  decisión de sustitución, copia, retirada activa y diferida, recuperación,
  carreras de guardado/limpieza, vencimiento, repetición y fallos parciales.
  Repetir esquema, identidad, contenido, publicación, escala y planes SQL
  en copias sintéticas aisladas. Resultados de implementación al inicio de este documento.

Referencias locales: [1D](PHASE_1D.md), [1E](PHASE_1E.md),
[5](PHASE_5.md), [6D.1](PHASE_6D_1.md), [6G](PHASE_6G.md).
