# Intervención integrada en `workers.dev`

El push a `refactor/cloudflare` ejecuta sólo CI. `cloudflare-deploy.yml` necesita
`workflow_dispatch` en esa rama y `initialize_d1=false`. Dejar `confirmation`
vacío para verificar sin migrar ni desplegar. `VALIDATION_OPERATION` debe estar
ausente. No usar el publicador de la PoC ni los flujos de `main`.

El dispatch de publicación exige `checks`, `projects` y ambas variantes de escala correctas
para el SHA de la rama. El entorno `cloudflare-validation` está restringido
a esa rama. El build no recibe credenciales. Sólo el último paso accede a ellas.
La concurrencia se serializa sin cancelar una intervención en curso.

## Control previo sin escrituras

[intervention.mjs](../validation/intervention.mjs) coteja la punta, versión activa,
`ASSETS`, `DB`, Google, origen, secretos presentes, esquema e inventario D1.
El operador confirmó Standard, privacidad y [CORS](PHASE_7H_5.md). S3 sólo lista
un máximo de una clave en el bucket autorizado y se
prueba OPTIONS sin cargar archivos. El `dry-run` usa la configuración integrada.
No demuestra todavía la escritura S3, el login real ni el consumo de Workers Free.

Se conservan variables con `keep_vars`, secretos existentes con Wrangler y los
bindings `ASSETS`, `DB` y `MEDIA_BUCKET` de forma explícita. El cliente y secreto
Google y el callback `/api/auth/callback/google` mantienen el origen existente.
No se vuelven a suministrar los secretos en actualizaciones del Worker.

## Publicación correctiva del Worker

Antes de publicar la política comercial, aplicar **solo** `0006_commercial_limits.sql`
en un lote D1 atómico autorizado, con escrituras pausadas y punto Time Travel
del esquema integrado. Cotejar filas, referencias, `foreign_key_check`, `quick_check`
y las diez entradas de historial (tres previas y siete de la aplicación).
El despliegue no ejecuta migraciones. No volver a ejecutar el puente inicial.

La retirada de `AUTH_GATE` requiere revisión independiente: verificar denegación de
cuentas no invitadas, origen, estado OAuth, revocación y límites de acceso. En
esa intervención retirar juntos formulario, ticket temporal y requisito de configuración
del Worker y del preflight. Conservar el secreto hasta validar acceso y reversión.

La [migración inicial](PHASE_7H_4.md) ya terminó. El workflow actual no puede
importar SQL. El titular autoriza una ejecución nueva, sin reintentos, con
`confirmation=deploy:<SHA completo aprobado>:<SHA-256 del UUID de versión activa>`.
Se cotejan punta y versión antes de publicar. Después se verifican cambio
de versión, bindings, acceso privado y retirada de los enlaces experimentales.
Si falla el cambio, comprobar la versión activa antes de revertir el Worker.
La base sigue en el esquema integrado.

`inspect_uploads=true` y confirmación vacía seleccionan exclusivamente la
comparación de los fixtures de vídeo sintéticos con D1 y R2, sin publicar.
En R2 real `complete()` omitió el MIME y `head()` sí lo devolvió. No inferirlo
de la reserva. Comprobar el tamaño y la identidad, después el formato y SHA-256.
