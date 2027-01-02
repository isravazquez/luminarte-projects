# Publicación del Worker de Projects

## Workers Builds · activación pendiente de autorización

1. Antes de conectar, deshabilitar **Cloudflare manual validation** en GitHub Actions
   sin borrarlo. Subir esta preparación a `refactor/cloudflare`. El dispatch anterior
   exige CI de push y ya no corresponde al nuevo flujo.
2. En **Workers & Pages → luminarte-projects → Settings → Builds → Connect**,
   autorizar la aplicación de GitHub solo para `isravazquez/luminarte-projects`.
   Usar el Worker existente y el token administrado de Builds. Configurar:

   | Campo | Valor |
   | --- | --- |
   | Directorio raíz | `/` |
   | Production branch | `refactor/cloudflare` |
   | Preview Builds | Desactivado |
   | Build | `npm run build:worker` |
   | Deploy | `npx wrangler deploy --config dist/server/wrangler.json --message "git $WORKERS_CI_COMMIT_SHA"` |

   Node 24 por `.node-version`. Mantener la instalación automática con el lockfile.
   No copiar secretos de ejecución a Builds. `keep_vars` conserva las variables
   existentes y Wrangler conserva los secretos. El adaptador genera el paquete
   desde `wrangler.jsonc`, incluidos los tres bindings y un único cron `0 9 * * *`.
3. Comprobar el primer build de la rama: SHA y versión activa al 100 %, login,
   redirección del panel anónimo, sesión, multimedia, bindings y cron. Si hace falta,
   usar **Deployments → Rollback** a una versión compatible con el esquema vigente.
   La reversión del código no revierte D1 ni R2.
4. Tras comprobar la integración, retirar el workflow manual, su entorno
   `cloudflare-validation`, sus copias de secretos y variables exclusivas, y revocar
   únicamente el token dedicado a Actions. Conservar el token de Builds, los secretos
   del Worker y las credenciales Google y S3 en uso. Al retirar los scripts antiguos
   conservar las constantes, CORS y pruebas compartidas.

Cada push de producción verifica Astro, TypeScript, contrato público, paquete generado,
autenticación, permisos y publicación con Miniflare y D1 desechable. Una sola compilación.
GitHub Actions conserva las pruebas ampliadas en PR a `main`, sin credenciales ni
despliegue. La ejecución manual de CI estará disponible cuando el workflow exista en
la rama predeterminada. No hay espera entre CI de GitHub y Builds.

Para pasar a `main` tras autorización, integrar primero el código validado, verificar
la configuración en esa rama y cambiar **Production branch** en Cloudflare. Mantener
Preview Builds desactivado. No es necesario crear un nuevo Worker.

## D1 y R2

`0007_media_lifecycle.sql` ya está aplicada. El build no ejecuta migraciones remotas.
Para otro cambio: generar y revisar SQL, actualizar `validation/upgrade.mjs`, probar
`npm run test:db` y coordinar una operación independiente con autorización, destino
verificado, bookmark previo y comprobación de integridad y referencias. Aplicar cambios
compatibles **antes** del push que los requiere; separar retiradas incompatibles.
`npm run db:migrate` sigue usando `--local`. Al cambiar el identificador local, Wrangler
puede abrir una simulación vacía; no afecta a la D1 remota.

Las reglas del bucket privado, incluido `pending/` a 48 h, no forman parte del build.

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
   y guardar/desplegar. Verificar OPTIONS para el origen activo. Coordinar el cambio
   a `workers_dev: false` en Wrangler y en la prueba del paquete antes del próximo push.
5. Validar Google, sesión, panel y cierre en el nuevo origen. Comprobar el
   preflight, desactivar `workers.dev` y quitar su callback y origen CORS.
   Solo entonces evaluar la retirada separada de Vercel y Strapi.
6. Si falla TLS, acceso o publicación, mantener la pausa, desvincular el
   dominio del Worker y restituir el CNAME original y la configuración anterior
   del Worker, OAuth y CORS. Verificar ambos destinos. No restaurar ni vaciar
   D1/R2; la reversión DNS vuelve a mostrar el sitio anterior.
