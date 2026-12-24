# 1F.4C.1 · Revisión local y preparación de operaciones

Solo preparación. No se ha realizado dispatch, cambio de credenciales, consulta remota, migración ni publicación. La verificación usa el historial Git ya disponible y copias desechables del estado D1 sintético de 1F.4B.

## Contrato de GitHub Actions

Se conserva `.github/workflows/cloudflare-deploy.yml`, nombre `Cloudflare manual validation` y único input booleano obligatorio `initialize_d1` con valor `false`, como en la referencia local `origin/main` (`8ffe144`). El `main` local es anterior a ese registro. No cambiar ninguna de las dos referencias. La rama de ejecución debe ser `refactor/cloudflare`. El registro de `main` solo muestra un aviso. La compatibilidad remota del dispatch y las políticas del entorno deberán confirmarse en su primera ejecución autorizada.

Para evitar depender de inputs adicionales que no figuran en el formulario registrado, se propone una **variable temporal no secreta** `VALIDATION_OPERATION`, solo en el entorno `cloudflare-validation`. No crearla en el bloque de credenciales. Ausente o vacía: verificación de solo lectura del Worker anterior fijado y D1 antes o después de 0003. No hay selección automática del perfil por la respuesta HTTP. `initialize_d1=true` bloquea el job protegido.

Una autorización futura tiene el formato `operación:número:sha:versión` y, solo para migración, un quinto campo `:sha256-del-respaldo`. Usar el siguiente `run_number` de este workflow (no el ID global), SHA Git completo de 40 caracteres y UUID de la **versión actualmente activa**. No incluir secretos, URL ni bookmark. Revisar quién puede editar variables y ejecutar el workflow. No disparar ejecuciones concurrentes. Eliminar la variable tras cada intento, incluso fallido. Si no coincide número, SHA, versión al 100 %, entorno esperado o intento 1, detenerse. No reutilizar un run fallido. La variable delimita una operación; la autorización humana y el control de acceso a GitHub siguen siendo indispensables.

| Acción | Condición | Efecto |
|---|---|---|
| `verify` | Contrato anterior; dos o tres migraciones | Solo lectura, 11 rutas |
| `migrate` | Versión anterior fijada, historial 0000/0001, identidades vacías, huella de respaldo | Solo 0003; HTTP 11 antes y después, sin publicar |
| `deploy` | Contrato anterior, 0003 íntegra, sin usuarios, cuentas, sesiones ni verificaciones | Publicar Google; HTTP 11 antes, 13 después |
| `verify-google` | Versión Google y 0003 | Solo lectura, 13 rutas |
| `recover` | Versión de origen explícita distinta de la anterior fijada, 0003 íntegra y cero sesiones | Volver a publicar código anterior, sin migrar. Verificar 11 rutas después, sin exigir que responda el Worker averiado antes |

Cada ejecución repite CI en el SHA seleccionado. La CI usa únicamente recursos locales. El job protegido verifica punta de rama al checkout, cuenta, subdominio, binding `DB`, UUID D1, despliegue único, versión y esquema. `deploy` es la única operación que recibe el secreto Google. El paso que publica crea un archivo temporal 0600, limita el registro a métricas reconocidas y versión, comprueba la versión resultante y elimina el archivo. El formulario de `main` no es un selector de operación. No usar `initialize_d1` como confirmación.

## Respaldo y migración futura

**Excepción posterior:** únicamente para 0003 en la D1 experimental, el
[permiso explícito de Time Travel del Bloque D](PHASE_1F_4C_D.md) sustituye
el respaldo SQL del paso 1 y su quinto campo. En producción sigue siendo
obligatorio el respaldo SQL verificado.

1. Antes de escribir, con autorización separada: congelar cambios, comprobar 11 rutas, identidad y D1. Guardar fuera de Git una exportación SQL privada, hora UTC, destino, SHA-256 del archivo y bookmark real de Time Travel. Validar restauración aislada del respaldo antes de autorizar `migrate`. La presencia de la huella en la variable es una declaración del operador; Actions no recibe ni verifica el archivo privado.
2. `migrate` requiere `0000_baseline.sql`, `0001_auth.sql` filtrada, cero identidades y verificaciones, dos proyectos, dos revisiones y tres recursos, `foreign_key_check` y `quick_check`. Se comparan los SHA-256 del paquete aislado con los fijados en `validation/migrate.mjs`. Los contadores de rate limiting deben conservarse. La consulta previa lee el historial directamente: `wrangler d1 migrations list` puede inicializar la tabla de historial.
3. Se vuelve a consultar Time Travel inmediatamente antes del cambio; solo se registra disponibilidad y hora UTC. Conservar el bookmark real del paso 1 en privado. El único archivo que verá Wrangler en el directorio temporal es `0003_google.sql` (`e180d81b6b11bbf9829e1acc9b1e12f985246eb233d18ce9af7a838b3695e89e`). En Wrangler 4.175.0 `--force` elimina la pregunta interactiva, no el control del historial. No hay `0002_media.sql`, carga de ejemplos, bootstrap ni publicación en esa operación.
4. Contrastar historial, índices únicos, columna y CHECK, referencias, integridad, contadores y versión. Si falla cualquier comprobación o si el resultado es incierto, detenerse e inspeccionar en lectura. No reintentar ni reparar automáticamente. La comprobación de versión y la escritura no constituyen una operación atómica frente a terceros.
5. Solo tras aprobación independiente: publicar, comprobar el perfil Google y luego autorizar el alta pendiente de [1F.4B](PHASE_1F_4B.md). El despliegue inicial no es un actualizador genérico para una instalación con usuarios.

## OAuth, sesiones y registros

`redact_query_string` debe estar activo en el artefacto. Los logs locales no deben contener URL de retorno con parámetros, cookies, códigos, tokens ni respuestas crudas. El callback satisfactorio requiere 302 interno al destino fijo y cookie de sesión; la salida del Worker usa `Referrer-Policy: no-referrer` en ese retorno. Antes del primer acceso real usar únicamente valores ficticios de `code` y `state` en el callback, comprobar logs de invocación y trazas disponibles desde el panel. Si aparece cualquier valor o no se puede verificar, no autenticar. No exportar HAR, cabeceras ni parámetros reales. El análisis local no certifica registros de terceros.

El logout verifica la sesión anterior en D1 y devuelve 503 si aún existe. Deshabilitar bloquea el uso pero no elimina sesiones. Para una revocación administrativa independiente, detener accesos, verificar la identidad, guardar bookmark y autorizar expresamente `validation/revoke.sql` vinculando `?1` al UUID interno, nunca al correo ni al `sub`. Comprobar cero sesiones y rechazo de cookies anteriores antes de reactivar. No se ejecuta por workflow. El panel y la protección del último administrador siguen pendientes de 1F.4D.

## Recuperación

- Si falla la CI o la comprobación previa, no se publica. Ante fallo de publicación o smoke, comprobar primero qué versión está sirviendo; no asumir que quedó la anterior. Detener accesos, revocar sesiones si procede y conservar historial, respaldo y bookmark. Si D1 es inconsistente o hay sesiones, la recuperación automática queda bloqueada.
- `recover` reconstruye el Worker, opciones, esquema de autenticación y plantilla de `9ad382470a1fe357e1f05c2a5d04210bcec56e57` con comprobación de fuentes compartidas y fixtures. Publica una **nueva versión**, no restaura el UUID original ni fuerza una reversión de secretos. Solo requiere los secretos originales de validación. Revisar bindings después, incluido cualquier secreto residual de Google. Sin recrear operador `employee`. Se probó con cero usuarios y un único `admin` pendiente o vinculado. No extrapolar a empleados ni habilitar altas posteriores durante esta ventana.
- Si se requiere volver a una D1 anterior, obtener aprobación aparte: detener escrituras, conservar estado actual, verificar bookmark y ventana de retención, evaluar la pérdida de datos posteriores y restaurar únicamente la D1 correcta. Revalidar esquema, historial, claves foráneas, `quick_check`, referencias y 11 rutas con Worker compatible. No hay restauración D1 ni reversión Git implícita.

## Evidencia del bloque A

Node 24.24.0. Comparación local de inputs contra `origin/main`, YAML y sintaxis Bash. Builds Astro aislados con `LOCAL_REVIEW=1` (sin `wrangler deploy`), sin errores ni advertencias del chequeo. `validation/test.mjs --legacy` y `--snapshot` con copias de la D1 local previamente migrada: 11/11 y 13/13 en Miniflare; los GLB se leen del build, no se prueba el CDN. SSR de ambas propuestas y acceso anterior cerrado, también con admin vinculado. OAuth simulado, fallo de borrado de sesión, rechazo de cookies revocadas, revocación de dos sesiones por UUID y rechazo tras reactivar. Se excluyeron las pruebas que aplican migraciones. CI real, permisos, propagación, bindings y registros remotos siguen sin verificar.
