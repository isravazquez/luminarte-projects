# Fase 5 · Lectura pública en D1

`getPublishedProposal` delega en [el lector Drizzle](../src/lib/content/d1.ts).
Una única consulta por slug enlaza la publicación vigente y sus medios ordenados.
Los índices `projects_slug_unique`, `revision_published`, `revision_order` y la
clave primaria de `assets` permiten resolverla sin recorrer las tablas. Los
enlaces externos son opcionales: una revisión sin medios sigue siendo visible.

La proyección solo incluye slug, nombre, descripción, tipo y clave pública.
No hay lectura de cuentas, sesiones ni campos de autoría. Archivar conserva la
publicación. Recuperar crea un borrador; solo publicar sustituye el contenido
visible. Una propuesta sin publicación devuelve 404 con `no-store`. Un fallo
de D1 devuelve 502 con el mismo mensaje genérico que el lector anterior.

El HTML público exige revalidación en cada solicitud para no reutilizar una
revisión retirada. Se eliminó la ventana anterior de 120 s más 300 s de
contenido obsoleto. La URL canónica, Open Graph y compartir usan la ruta
permanente sin parámetros. Los archivos estáticos conservan su política propia.

## Medios

`MEDIA_ORIGIN` es el origen público de los objetos. Las claves son rutas
relativas con segmentos de letras ASCII, números, punto, guion o guion bajo;
no se aceptan segmentos vacíos, `.` ni `..`. No se usa la clave de almacenamiento
como alternativa. Solo en el origen local de pruebas se retira el prefijo
`fixtures/<uuid>/` para reutilizar archivos entre proyectos. En un futuro
origen público de R2 se conserva la clave completa. El lector no descarga los
binarios ni requiere un binding R2. Despublicar la página no revoca por sí
solo las URLs de objetos que ya se hayan compartido.

### R2: acceso después de despublicar (propuesta para la integración futura)

Si se requiere que un enlace directo deje de funcionar al despublicar, mantener
el bucket privado, sin acceso alternativo por `r2.dev` o dominio público del
bucket. Apuntar `MEDIA_ORIGIN` a una ruta de entrega controlada por el Worker.
Una clave difícil de adivinar o una URL firmada con caducidad no proporcionan
revocación inmediata: una firma válida puede seguir sirviendo hasta que expire.

Para cada GET o HEAD, incluidos rangos y solicitudes condicionales, consultar
por `public_key` y comprobar en D1 que el recurso está listo y asociado a una
revisión actualmente publicada del mismo proyecto. Solo entonces leer el objeto
privado por `storage_key`, sin exponer esa clave ni redirigir al bucket. Servir
en streaming, conservando MIME, CORS y rangos para vídeo, GLB y AR. El HTML
mantiene su única consulta; medir aparte el coste por solicitud multimedia.

| Transición | Resultado para un enlace directo anterior |
|---|---|
| Archivar sin despublicar | Sigue accesible. |
| Republicar | Solo siguen accesibles los recursos reutilizados en la publicación vigente. |
| Despublicar | 404 genérico desde la siguiente comprobación, incluso si se conoce la clave. |
| Recuperar como borrador | Sigue denegado salvo que otra publicación vigente lo autorice. |
| Volver a publicar con el mismo recurso | La misma clave vuelve a estar accesible. |

Comprobar la autorización antes de servir bytes o responder 304. Si D1 falla,
devolver 503 sin contenido del objeto. Usar `Cache-Control: no-store` y evitar
reglas CDN que omitan la comprobación. Antes de habilitar esta política, retirar
rutas públicas anteriores y purgar las copias gestionadas que aún puedan servirse.
No es posible retirar descargas previas, copias de terceros ni bytes ya enviados.

Despublicar no borra objetos: las revisiones históricas y los borradores pueden
necesitarlos. Probar las transiciones anteriores con URLs guardadas, caché
previamente utilizada, GET, HEAD y Range (206 antes de la retirada, 404 después),
incluidos medios compartidos entre revisiones y un fallo de D1. Esta política
queda pendiente de implementación y validación con R2.

## Reproducción local

Ver [README](../README.md) para cargar las nueve propuestas en D1 local.
La carga usa el adaptador sintético como referencia, escribe mediante el
servicio editorial y deja un borrador distinto por publicación. Rechaza una
base con usuarios o proyectos. La sesión sintética se retira al finalizar.
No se necesita el endpoint de contenido para renderizar las páginas.

- `npm run check` y `npm run build` antes de las pruebas del Worker.
- `npm run test:content`, `npm run test:db` y `npm run test:auth`: contratos,
  orden de varias fotos y vídeos, una consulta, cambios de publicación,
  permisos, archivo, recuperación, despublicación y fallo real de lectura
  en una base desechable.
- Con medios locales y Astro Dev: `npm run test:public -- dev`. Con Wrangler
  local: `npm run test:public`. Se comprueban metadatos, galería, visor,
  Bloom, atributos AR, estáticos y rangos HTTP de GLB y MP4.
- Con el servidor de medios: `node tests/scale/run.mjs` mide el SQL generado
  por el lector y verifica el contrato en 5.000, 10.000 y 20.000 proyectos.
  La CI incluye los cambios en `src/lib/content/` en el filtro de escala.

Comparación local con `10c197889c`: nueve enlaces, portada y propuesta ausente
coincidieron en cuerpo, estado, tipo y `X-Robots-Tag` en el build. En desarrollo
solo se normalizó la ruta de la copia temporal en el CSS de Vite. Los 55 archivos
del cliente coincidieron por SHA-256. Las tres escalas dieron 27/27 equivalencias
y 19 filas leídas para ocho medios por propuesta, sin escrituras. Son resultados
del emulador local, no mediciones de CPU de Workers.
