# Fase 4 · Identidad y permisos en la aplicación principal

25 de diciembre de 2026. Validación exclusivamente local. No hay panel,
alta inicial por HTTP ni cambios en el Worker experimental.

## Frontera de confianza

- [Configuración](../src/lib/auth/options.ts) adaptada de la variante base
  de E1: Better Auth Minimal 1.7.31 por petición, Drizzle y el esquema D1
  principal. Único proveedor Google. Sin contraseña de usuario, alta pública,
  vinculación implícita ni actualización automática de credenciales OAuth.
- La invitación reserva un UUID, correo y rol. Primer vínculo: Gmail verificado
  en minúsculas, sin quitar puntos ni aceptar alias `+`. Se comprueban firma,
  emisor, audiencia, vigencia, `azp` cuando existe y `sub`. La inserción del
  vínculo y la activación son atómicas. Después identifica la pareja Google/sub,
  incluso si cambia el correo. El UUID conserva las autorías.
- La [capa HTTP](../src/lib/auth/http.ts) usa una lista cerrada de rutas.
  Requiere origen HTTPS exacto, `AUTH_ORIGIN`, `AUTH_GATE`, `BETTER_AUTH_SECRET`,
  `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. Sin configuración, las rutas
  privadas devuelven 404. El ensayo genera los valores en memoria; no incorporar
  secretos al repositorio. Las propuestas públicas no necesitan estos bindings.
- `/login` conserva la puerta temporal de E1 para iniciar y completar OAuth.
  Su cookie firmada `__Host-validation` dura 15 minutos; no es una sesión
  ni concede acceso editorial. La sesión de Better Auth dura como máximo una
  hora, sin renovación ni caché, con Secure, HttpOnly, SameSite=Lax. Cerrar sesión
  no depende de que la puerta siga vigente. Un fallo de revocación no comunica
  éxito. Se mantienen state, PKCE S256, origen, controles CSRF, límites en D1,
  respuestas privadas sin caché, noindex, no-referrer y redacción de consultas.

## Contrato privado

| Método y ruta | Función |
| --- | --- |
| `GET /login`, `POST /login` | Puerta de validación y formulario mínimo de acceso. |
| `POST /api/auth/sign-in/social` | Formulario vacío. El servidor fija Google, scopes y destino. |
| `GET /api/auth/callback/google` | Callback con parámetros permitidos sin duplicados. Redirige a la sesión. |
| `GET /api/auth/session` | Solo UUID y rol vigente; 401 sin acceso. |
| `POST /api/auth/sign-out` | Formulario vacío, revoca la sesión actual. |
| `POST /api/users` | JSON de administración: `invite`, `disable`, `activate`, `role`, `revoke`. |
| `POST /api/editorial` | JSON con la operación de 3C y sus versiones; nunca el actor. |

Los [contratos de entrada](../src/lib/auth/commands.ts) rechazan campos extra.
`invite` recibe `name`, `email` y `role` opcional (`employee` por defecto).
Las demás acciones de usuario usan `userId`; `role` requiere además el rol
nuevo. Reactivar sin vínculo devuelve a `pending`; con vínculo verificado
devuelve a `active`. Ninguna reactivación recupera sesiones antiguas.
`revoke` cierra todas las sesiones de una cuenta sin desactivarla.

El servicio comprueba en el mismo `batch` que existe una sesión no expirada
del actor, con vínculo Google y cuenta activa. No basta con haber pasado el
control HTTP: una revocación intermedia bloquea el lote. El administrador y el
empleado pueden crear, abrir y guardar borradores, descartarlos y publicar o
republicar proyectos activos de cualquier autor. Solo el administrador puede
recuperar versiones, archivar, restaurar, despublicar y administrar cuentas.
No se añadió borrado definitivo ni lectura privada de panel.

La [migración local 0003](../migrations/0003_identity.sql) añade una vista y
cinco triggers. Impide perder el último administrador activo vinculado, impide
reasignar o borrar vínculos Google, rechaza sesiones de cuentas no habilitadas
y revoca sesiones al cambiar rol, estado o verificación. Un borrado silencioso
de sesiones aborta el cambio. Para transferir la administración, vincular y
comprobar primero la segunda cuenta. Un administrador pendiente no cuenta.
La migración no importa datos ni crea administradores. Este historial local
no es el de la D1 experimental remota.

## Reproducción y resultados

En una copia limpia, Node 24, sin archivos de credenciales. No se necesita una
cuenta de Google ni una D1 provisionada.

```sh
npm ci --no-audit --no-fund
npm run sync:model-viewer
npm run check
npm run build
npm run test:content
npm run test:db
npm run test:auth
```

`test:auth` ejecuta el Worker compilado en Miniflare con D1 temporal, el
[proveedor simulado de E1](../experiments/cloudflare-poc/validation/auth.mjs)
y respuestas locales para la propuesta pública. Todo `fetch` externo del Worker
se intercepta. No se usa el administrador real. El administrador sintético se
preautoriza por SQL solo dentro del test. El job `projects` incluye este paso
después de la compilación y las pruebas D1. El job experimental no cambia.

- Astro Check (31 archivos), TypeScript, build y contrato 3/3 correctos.
  Dos reconstrucciones idénticas: 10 tablas de aplicación, 23 índices
  explícitos, dos vistas y 17 triggers. Actualización de desarrollo desde 3C:
  cuatro migraciones, cero usuarios y cero proyectos persistentes.
- [Ensayo HTTP](../tests/identity.mjs): alta desconocida, validación de tokens,
  estado reutilizado, fallo de activación, dos sujetos para una invitación,
  permisos y suplantación, invitación cancelada/reactivada, varias sesiones,
  cambio de rol, revocación, desactivaciones simultáneas, logout fallido o
  silencioso, expiración y 429. Propuesta accesible con y sin sesión, sin
  transmitir credenciales al adaptador de contenido.
- Con `npm run fixtures`, `npm run test:public -- dev` y `npm run test:public`
  contra sus servidores respectivos: 9/9 en ambos. Las 11 respuestas de
  referencia coinciden al normalizar el hash CSS por la exclusión de la
  copia local `Footer.ts`. La ruta pública sigue usando el lector de 2D.
- `node tests/scale/run.mjs`: 5k, 10k, 20k; integridad, concurrencia y
  27/27 comparaciones `Proposal` correctas. Frente a 3D el control en el lote
  añade dos lecturas por operación editorial y cero escrituras. No incluye
  la validación HTTP de la sesión. Se conserva la evidencia histórica de 3D.

## Antes de una futura integración remota

Decidir el destino tras el login cuando exista panel y cuándo retirar la
puerta temporal. Preparar por separado la transición de datos, respaldo y
recuperación del administrador existente, el origen definitivo y el retorno de
Google. No aplicar las migraciones iniciales sobre la base experimental.
La ejecución CI alojada, el OAuth real y las métricas de Workers Free de la
aplicación integrada quedan pendientes de autorización. La Fase 5 sustituirá
el lector público; no forma parte de esta entrega.
