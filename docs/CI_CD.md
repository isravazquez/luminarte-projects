# Intervención integrada en `workers.dev`

El push a `refactor/cloudflare` ejecuta sólo CI. `cloudflare-deploy.yml` necesita
`workflow_dispatch` en esa rama y `initialize_d1=false`. Dejar `confirmation`
vacío para verificar sin migrar ni desplegar. `VALIDATION_OPERATION` debe estar
ausente. No usar el publicador de la PoC ni los flujos de `main`.

El dispatch exige `checks`, `projects` y ambas variantes de escala correctas
para el SHA de la rama. El entorno `cloudflare-validation` está restringido
a esa rama. El build no recibe credenciales. Sólo el último paso accede a ellas.
La concurrencia se serializa sin cancelar una intervención en curso.

## Control previo sin escrituras

[intervention.mjs](../validation/intervention.mjs) coteja la punta, versión activa,
`ASSETS`, `DB`, Google, origen, secretos presentes, esquema e inventario D1.
El operador confirmó Standard, privacidad y [CORS](PHASE_7H_5.md). S3 sólo lista
un máximo de una clave en el bucket autorizado para exigir cero objetos y se
prueba OPTIONS sin cargar archivos. El `dry-run` usa la configuración integrada.
No demuestra todavía la escritura S3, el login real ni el consumo de Workers Free.

Se conservan variables con `keep_vars`, secretos existentes con Wrangler y los
bindings de estáticos y D1 de forma explícita. Se añade `MEDIA_BUCKET`.
Se reutilizan `VALIDATION_GATE` y `VALIDATION_AUTH_SECRET` como `AUTH_GATE` y
`BETTER_AUTH_SECRET`, sin rotación. El cliente y secreto Google y el callback
`/api/auth/callback/google` mantienen el origen existente. Los cinco secretos
del runtime se pasan a Wrangler por tubería privada, fuera del paquete.

## Una sola intervención, tras autorización expresa

1. Coordinar una ventana sin escrituras ni sesiones y reservar la versión
   anterior compatible para reversión. El titular inicia un dispatch nuevo,
   sin reintentos, con `confirmation=integrate:<SHA completo aprobado>:<UUID de la versión anterior>`
   según [release.mjs](../validation/release.mjs). La autorización pertenece
   sólo a ese evento; una versión distinta o una punta nueva detienen el cambio.
2. El preflight y la intervención consultan dos veces **el mismo instante UTC**
   de D1. [Cloudflare](https://developers.cloudflare.com/d1/reference/time-travel/#bookmarks)
   garantiza una conversión estable; el bookmark actual puede avanzar por mantenimiento.
   Se exige un punto válido y reproducible y se cotejan inventario y metadatos
   de escritura antes y después. La intervención obtiene su propio punto justo
   antes de importar. D1 conserva el valor privado; el resumen y el log registran
   UTC y SHA-256 para recuperarlo por `time_travel/bookmark?timestamp=...` y
   cotejarlo durante siete días. Sin registro se aborta. El [lote](PHASE_7H_4.md)
   vuelve a comprobar esquema, datos y metadatos dentro de la importación,
   antes de sustituir tablas. Mantener la ventana sin escrituras.
3. Tras verificar las 70 definiciones, integridad, nueve migraciones, administrador
   y cero proyectos, publica el Worker una sola vez. Comprueba versión, bindings,
   redirección privada y enlaces retirados. Si hay un corte, detener escrituras
   e inspeccionar ambos recursos antes de actuar. No reintentar ni restaurar
   automáticamente. [Recuperación coordinada](PHASE_7H_4.md).
4. Validar Google real y segundo acceso, panel vacío, roles y consumo Free.
   Tras revisión de seguridad, probar cargas autorizadas PUT y multipart,
   previsualización, publicación, edición, revocación y despublicación.
   Producción continúa en Vercel.
