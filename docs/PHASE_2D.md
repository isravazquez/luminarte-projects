# E2 · 2D — Propuesta pública independiente de la fuente

Se conserva Astro 7. El titular aceptó las diferencias menores de [2C](PHASE_2C.md).
La AR física en Android e iOS sigue pendiente antes de producción.

## Contrato

- [La ruta](../src/pages/preview/%5Bslug%5D.astro) decide el estado HTTP, la caché y
  `X-Robots-Tag`. Llama una vez a `getPublishedProposal(slug)`. El resultado
  `null` representa una propuesta sin publicación (404); un error de origen o
  una identidad ambigua produce 502 sin exponer la respuesta interna.
- [Proposal](../src/lib/content/types.ts) contiene `slug`, `name`, `description`,
  `model`, `images` y `videos`. Los tres campos singulares opcionales usan `null`;
  las colecciones son listas ordenadas de URLs, vacías cuando no hay recursos.
  El objeto representa una sola revisión y no transporta identificadores del CMS.
- [Proposal.astro](../src/components/Proposal.astro) recibe solo `project` y
  conserva los fallbacks, portada, resumen, galería, metadatos y acciones. No
  consulta datos ni decide permisos. La URL de compartir sigue siendo la pública
  de la solicitud. Antes de reutilizarlo en un borrador privado deberán
  controlarse compartir, analítica, permisos y caché de forma explícita.
- [El adaptador temporal](../src/lib/content/strapi.ts) solo consulta el
  fixture local. Valida la respuesta, normaliza medios planos y anidados,
  descarta medios opcionales inválidos y preserva el orden. No hay doble lectura
  ni fallback a servicios reales. La sustitución futura se concentra en
  [la entrada de contenido](../src/lib/content/index.ts).

## Verificación local

Node 24.24.0, instalación offline en copias aisladas sin variables privadas.
`npm run test:content` (tres pruebas con respuestas simuladas), `npm run check`
(20 archivos, sin diagnósticos) y `npm run build` correctos. Con `npm run fixtures`
activo, ejecutar `npm run dev` y `npm run test:public -- dev`; después del build,
`npm run preview` y `npm run test:public`. Los servidores se ejecutan en terminales
independientes. Las nueve propuestas pasaron en ambos modos, además de los casos
de error, recursos de marca, módulos del visor y metadatos.

Comparación adicional con el build local de 2C en el mismo origen y puerto:
HTML o cuerpo de error, estado, caché y directiva de robots idénticos en
11/11 respuestas (nueve propuestas, ausencia y error del proveedor).
`dist/client` idéntico byte a byte. No se repitieron capturas ni AR física.

Vite omite el preempaquetado en desarrollo cuando escanea el `Footer.ts`
local no versionado. Aunque el chequeo de tipos ya lo excluye, la detección
de entradas de Vite es independiente. Se reprodujo el éxito de las nueve rutas
en una copia limpia sin ese archivo y sin el error de escaneo.

## Recomendación para la Fase 3

Definir primero el esquema de proyectos y revisiones en D1 local desechable.
Probar unicidad del slug, pertenencia de la revisión al proyecto, como máximo
una publicada, orden de medios e integridad de autoría. Comprobar que editar un
borrador no altera la lectura pública y que una publicación fallida mantiene
la versión anterior. Comparar las nueve propuestas con el contrato antes de
sustituir el lector temporal. Tratar por separado el historial remoto existente
`0000`, `0001`, `0003`; no asumir aplicada `0002_media.sql`.
