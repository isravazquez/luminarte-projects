# Publicación del Worker de Projects

El push a `refactor/cloudflare` ejecuta sólo CI. `cloudflare-deploy.yml` necesita
`workflow_dispatch` en esa rama. Dejar `confirmation`
vacío para verificar sin migrar ni desplegar. `VALIDATION_OPERATION` debe estar
ausente. No publicar desde `main` durante la transición.

El dispatch exige una ejecución de CI de push correcta para esa rama y SHA exactos.
Las pruebas de escala quedan fuera de la integración diaria. El entorno `cloudflare-validation` está restringido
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

`0006` ya está aplicada. Antes de publicar esta versión, con autorización independiente:

1. Confirmar inventario y pausar escrituras. Aplicar únicamente `0007_media_lifecycle.sql`
   mediante migraciones D1, conservando las diez entradas previas. Esta migración retira
   versiones históricas, conserva publicación y borrador e inicia la cuarentena de originales
   desvinculados. Verificar las once entradas, esquema, integridad y referencias.
2. Revisar las reglas existentes de R2 e incorporar la regla de [provisionales](../validation/r2-lifecycle.json)
   sin sustituir otras reglas. Solo `pending/`: objetos y multipart incompletos a partir
   de 48 horas. Nunca expirar `projects/`. La aplicación no puede aplicar esta regla.
3. Ejecutar el preflight y publicar con confirmación. Verificar un único cron diario
   a las 09:00 UTC en el Worker existente. La ejecución procesa hasta 36 claves por turno
   para respetar los límites de Workers Free. El borrado ocurre en un turno posterior
   al vencimiento (siete días para originales sin referencias, 48 h para cargas abandonadas).
   El enlace queda reservado e inactivo desde la eliminación del proyecto.

Para futuras migraciones: `npm run db:generate`, revisar el SQL y conservar triggers,
vistas y referencias en reconstrucciones; añadir el nombre en `validation/upgrade.mjs`
y comprobar `npm run test:db`. D1 aplica los archivos SQL, no los snapshots de Drizzle.

Acceso exclusivamente con Google, invitación individual y sujeto activo en
D1. Conservar `BETTER_AUTH_SECRET`. La versión de reversión debe admitir
el acceso sin la clave experimental.

La [migración inicial](PHASE_7H_4.md) ya terminó. El workflow actual no puede
importar SQL. El titular autoriza una ejecución nueva, sin reintentos, con
`confirmation=deploy:<SHA completo aprobado>:<SHA-256 del UUID de versión activa>`.
Se cotejan punta y versión antes de publicar. Después se verifican cambio
de versión, bindings, acceso privado y retirada de los enlaces experimentales.
Si falla el cambio, comprobar la versión activa antes de revertir el Worker.
La base sigue en el esquema integrado.

Para la futura integración con `main`, revisar la versión registrada del workflow
manual en esa rama, completar la integración y verificar su CI de push. Solo entonces
ajustar la restricción del entorno y la variable de repositorio `PROJECTS_RELEASE_BRANCH`
a `main`. Mientras esté ausente, la única rama de publicación es `refactor/cloudflare`.

## Corte a `projects.luminarte.mx` (requiere autorización)

1. Partir de la D1 y el R2 vacíos ya verificados. No importar Strapi ni
   redirigir enlaces históricos. Pausar altas y publicaciones durante el corte.
   Registrar solo el CNAME vigente, TTL, modo de proxy, versión del Worker,
   origen y CORS anteriores. Confirmar zona activa en la cuenta del Worker.
2. Añadir al cliente de Google actual el retorno exacto
   `https://projects.luminarte.mx/api/auth/callback/google` sin quitar aún el
   anterior. Permitir el nuevo origen HTTPS exacto en CORS de R2 junto al
   anterior, manteniendo PUT, cabeceras y exposición de ETag. Bucket privado.
3. Solo tras aprobación, retirar el CNAME de Vercel de **ese host** y asociar
   [Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
   al Worker existente. No admite un CNAME simultáneo. Esperar DNS y TLS
   válidos, sin caché forzada en rutas dinámicas.
4. En el Worker, cambiar solo `AUTH_ORIGIN` a `https://projects.luminarte.mx`
   y guardar/desplegar. El preflight lee ese binding, solo admite los dos
   orígenes previstos y verifica OPTIONS para el activo. El próximo despliegue
   en el dominio definitivo mantiene `workers_dev: false`.
5. Validar Google, sesión, panel y cierre en el nuevo origen. Comprobar el
   preflight, desactivar `workers.dev` y quitar su callback y origen CORS.
   Solo entonces evaluar la retirada separada de Vercel y Strapi.
6. Si falla TLS, acceso o publicación, mantener la pausa, desvincular el
   dominio del Worker y restituir el CNAME original y la configuración anterior
   del Worker, OAuth y CORS. Verificar ambos destinos. No restaurar ni vaciar
   D1/R2; la reversión DNS vuelve a mostrar el sitio anterior.
