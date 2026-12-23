# 1F.2A · GitHub Actions y validación temporal en workers.dev

**Estado: preparado y probado localmente.** Los pasos de GitHub, Cloudflare y Vercel que siguen son instrucciones futuras. No se ha subido código, configurado la cuenta ni desplegado. Sustituye el procedimiento de staging permanente de [1F.1](PHASE_1F_PREPARATION.md). No usar su `staging:prepare`, `operator`, claves, buckets ni procedimiento de publicación para esta variante.

## Repositorio y primer push

Repositorio existente: `https://github.com/isravazquez/luminarte-projects.git` (`origin` para fetch y push). Al preparar esta fase, `main` y la referencia local `origin/main` señalaban `0e9710e`, `origin/HEAD` apuntaba a `main`, `refactor/cloudflare` estaba en `f1c5f4e` sin upstream y existían `fix/bloom-no-full-model-glow` y `fix/emissive-bloom-nested`. No había workflows versionados. No se hizo fetch; confirmar la rama predeterminada y el estado en GitHub antes de publicar.

**Vercel.** [vercel.json](../vercel.json) deshabilita el despliegue Git solo para `refactor/cloudflare`. Se verificó que esa es la única clave y vale `false`; `main` y las demás ramas mantienen la regla predeterminada de Vercel. El archivo se incorpora únicamente a la rama de migración. No cambia DNS, producción ni el adaptador. Antes del primer push confirmar en el panel que el Root Directory es la raíz del repo y la rama de producción es `main`. `.vercel/output` local no acredita la configuración efectiva del servicio.

### Registrar el dispatch en main más adelante sin incorporar la PoC

GitHub exige el archivo del workflow manual en la rama predeterminada. Un push autorizado a `refactor/cloudflare` ejecutará CI, pero por sí solo no registra «Run workflow». Tras comprobar ese CI:

1. Abrir una rama corta **desde `main` actualizado**, no desde la migración. En un PR independiente añadir únicamente `.github/workflows/cloudflare-deploy.yml` con esta declaración inerte; no copiar la aplicación, los secretos, CI reutilizable ni el commit completo:

   ```yaml
   name: Cloudflare manual validation
   on:
     workflow_dispatch:
       inputs:
         initialize_d1:
           description: Apply approved baseline/auth migrations and initialize public examples
           type: boolean
           default: false
           required: true
   permissions: {}
   jobs:
     registration:
       runs-on: ubuntu-24.04
       steps:
         - run: echo "Seleccionar refactor/cloudflare para validar"
   ```

2. Revisar que el diff contra `main` solo tenga ese archivo. Coordinar la ventana: el PR y el merge pueden disparar builds normales de Vercel. No fusionar hasta autorizarlo. La declaración en `main` no tiene checkout, entorno, secretos ni paso de despliegue.
3. Usar **Run workflow → Use workflow from: refactor/cloudflare**. La definición ejecutable y su `uses: ./.github/workflows/cloudflare-ci.yml` se leen del SHA de la rama elegida. Verificar la referencia y los jobs `ci` y `deploy` antes de aprobar el entorno. En `main` solo existe el aviso. Al reconciliar ramas, mantener esta separación hasta autorizar el reemplazo de la declaración. No añadir un check obligatorio a `main` que necesite la PoC.

## Flujo y confianza

| Archivo | Cuándo se ejecuta | Alcance |
|---|---|---|
| [cloudflare-ci.yml](../.github/workflows/cloudflare-ci.yml) | PR de la PoC, sus fixtures o workflows Cloudflare; push a `refactor/cloudflare`; llamada reutilizable | Runner hospedado Ubuntu 24.04; sin entorno de despliegue ni secretos de Cloudflare. |
| [cloudflare-deploy.yml](../.github/workflows/cloudflare-deploy.yml) | Solo `workflow_dispatch` desde `refs/heads/refactor/cloudflare` en el repositorio original | Repite CI del mismo SHA. `needs: ci` y éxito obligatorio. Un solo despliegue a la vez, sin cancelar una migración activa. |

Ambos usan `contents: read`, acciones oficiales fijadas a SHA completo, sin credenciales persistentes en Git ni caché npm compartida. `fetch-depth: 0` es necesario para verificar los ocho binarios del visor contra el commit histórico `0e9710e`. No usar `pull_request_target`, `secrets: inherit`, runners propios con credenciales ni artefactos de PR en el despliegue. La CI recrea solo bindings locales y usuarios efímeros para pruebas. No sube `dist`, bases, `.dev.vars`, logs ni `node_modules` a GitHub.

El job protegido obtiene el SHA, comprueba que sigue en la punta de la rama al hacer checkout y reconstruye en un runner nuevo con `npm ci`. El token solo se pasa al preflight y al paso de D1 y Wrangler. La CI no recibe esas credenciales. En `main` solo se muestra el aviso de registro. **Proteger la rama es indispensable:** el código del SHA autorizado se ejecuta con el token en los dos pasos privilegiados.

## Configuración manual previa

### Cloudflare

1. Confirmar cuenta y Workers Free, sin Workers Paid ni R2. Comprobar que no existe otro Worker `luminarte-projects` al que se pudiera sobrescribir. No enlazar el repositorio con Workers Builds: GitHub es la fuente de verdad y Actions el único publicador Cloudflare.
2. Habilitar o confirmar el subdominio de cuenta `workers.dev`. Guardar **solo** su segmento, por ejemplo `ejemplo` para `ejemplo.workers.dev`. No crear dominios personalizados ni rutas. La URL de prueba será `https://luminarte-projects.ejemplo.workers.dev`.
3. Crear explícitamente una base D1 vacía `luminarte-projects-db` y tomar su UUID. Nunca apuntar a otra base ni importar datos locales. El flujo no crea cuentas, bases ni buckets. Wrangler publica el Worker al primer despliegue.
4. Crear un token personalizado limitado **a esa cuenta**, con **Account → Workers Scripts → Edit** y **Account → D1 → Edit**. El primero permite gestionar Worker, Static Assets y `workers.dev`; el segundo, consultar inventario, capturar bookmark y aplicar D1. Sin DNS, Workers Routes, R2, KV, permisos de zona, facturación, Analytics ni Global API Key. No se necesita `wrangler login` en CI. Verificar en el primer ensayo: los permisos están deducidos de las APIs, no probados en la cuenta. Un token de cuenta puede afectar a otros scripts/bases de la misma cuenta; usar caducidad corta y revocarlo al cerrar la ventana.

### GitHub

1. Habilitar Actions y permitir las acciones oficiales `actions/checkout` y `actions/setup-node`. Usar permisos de solo lectura por defecto, revisión de workflows de colaboradores externos, sin tokens de escritura ni secretos para forks.
2. Proteger `refactor/cloudflare` contra pushes no revisados y force-push. Revisar especialmente `.github/workflows`, lockfile, `postinstall`, scripts de compilación/migración y SQL. Reservar dispatch a personas de confianza.
3. Crear **Settings → Environments → `cloudflare-validation`**. Es una política de acceso en GitHub, no infraestructura permanente. En *Deployment branches and tags* seleccionar únicamente la **rama** `refactor/cloudflare`, sin reglas para tags ni comodines. Si el plan lo permite, exigir revisor independiente, impedir autoaprobación y bypass. En repositorios privados comprobar disponibilidad de entornos y restricciones según el plan; si no se puede aislar el secreto, no habilitar CD ni pasarlo a secretos globales.
4. Registrar exclusivamente en ese entorno:

| Tipo | Nombre exacto | Contenido |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | Token limitado del paso 4 de Cloudflare |
| Secret | `VALIDATION_AUTH_SECRET` | Secreto nuevo exclusivo de Better Auth |
| Secret | `VALIDATION_GATE` | Clave independiente para autorizar las solicitudes de ensayo |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | ID de cuenta, 32 caracteres hexadecimales |
| Variable | `D1_DATABASE_ID` | UUID de `luminarte-projects-db` |
| Variable | `WORKERS_SUBDOMAIN` | Segmento de cuenta, sin protocolo, nombre de Worker ni `.workers.dev` |

Generar cada secreto de aplicación por separado con 32 bytes aleatorios, codificados como 64 caracteres hexadecimales en minúsculas. No reutilizar `.dev.vars`. El paso final valida que sean distintos, crea un JSON temporal privado en `RUNNER_TEMP`, ejecuta `wrangler deploy --secrets-file` y lo elimina al salir. `GITHUB_TOKEN` lo genera GitHub. Ni el correo ni la contraseña del operador van a GitHub. CI no referencia `secrets`, no recibe el entorno y usa solo valores aleatorios de un solo uso. Los avisos de Wrangler por secretos remotos ausentes al compilar en local son intencionales.

## Qué se despliega

La variante activa se define en [validation/wrangler.json](../experiments/cloudflare-poc/validation/wrangler.json) y reutiliza [el preparador aislado](../experiments/cloudflare-poc/staging/prepare.mjs) con `--d1-only`. El destino generado es `.wrangler/validation-build/dist/server/wrangler.json`, **no** el `wrangler.jsonc` local ni la plantilla. Sin argumentos se usan `.invalid` y un UUID de simulación. Los nombres de Worker y D1 son fijos; los únicos bindings de recursos son `DB` y `ASSETS`. `VALIDATION_ORIGIN` se deriva del subdominio. `workers_dev: true`, `preview_urls: false`, sin rutas de zona ni cron.

El Worker sirve SSR de lectura para `GET /preview/ar-lit` y `/preview/ar-plain` en el host exacto, sin query y con `noindex`. El navegador recibe dos GLB y un MP4 sintéticos desde `/examples/` mediante Static Assets junto con CSS, marca y módulos 3D. Todo lo estático es público. No se publica R2, panel, buzón, diagnóstico, registro, recuperación, subida ni el árbol `dist` de desarrollo. El smoke remoto de Actions no conoce la contraseña del operador y comprueba que las rutas privadas sin autorización devuelven 404.

### Ensayo de autenticación y CPU (posterior, manual)

Better Auth conserva `src/auth/options.ts`: scrypt predeterminado, registro desactivado, límite de cinco intentos en diez segundos por IP, cookies Secure/HttpOnly/SameSite=Lax, sesión de una hora sin refresco. Solo `POST /api/auth/sign-in/email`, `GET /api/auth/session`, `GET /protected` y `POST /api/auth/sign-out` son elegibles. Exigen `X-Validation-Secret` comparado en tiempo constante y exactamente un usuario verificado de rol `employee`, no sintético. Los POST requieren JSON y el origen HTTPS exacto. Sin puerta válida, sin operador o con varios, el Worker responde 404. Con puerta pero sin sesión, `/protected` devuelve 401.

1. Tras desplegar, verificar que `user` y `account` están vacías en **luminarte-projects-db**. El despliegue no crea usuarios. Para el único operador autorizado preparar fuera del repositorio, con permisos 0600, un JSON con `email` real controlado en minúsculas, `password` aleatoria exclusiva de al menos 24 caracteres y `gate` igual a `VALIDATION_GATE`. No compartirlo, registrarlo en Actions ni pasarlo en argumentos.
2. Desde la PoC, con Node 24, generar SQL de un solo uso con `umask 077` y `node staging/operator.mjs < "$S/operador.json" > "$S/alta.sql"` (`S` directorio privado externo). Este helper local solo genera un UUID, el usuario y la cuenta con el hash de Better Auth; no requiere R2 ni abre conexiones. Revisar y ejecutar las dos sentencias **una sola vez** en la consola de la D1 verificada, comprobar una fila por tabla y destruir `alta.sql`. El hash también es sensible. Si el alta queda incompleta, corregirla antes de reintentar.
3. Comprobar el host en el panel. Ejecutar explícitamente `node validation/auth.mjs --remote "$WORKERS_SUBDOMAIN" < "$S/operador.json"` desde un equipo autorizado. El cliente no sigue redirecciones. Registra solo hora UTC, ruta y estado. Esperar: protegido 401, contraseña aleatoria errónea del mismo correo 401, login correcto 200, sesión 204, protegido 200, logout 200 y dos 401 al reutilizar la cookie anterior. Una serie usa dos intentos; espaciar series al menos 10 s y parar ante 429, 1102 o 5xx.
4. En Workers Logs filtrar por Worker, hora, ruta y estado. Registrar `$workers.cpuTimeMs`, wall time y outcome para cada invocación, distinguiendo login fallido/correcto, consulta, acceso y logout. Comparar con los 10 ms de CPU de Workers Free y con SSR. La CPU del login **incluye** verificación de contraseña, consulta de operador, rate limit y D1; no es un microbenchmark aislado de scrypt. No hay ruta de verificación independiente ni datos diagnósticos en las respuestas. No deducir CPU de los tiempos del cliente. Si falla el login no reducir la seguridad.
5. Al cerrar el ensayo, revocar sesiones y eliminar la cuenta y el usuario de prueba por UUID en la D1 confirmada. Retirar el fichero privado y revocar los secretos de validación tanto en Workers como en GitHub. No dejar una identidad predeterminada.

## Migraciones y recuperación

Se autorizan `0000_baseline.sql` y `0001_auth.sql` sin la tabla local `mock_mail`. `validation/migrate.mjs` fija los SHA-256 de ambos SQL generados y comprueba directorio, destino, tablas, historial `d1_migrations`, cardinalidad de operador y claves foráneas. Se omite `0002_media`; no ejecutar `drizzle push` ni aplicar las migraciones locales directamente.

El grupo `luminarte-projects-workers-dev` serializa los dispatch sin cancelar la ejecución activa. No publicar ni escribir desde fuera del workflow durante esta ventana: la consulta previa y la publicación de Wrangler no son una operación atómica. `validation/preflight.mjs` consulta la API bajo `CLOUDFLARE_ACCOUNT_ID` del entorno protegido. Exige el subdominio configurado y `luminarte-projects-db` con UUID `bdefdd6b-bce5-4d08-b49c-b429d783aec0` en la API, variable y único binding DB. Solo un 404 de settings con error único 10007 confirma ausencia del Worker. Un 403, timeout, JSON inválido o resultado dudoso bloquea el proceso. Se repiten los controles al entrar en el paso de escritura y se comprueba el destino nuevamente justo antes de publicar.

- `initialize_d1=false` por defecto: exige Worker existente con el mismo binding D1, tablas e índices previstos, historial completo en orden, integridad y ejemplos publicados. Sin escrituras en D1 ni reparación implícita.
- `initialize_d1=true`: exige Worker inexistente y `sqlite_schema` sin objetos de aplicación, ni siquiera `d1_migrations` vacía. Solo se admiten `_cf_KV`, `sqlite_sequence` sin entradas e índices automáticos internos de SQLite. Antes de escribir, guarda el bookmark de Time Travel y hora UTC en el resumen de un paso independiente. La autorización de ese paso se liga al SHA. Aplica las dos migraciones, comprueba el esquema e historial e inserta `validation/examples.sql` una vez. Verifica cero usuarios, `foreign_key_check`, slugs y referencias antes de desplegar.
- **Interrupción:** no relanzar el job. Conservar enlace, SHA, bookmark y hora; congelar escrituras. Inspeccionar en solo lectura la cuenta, UUID, `sqlite_schema`, historial si existe, filas de ejemplos, integridad y estado/versiones del Worker. Comparar con los SQL aprobados. Si hay cambios parciales, preparar una reparación aditiva específica para las operaciones faltantes y solicitar autorización independiente. Si D1 está completa pero falta el Worker, solicitar una publicación de recuperación con verificación completa y sin migrar. Ninguno de los modos normales admite ese estado. Solo con ambos recursos íntegros se puede proponer `false`. No borrar, volver a sembrar ni restaurar automáticamente.
- Para evolucionar, versionar SQL nuevo, revisar compatibilidad hacia atrás, extender explícitamente lista/hash y controles, probar desde cero y sobre el esquema anterior. No editar migraciones ya aplicadas. El hash comprueba el SQL local, no demuestra por sí solo la integridad histórica de una base remota.
- Si falla D1, se corta el job. Wrangler revierte la migración fallida, no las anteriores. Si falla el despliegue o el smoke, no hay rollback automático. Registrar SHA, versión y bookmark. Si hay versión compatible, restaurarla desde el panel o `wrangler rollback <version-id> --config <config-generada>`. Si es el primer Worker, desactivar la URL temporal desde el panel mientras se investiga. Vercel sigue atendiendo producción.
- Una reversión de Worker **no** revierte D1. Preferir corrección aditiva. Si hace falta restaurar, detener escrituras, comprobar cuenta/UUID y conservar el estado actual. Con autorización del titular, desde el panel D1 o mediante `wrangler d1 time-travel restore luminarte-projects-db --bookmark <bookmark> --config <config-generada>` restaurar dentro de los siete días de Free. Se pierden cambios posteriores. Revisar historial, integridad y ambas propuestas antes de reabrir. No automatizar borrados ni restauraciones.

## Verificar el Worker existente sin desplegar

Con Node 24, desde `experiments/cloudflare-poc`, ejecutar `WORKERS_SUBDOMAIN=luminarte node validation/http.mjs`. No requiere instalar paquetes, credenciales ni lanzar Actions. Es el mismo paso final del despliegue: solo GET, sin seguir redirecciones. D1 ya está inicializada; mantener `initialize_d1=false` en futuros despliegues autorizados. No relanzar el workflow para repetir este diagnóstico.

Presupuesto compartido de 120 s, hasta 10 s por petición y esperas de 1, 2, 4, 8 y luego 15 s. Solo se reintentan errores temporales de red, 408, 429, determinados 5xx y 404 de las cuatro rutas públicas durante propagación. Las páginas deben devolver HTML con `noindex` y las referencias multimedia esperadas; los GLB deben coincidir byte a byte. Las siete rutas privadas requieren 404 vacío con `no-store`. Cualquier contenido incorrecto, redirección, error definitivo o fallo persistente termina con código no nulo. Pruebas sin red: `node --test validation/http.test.mjs`.

## Orden del primer despliegue autorizado

1. Confirmar la política de Previews en Vercel. Revisar la rama de trabajo y sus workflows antes de permitir acceso al token.
2. Tras autorizar los cambios Git, publicar `refactor/cloudflare` y esperar CI de push en Ubuntu. Verificar SHA y ausencia de despliegue Cloudflare automático. Registrar después la declaración inerte en la rama predeterminada mediante el PR independiente descrito arriba.
3. Crear la base vacía, confirmar cuenta/subdominio y proteger/configurar el entorno de GitHub como se indicó. No abrir R2.
4. **Actions → Cloudflare manual validation → Run workflow**. Seleccionar `refactor/cloudflare` (no `main`), marcar `initialize_d1` solo para la base vacía y verificar el SHA. Tras la CI reutilizada, revisar y aprobar el job si se configuró revisor.
5. Guardar bookmark, versión del Worker, tamaño publicado y resultado del smoke. Abrir las dos URLs de ejemplo, comprobar `noindex`, interfaz, bytes y registros de CPU/errores y D1. Confirmar que `projects.luminarte.mx` sigue servido por Vercel. En repeticiones dejar la inicialización desmarcada.
6. Al terminar la ventana, deshabilitar el acceso `workers.dev` y bloquear nuevos dispatch o retirar el secreto temporal. El YAML actual **reactivaría** esa URL en otro despliegue. Antes de producción cambiar de forma revisada `workers_dev` a `false`, quitar ejemplos y su SQL, evaluar la base y definir en otra fase el cambio de dominio. No eliminar automáticamente el Worker ni D1 con nombres definitivos.

## Verificación realizada

Se analizaron ambos YAML y la sintaxis Bash de sus pasos. Se reprodujeron los pasos `run` de CI en una copia limpia en macOS con Node 24.24.0 sin credenciales de Cloudflare: `npm ci` (411 paquetes), inicialización local, Astro Check (54 archivos), `tsc --noEmit`, build, `test:db`, `test:scale` (5.000), `test:restart`, `test:auth`, `test:presign`, build aislado (20 archivos comprobados), dos pasadas locales del migrador y `validation:test`. El Worker compilado pasó la secuencia de autenticación y revocación descrita arriba en Miniflare con credenciales aleatorias en memoria. Se rechazaron origen y puerta incorrectos, registro, recuperación y acceso con cero o dos usuarios.

Wrangler 4.175.0 dry-run en la copia limpia con Better Auth: **2.252,29 KiB / gzip 515,99 KiB**; 21 módulos, 52 estáticos, máximo 884.102 bytes. Los tamaños cumplen los límites estáticos; no demuestran CPU ni memoria real. Las capturas visibles, AR física y FFmpeg no forman parte del job. Pendientes de autorización: ejecución en GitHub, configuración efectiva de Vercel, permisos y D1 remotos, URL y mediciones reales.

### Referencias oficiales

- GitHub: [dispatch y sintaxis](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onworkflow_dispatch), [workflows reutilizables](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows), [entornos](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments), [seguridad](https://docs.github.com/en/actions/reference/security/secure-use), [checkout](https://github.com/actions/checkout/releases), [setup-node](https://github.com/actions/setup-node/releases).
- Cloudflare: [GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/), [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [límites](https://developers.cloudflare.com/workers/platform/limits/), [Wrangler Workers](https://developers.cloudflare.com/workers/wrangler/commands/workers/), [Wrangler D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/), [migraciones](https://developers.cloudflare.com/d1/reference/migrations/), [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [rollback](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/).
- Permisos API: [Workers](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [Static Assets](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/assets/subresources/upload/methods/create/), [D1](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/).
- Vercel: [entornos y Previews](https://vercel.com/docs/deployments/environments), [git.deploymentEnabled](https://vercel.com/docs/project-configuration/git-configuration#gitdeploymentenabled), [Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step).
