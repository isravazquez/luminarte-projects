# GitHub Actions y validación temporal en workers.dev

## 7H.3 · Procedimiento local vigente

El cambio local de `cloudflare-deploy.yml` sustituye las operaciones de la PoC por
un control previo sin secretos ni llamadas a Cloudflare. No está publicado.
El formulario conserva `initialize_d1=false`; no usar el workflow remoto histórico
para la aplicación integrada. Sin Workers Builds, cron ni despliegue automático.

En un futuro dispatch, la CI reutilizable exige `checks`, `projects` y ambas variantes
de `scale` satisfactorias y devuelve el SHA del evento. El trabajo manual verifica
ese SHA contra HEAD y la punta de la rama tras el checkout, repositorio, rama,
entorno `cloudflare-validation`, subdominio y D1 experimental. Sin operación
se ejecuta sólo el control local. Cualquier `VALIDATION_OPERATION` detiene el flujo.
El contrato de intención `acción:número:sha:versión` sólo se ensaya con datos
sintéticos; ni siquiera una intención válida habilita escrituras. Una futura intervención
deberá volver a comprobar versión activa, punta de rama, inventario, respaldo y
autorización justo antes de actuar. La CI no hereda secretos.

Mantener `D1_DATABASE_ID` para el origen. `APP_D1_DATABASE_ID` designará
exclusivamente la base limpia, tras comprobar su identidad independiente.
Ver [inventario](PHASE_7H_2.md) y [pruebas y procedimiento 7H.4](PHASE_7H_3.md).

## Archivo histórico 1F.4C.1 · No ejecutar estos pasos en 7H

**Bloque A, solo local.** Última referencia conocida: `9ad3824`, Worker `5cafdca0-e648-4064-847e-54d4ad60e6c7`. La variante [Google OAuth](PHASE_1F_4B.md) no está publicada. [Controles y recuperación](PHASE_1F_4C_1.md). Solo la operación `migrate` puede aplicar `0003_google.sql`; ni la verificación ni la publicación alteran el esquema. Cada intervención futura requiere aprobación independiente. No usar `staging` para publicar.

## Historial · primer push y registro de dispatch (ya realizados)

Repositorio existente: `https://github.com/isravazquez/luminarte-projects.git` (`origin` para fetch y push). Al preparar esta fase, `main` y la referencia local `origin/main` señalaban `0e9710e`, `origin/HEAD` apuntaba a `main`, `refactor/cloudflare` estaba en `f1c5f4e` sin upstream y existían `fix/bloom-no-full-model-glow` y `fix/emissive-bloom-nested`. No había workflows versionados. No se hizo fetch; confirmar la rama predeterminada y el estado en GitHub antes de publicar.

**Vercel.** [vercel.json](../vercel.json) deshabilita el despliegue Git solo para `refactor/cloudflare`. Se verificó que esa es la única clave y vale `false`; `main` y las demás ramas mantienen la regla predeterminada de Vercel. El archivo se incorpora únicamente a la rama de migración. No cambia DNS, producción ni el adaptador. Antes del primer push confirmar en el panel que el Root Directory es la raíz del repo y la rama de producción es `main`. `.vercel/output` local no acredita la configuración efectiva del servicio.

### Registro en main sin incorporar la PoC (histórico)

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
3. Usar **Run workflow → Use workflow from: refactor/cloudflare**. La definición ejecutable y su `uses: ./.github/workflows/cloudflare-ci.yml` se leen del SHA de la rama elegida. Verificar la referencia y los jobs `ci` y `validation` antes de aprobar el entorno. En `main` solo existe el aviso. Al reconciliar ramas, mantener esta separación hasta autorizar el reemplazo de la declaración. No añadir un check obligatorio a `main` que necesite la PoC.

## Flujo y confianza

| Archivo | Cuándo se ejecuta | Alcance |
|---|---|---|
| [cloudflare-ci.yml](../.github/workflows/cloudflare-ci.yml) | PR de la PoC, sus fixtures o workflows Cloudflare; push a `refactor/cloudflare`; llamada reutilizable | Runner hospedado Ubuntu 24.04; sin entorno de despliegue ni secretos de Cloudflare. |
| [cloudflare-deploy.yml](../.github/workflows/cloudflare-deploy.yml) | Solo `workflow_dispatch` desde `refs/heads/refactor/cloudflare` en el repositorio original | Repite CI del mismo SHA. `needs: ci` y éxito obligatorio. Un solo despliegue a la vez, sin interrumpir la ejecución activa. |

Ambos usan `contents: read`, acciones oficiales fijadas a SHA completo, sin credenciales persistentes en Git ni caché npm compartida. `fetch-depth: 0` es necesario para verificar los ocho binarios del visor contra el commit histórico `0e9710e`. No usar `pull_request_target`, `secrets: inherit`, runners propios con credenciales ni artefactos de PR en el despliegue. La CI recrea solo bindings locales y usuarios efímeros para pruebas. No sube `dist`, bases, `.dev.vars`, logs ni `node_modules` a GitHub.

El job protegido obtiene el SHA, comprueba que sigue en la punta de la rama al hacer checkout y reconstruye en un runner nuevo con `npm ci`. El token solo se pasa al preflight y al paso de D1 y Wrangler. La CI no recibe esas credenciales. En `main` solo se muestra el aviso de registro. **Proteger la rama es indispensable:** el código del SHA autorizado se ejecuta con el token en los pasos privilegiados.

## Configuración manual previa

### Cloudflare

Conservar Worker `luminarte-projects`, `workers.dev` de cuenta `luminarte`, D1 `luminarte-projects-db` y token actual (Workers Scripts → Edit, D1 → Edit, limitado a la cuenta). Sin reenlazar el repositorio, crear recursos, ampliar permisos, cambiar DNS ni activar R2.

### GitHub

1. Habilitar Actions y permitir las acciones oficiales `actions/checkout` y `actions/setup-node`. Usar permisos de solo lectura por defecto, revisión de workflows de colaboradores externos, sin tokens de escritura ni secretos para forks.
2. Proteger `refactor/cloudflare` contra pushes no revisados y force-push. Revisar especialmente `.github/workflows`, lockfile, `postinstall`, scripts de compilación/migración y SQL. Reservar dispatch a personas de confianza.
3. Conservar **Settings → Environments → `cloudflare-validation`**. Es una política de acceso en GitHub, no infraestructura permanente. En *Deployment branches and tags* seleccionar únicamente la **rama** `refactor/cloudflare`, sin reglas para tags ni comodines. Si el plan lo permite, exigir revisor independiente, impedir autoaprobación y bypass. En repositorios privados comprobar disponibilidad de entornos y restricciones según el plan; si no se puede aislar el secreto, no habilitar CD ni pasarlo a secretos globales.
4. Registrar exclusivamente en ese entorno:

| Tipo | Nombre exacto | Contenido |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | Token limitado existente |
| Secret | `VALIDATION_AUTH_SECRET` | Secreto nuevo exclusivo de Better Auth |
| Secret | `VALIDATION_GATE` | Clave independiente para autorizar las solicitudes de ensayo |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | ID de cuenta, 32 caracteres hexadecimales |
| Variable | `D1_DATABASE_ID` | UUID de `luminarte-projects-db` |
| Variable | `WORKERS_SUBDOMAIN` | Segmento de cuenta, sin protocolo, nombre de Worker ni `.workers.dev` |

Con autorización posterior, en Settings → Environments → `cloudflare-validation` añadir **Variable** `GOOGLE_CLIENT_ID` y **Secret** `GOOGLE_CLIENT_SECRET` del cliente Web de validación. No registrar valores en logs ni compartirlos. Conservar `VALIDATION_GATE` y `VALIDATION_AUTH_SECRET` existentes (64 caracteres hexadecimales en minúsculas cada uno). No reutilizar `.dev.vars`. El paso final valida que sean distintos, crea un JSON temporal privado en `RUNNER_TEMP`, ejecuta `wrangler deploy --secrets-file` y lo elimina al salir. `GITHUB_TOKEN` lo genera GitHub. CI no referencia `secrets`, no recibe el entorno y usa solo valores aleatorios de un solo uso. Los avisos de Wrangler por secretos remotos ausentes al compilar en local son intencionales.

## Qué se despliega

La variante activa se define en [validation/wrangler.json](../experiments/cloudflare-poc/validation/wrangler.json) y reutiliza [el preparador aislado](../experiments/cloudflare-poc/staging/prepare.mjs) con `--d1-only`. El destino generado es `.wrangler/validation-build/dist/server/wrangler.json`, **no** el `wrangler.jsonc` local ni la plantilla. Sin argumentos se usan `.invalid` y un UUID de simulación. Los nombres de Worker y D1 son fijos; los únicos bindings de recursos son `DB` y `ASSETS`. `VALIDATION_ORIGIN` se deriva del subdominio. `workers_dev: true`, `preview_urls: false`, sin rutas de zona ni cron.

El Worker sirve SSR de lectura para `GET /preview/ar-lit` y `/preview/ar-plain` en el host exacto, sin query y con `noindex`. El navegador recibe dos GLB y un MP4 sintéticos desde `/examples/` mediante Static Assets junto con CSS, marca y módulos 3D. Todo lo estático es público. No se publica R2, panel, buzón, diagnóstico, registro, recuperación, subida ni el árbol `dist` de desarrollo. El smoke de Actions comprueba que las rutas privadas sin autorización devuelven 404.

### Identidad y CPU

Consultar [1F.4B](PHASE_1F_4B.md) para pruebas, aprovisionamiento y métricas. El cliente Web solo admite `https://luminarte-projects.luminarte.workers.dev/api/auth/callback/google`. No usar los scripts históricos de contraseña. Para producción, proyecto Google, entorno `cloudflare-production` y secretos separados; retirar la puerta y la infraestructura temporal después de validar producción y recuperación.

## Migraciones y recuperación

D1 ya tiene `0000_baseline.sql` y `0001_auth.sql` sin `mock_mail`. Se propone **solo** `0003_google.sql` para una operación independiente. No utilizar el directorio general con `0002_media.sql`. El preparador aislado y `validation/migrate.mjs` controlan archivos, SHA-256, historial, índices, columna, identidad, claves foráneas y ejemplos. `validation/bootstrap.sql` no se empaqueta ni se aplica automáticamente.

El grupo `luminarte-projects-workers-dev` serializa los dispatch sin cancelar la ejecución activa. No publicar ni escribir desde fuera del workflow durante esta ventana: la consulta previa y la publicación de Wrangler no son una operación atómica. `validation/preflight.mjs` consulta la API bajo `CLOUDFLARE_ACCOUNT_ID` del entorno protegido. Exige el subdominio configurado y `luminarte-projects-db` con UUID `bdefdd6b-bce5-4d08-b49c-b429d783aec0` en la API, variable y único binding DB. Exige el Worker ya vinculado. Un 403, timeout, JSON inválido o resultado dudoso bloquea el proceso. Se repiten los controles al entrar en el paso de escritura y se comprueba el destino nuevamente justo antes de publicar.

- `initialize_d1=false` por defecto: exige Worker existente con el mismo binding D1, tablas e índices previstos, historial completo en orden, integridad y ejemplos publicados. No autoriza escrituras: la migración requiere además una autorización específica de ejecución.
- `initialize_d1=true` bloquea el job de despliegue. El migrador rechaza la inicialización remota incluso en Actions. Obtener y conservar el bookmark antes de cualquier futura intervención autorizada en D1.
- **Interrupción:** no relanzar el job. Conservar enlace, SHA, bookmark y hora; congelar escrituras. Inspeccionar en solo lectura la cuenta, UUID, `sqlite_schema`, historial si existe, filas de ejemplos, integridad y estado/versiones del Worker. Comparar con los SQL aprobados. Si hay cambios parciales, preparar una reparación aditiva específica para las operaciones faltantes y solicitar autorización independiente. Si D1 está completa pero falta el Worker, solicitar una publicación de recuperación con verificación completa y sin migrar. Ninguno de los modos normales admite ese estado. Solo con ambos recursos íntegros se puede proponer `false`. No borrar, volver a sembrar ni restaurar automáticamente.
- Para evolucionar, versionar SQL nuevo, revisar compatibilidad hacia atrás, extender explícitamente lista/hash y controles, probar desde cero y sobre el esquema anterior. No editar migraciones ya aplicadas. El hash comprueba el SQL local, no demuestra por sí solo la integridad histórica de una base remota.
- Si falla D1, se corta el job. Wrangler revierte la migración fallida, no las anteriores. Si falla el despliegue o el smoke, no hay rollback automático. Registrar SHA, versión y bookmark. Si hay versión compatible, restaurarla por un procedimiento posterior autorizado vía Actions. Si es el primer Worker, desactivar la URL temporal desde el panel mientras se investiga. Vercel sigue atendiendo producción.
- Una reversión de Worker **no** revierte D1. Preferir corrección aditiva. Si hace falta restaurar, detener escrituras, comprobar cuenta/UUID y conservar el estado actual. Con autorización del titular, desde el panel D1 restaurar dentro de los siete días de Free. Se pierden cambios posteriores. Revisar historial, integridad y ambas propuestas antes de reabrir. No automatizar borrados ni restauraciones.

## Smoke de la variante OAuth (solo después de publicar esa versión)

Con Node 24, desde `experiments/cloudflare-poc`, ejecutar `WORKERS_SUBDOMAIN=luminarte node validation/http.mjs google` (o `legacy` para la versión previa). No requiere instalar paquetes, credenciales ni lanzar Actions. Es el mismo paso final del despliegue: solo GET, sin seguir redirecciones. D1 ya está inicializada; mantener `initialize_d1=false` en futuros despliegues autorizados. No relanzar el workflow para repetir este diagnóstico.

Presupuesto compartido de 120 s, hasta 10 s por petición y esperas de 1, 2, 4, 8 y luego 15 s. Solo se reintentan errores temporales de red, 408, 429, determinados 5xx y 404 de las cinco rutas con estado 200 durante propagación. Las páginas deben devolver HTML con `noindex` y las referencias multimedia esperadas; los GLB deben coincidir byte a byte. `/login` presenta únicamente el formulario sin scripts, sin cookies y con `noindex` y `no-store`. Las ocho rutas privadas requieren 404 vacío con `no-store`. Cualquier contenido incorrecto, redirección, error definitivo o fallo persistente termina con código no nulo. Pruebas sin red: `node --test validation/http.test.mjs`.

## Orden futuro condicionado a autorización

Revisar el cambio local y el procedimiento de recuperación. Autorizar por separado publicación de código, configuración del entorno, migración aditiva, despliegue manual y alta pendiente. Exigir CI satisfactoria en el SHA elegido, `initialize_d1=false`, verificación del destino y smoke. Solo entonces ensayar OAuth real y medir CPU. El verificador exige elegir el contrato: `google` comprueba 13 rutas y `legacy` comprueba 11.

### Referencias oficiales

- GitHub: [dispatch y sintaxis](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onworkflow_dispatch), [workflows reutilizables](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows), [entornos](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments), [seguridad](https://docs.github.com/en/actions/reference/security/secure-use), [checkout](https://github.com/actions/checkout/releases), [setup-node](https://github.com/actions/setup-node/releases).
- Cloudflare: [GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/), [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [límites](https://developers.cloudflare.com/workers/platform/limits/), [Wrangler Workers](https://developers.cloudflare.com/workers/wrangler/commands/workers/), [Wrangler D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/), [migraciones](https://developers.cloudflare.com/d1/reference/migrations/), [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [rollback](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/).
- Permisos API: [Workers](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [Static Assets](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/assets/subresources/upload/methods/create/), [D1](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/).
- Vercel: [entornos y Previews](https://vercel.com/docs/deployments/environments), [git.deploymentEnabled](https://vercel.com/docs/project-configuration/git-configuration#gitdeploymentenabled), [Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step).
