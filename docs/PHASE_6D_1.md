# 6D.1 · Editor visual local

## Revisión

Con Node 24 desde `luminarte-projects`: `npm run demo:editor`. Abrir
`http://127.0.0.1:4330/`. El panel 6C sigue en `https://127.0.0.1:4328/login`.
El editor es un sitio Astro estático independiente, sin bindings, API, cuentas
ni ruta en el Worker. Solo para datos de prueba en esta máquina.

1. Editar el nombre, seleccionar texto y aplicar formato. Probar Ctrl/Cmd+S.
   El borrador de ejemplo empieza guardado. **Proyectos → Nuevo proyecto**
   abre el estado vacío. En pantallas estrechas, usar **Ver propuesta**.
2. Arrastrar imágenes o MP4, cambiar portada y abrir `…` en cada archivo
   para moverlo, sustituirlo o quitarlo. En el modelo, sustituir
   `tests/fixtures/baseline/lit.glb` por `plain.glb` y viceversa.
3. Alternar escritorio, celular y pantalla completa. El marco usa el componente
   público `Proposal.astro`, su layout, estilos y visor. Un adaptador de prueba
   actualiza el DOM, el contenido de la galería y la vista sin modelo. Con
   modelo, la portada se usa como póster de los videos; sin modelo ocupa su lugar.
   Ampliación local simplificada. Sin AR ni navegación comercial desde el marco.
4. Guardar, publicar, compartir, editar de nuevo y actualizar. Comparar el enlace.
   Probar `… → Duplicar última versión guardada` con cambios sin guardar.
   Comparar con `… → Simular conflicto → Guardar una copia independiente`.
   Cambiar de proyecto desde **Proyectos**. El mismo menú permite restaurar.
5. Escribir sin guardar y recargar la pestaña para probar la recuperación.
   Solo se ofrece el último texto editado en esta pestaña. No recupera archivos
   ni reconstruye la base del proyecto. Usar exclusivamente material sintético.

**Real en el navegador:** entradas, controles, atajos, formatos limitados,
previsualización, archivos y sus URL de objeto, detección preliminar de emisión,
Bloom cuando WebGL y el visor lo admiten, orden, portada, preferencias y
recuperación mediante `sessionStorage`. La lectura del encabezado JSON de un
GLB no sustituye la validación de seguridad y compatibilidad de la fase 7.

**Simulación:** proyectos, estados editoriales, archivo y copias viven en memoria
y se pierden al recargar. Los enlaces `.invalid` se pueden copiar, pero no
resuelven. WhatsApp muestra un mensaje sin enviarlo; el QR es ilustrativo.
El conflicto es inducido y representa la última versión mediante el último
guardado local. No hay concurrencia, publicación, cargas ni copias físicas.

## Auditoría de las decisiones aprobadas

Base: `src/lib/db/{schema,editorial.ts,access.ts}`, `migrations/0001_editorial_guards.sql`,
`src/lib/auth/commands.ts`, `src/lib/content/{types,d1}.ts` y
`src/components/{Proposal,ModelViewer,GalleryGrid}.astro`. Las siguientes
son propuestas de evolución, **sin cambios de esquema ni ejecución de migraciones**.

| # | Decisión | Compatibilidad y trabajo pendiente |
|---|---|---|
| 1 | Editor dividido | Presentación compatible. Falta una lectura privada de carga inicial con proyección de revisión, medios y versiones, sin usar el lector de publicaciones para borradores. |
| 2 | Nombre obligatorio | La BD exige nombre no vacío al publicar, pero `create` inicia un borrador vacío y `save` acepta espacios. Exigir nombre recortado en comandos de usuario y definir límites comunes. Descripción vacía y `media: []` son válidos. |
| 3 | Zona unificada | La referencia ya distingue `model`, `image` y `video`. Un GLB en posición 0. El selector no implica carga: validación de binarios, progreso y almacenamiento corresponden a 7. |
| 4 | Portada automática/manual | Hoy se usa la primera foto. Falta una selección opcional por revisión, independiente del orden y consistente entre listado, visor sin GLB, póster y metadatos. |
| 5 | Emisión y Bloom | El visor ya detecta mallas emisivas y permite alternar Bloom. Falta persistir el valor inicial por revisión y aplicarlo al visor. No inferir emisión definitiva solo por la presencia de materiales no utilizados. |
| 6 | Enlace automático | `projects.slug` único, 3–120 caracteres, minúsculas ASCII. `project_permalink` lo fija tras la primera publicación, aun despublicada. Generar sufijo aleatorio, resolver colisiones antes de publicar y no recalcular un enlace ya fijado. |
| 7 | Guardado y recuperación | `save` y versiones compatibles. Para uso real aislar texto temporal por usuario, proyecto/nuevo y versión base, con caducidad y limpieza al cerrar sesión. Nunca almacenar tokens o medios allí. |
| 8 | Duplicación independiente | No existe comando. Requiere identidad, slug, revisión, activos y claves de destino propios. Ver aislamiento abajo. |
| 9 | Guardar y publicar | Ya son comandos distintos. Solo publicar un borrador guardado e identificado por sus versiones; no guardar automáticamente al pulsar Publicar. |
| 10 | Enlace, WhatsApp y QR | Existen URL pública, WhatsApp y compartir. Falta QR real y la integración del menú privado. Usar exclusivamente la URL canónica de la publicación vigente, nunca la URL de vista privada. |
| 11 | Conflictos | `lock_version` y `edit_version` y respuesta 409 ya existen. Conservar el estado local, volver a leer la versión autorizada o copiar la edición local sin sobrescribir. No reintentar en silencio. |
| 12 | Archivo | `archive`/`unarchive` son de administrador; no borran ni despublican. Aplicar permisos en el servidor incluso si se oculta la acción. |
| 13 | Vista privada | La presentación pública es reutilizable. La vista real necesitará sesión y autorización, `no-store`, `noindex`, medios privados y exclusión de analítica, acciones externas y metadatos compartibles. No abrir parámetros de borrador en `/preview/[slug]`. |
| 14 | Texto con formato | `description` hoy es texto plano escapado. Añadir formato versionado con compatibilidad de lectura; ver seguridad abajo. |
| 15 | Orden por tipo | `revision_order(revision_id,kind,position)` y lectura ordenada ya lo permiten. Normalizar posiciones contiguas desde cero por tipo en el servidor. |
| 16 | Sustitución | Cambiar la referencia del borrador, no el binario original. Mantener posición, texto alternativo y portada si procede; revisar compatibilidad de emisión al cambiar GLB. |
| 17 | Primera escritura | El comando `create` deja un borrador vacío. Extenderlo o añadir un comando de primer guardado atómico, no encadenar dos POST. Ver secuencia abajo. |
| 18 | Propuestas alternativas | Una identidad independiente por alternativa. No hacen falta ramas, múltiples publicaciones por proyecto ni nuevas relaciones de historial. |
| 19 | Origen de copia | Priorizar borrador persistido, después publicación vigente; sin ninguno, no recuperar históricos implícitamente. Distinguirlo expresamente de la copia de un conflicto. |
| 20 | Confirmaciones | Primera publicación directa. Confirmar solo cuando hay una publicación vigente que se va a sustituir. Volver a validar versiones en el servidor al confirmar. |

## Aislamiento multimedia y primera escritura

`revision_assets` enlaza `(revision_id,project_id)` y `(asset_id,project_id,kind)`.
Los vínculos que `draft`/`restore` copian dentro de un proyecto **no sirven para
duplicar entre proyectos**. `storage_key` y `public_key` son únicas globalmente;
`asset_content` deduplica por `(project_id,sha256)` solo los activos listos.
Reutilizar la misma clave pública también acoplaría la retirada de dos propuestas.

- Autorizar lectura y creación; fijar la revisión de origen, `lock_version` y
  `edit_version`. Generar UUID y slug de destino. No copiar publicación,
  sesiones, eventos internos ni autoría como identidad del nuevo operador.
- Construir un mapa de ID origen → ID destino por activo. Remapear portada,
  atributos y asociaciones, conservando tipo, posición y configuración compatible.
  La demo clona los metadatos y asigna nuevos ID; solo comparte bytes inmutables
  del navegador mientras haya referencias. Cada sustitución usa una nueva URL.
- Para 7, preferir una copia de objeto con clave de destino propia y posterior
  verificación de tamaño, tipo y hash. Ninguna URL privada ni permiso de lectura
  de un proyecto debe servir al otro. La deduplicación física compartida exigiría
  otro modelo de objetos, referencias y ciclo de vida, innecesario inicialmente.
- D1 y almacenamiento de objetos no forman una transacción conjunta. Preparar
  copias fuera del espacio público, revalidar permisos, versión y estado antes
  del `batch` final, hacer la operación idempotente y limpiar únicamente objetos
  temporales propios ante fallo. Evaluar una tabla de trabajos si la operación
  necesita reanudación. No presentar una copia parcial como completa.
- En un proyecto nuevo, abrir, escribir y previsualizar no crean filas. En el
  primer guardado sin archivos, usar un solo `batch` con autorización, identidad,
  borrador ya validado y eventos. Para archivos locales, la FK de `assets` exige
  el proyecto: preparar temporalmente mediante una operación autorizada iniciada
  al guardar y finalizar de forma atómica, o diseñar un estado de preparación
  recuperable antes de habilitar cargas. No alterar el borrador previo si falla.

## Cambios de esquema a evaluar

- Portada: asociación opcional por revisión con FK a `(revision_id,asset_id)`
  de `revision_assets`, limitada a imagen de la misma revisión. Ausencia = automática.
  Impedir cambios sobre revisiones publicadas o históricas. `save` reemplaza todas
  las asociaciones: actualizar la selección en el mismo lote, en orden de FK.
- Bloom: preferencia por revisión (`auto`, `on`, `off`), por defecto automática.
  Mantener la detección del visor y no forzar efectos sobre mallas no emisivas.
- Formato: discriminador `plain` por defecto para todo dato anterior y un formato
  limitado versionado para nuevas revisiones. Alternativa: tabla de opciones por
  revisión para evitar reconstrucciones de tablas con FK en SQLite. Cualquier
  opción necesita protección equivalente a `revision_transition`, copia en
  `draft`/`restore` y duplicación, y pruebas de inmutabilidad.
- Si se registra duplicación como evento específico, ampliar el `CHECK` de
  `project_events` o conservar los eventos válidos de creación. No exponerlos.
  Ni el slug automático, ni el orden por tipo, ni el archivo requieren migración.

## Texto seguro

No convertir textos antiguos en Markdown automáticamente. Definir una gramática
cerrada de texto, negrita, cursiva, listas y saltos. Validar longitudes, cantidad
de nodos y profundidad en servidor. Usar el mismo analizador en editor y página
pública; renderizar elementos conocidos con texto escapado. Sin `set:html`,
`innerHTML`, estilos, HTML arbitrario, enlaces, imágenes remotas ni atributos
introducidos por el usuario. Generar resumen, Open Graph y WhatsApp desde texto
plano, sin marcadores, y mantener el CSS corporativo. Probar etiquetas, eventos,
entidades, marcadores incompletos, Unicode, límites y revisiones anteriores.

## Frontera de entrega

6D.1 cubre únicamente la interacción local. La lectura y escritura privadas,
control de versiones y primer guardado quedan para la integración posterior de
6D; la gestión editorial, publicación, copia y distribución reales para las
entregas posteriores correspondientes, sin anticipar administración de usuarios
de 6F. Cargas, validación física, almacenamiento, progreso y aislamiento de objetos
quedan para 7. Ningún cambio de D1, R2, autenticación ni lector público en esta entrega.
