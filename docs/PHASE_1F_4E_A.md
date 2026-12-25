# 1F.4E · A — Perfilado local de autenticación, 24/12/2026

Referencia `338cd4b67943bf8854bea27b5e7f75a27eaa4edf`. Sin variantes de
implementación. Se comprobaron las fuentes del Worker y las opciones de auth
contra la copia del build de revisión. Solo Miniflare, D1 emulada en copias
desechables y proveedor Google sintético con firma RSA. El perfilador no se
incluye en el Worker, no persiste capturas ni imprime argumentos SQL.

## Reproducción

Desde `experiments/cloudflare-poc`, macOS y Node 24.24.0 con dependencias
instaladas. Requiere el build local `.wrangler/review-build` y el estado
sintético de `validation-build/test-db/v3` ya preparado con 0003, ejemplos
y cero usuarios. Si falta el build de revisión, `LOCAL_REVIEW=1 node
staging/prepare.mjs --d1-only`. Sin usar volcados reales. Ejecutar en serie:

```sh
LOCAL_REVIEW=1 node validation/test.mjs --snapshot --bench
node validation/profile.mjs --queries
node validation/profile.mjs --v8
node validation/profile.mjs --bench
PROFILE_RESTART=1 PROFILE_INIT=1 node validation/profile.mjs --bench
PROFILE_RESTART=1 node validation/profile.mjs --bench
```

`cpu.mjs` mide variación de CPU de usuario + sistema del proceso hijo workerd
con `proc_pid_rusage`. Incluye emulación D1, runtime y trabajo concurrente
del proceso; excluye el proveedor en Node. Puede superar el tiempo de pared.
No convertir estos valores a CPU remota mediante un multiplicador. El inspector
V8 se activa solo en la prueba de muestreo, en loopback. No se combinan los
tiempos de la instrumentación con los del handler original.

## Línea base local

Últimas 25 muestras por etapa, ms, rango más próximo. P95 exploratorio.

| Etapa | CPU mediana / P95 | Wall mediana / P95 | CPU mediana remota de H |
|---|---:|---:|---:|
| Inicio | 3,00 / 6,62 | 3,88 / 4,83 | 10 |
| Primera vinculación | 8,75 / 11,46 | 11,02 / 13,57 | 42 (una) |
| Callback vinculado | 8,36 / 11,46 | 10,09 / 12,35 | 19 |
| Logout | 5,40 / 8,16 | 5,92 / 7,27 | 14 |
| Sesión | 2,45 / 5,78 | 2,88 / 6,06 | 5 |
| Protegida | 2,41 / 3,84 | 2,97 / 3,85 | 5 |
| Callback denegado | 6,77 / 10,72 | 8,61 / 14,43 | — |
| SSR | 3,25 / 6,01 | 3,46 / 4,98 | 4 |

La suite de seguridad y las 13 rutas pasaron, incluidos fallos inducidos de
activación y logout, expiración, revocación, concurrencia y límites de intentos.

## Primer uso y componentes

Medianas de ocho procesos nuevos por escenario. Se espera a `mf.ready` y
se hace una petición simple antes de medir. Las dos primeras filas son pruebas
aisladas del código del bundle, no fases aditivas del flujo siguiente. Las tres
últimas miden el handler original en orden inicio → callback → logout, con
identidad ya vinculada y clave de rate limit nueva en cada ciclo.

| CPU ms | Ciclo 1 | Ciclo 2 | Ciclo 3 |
|---|---:|---:|---:|
| createAuth hasta `$context` | 4,27 | 1,20 | 1,17 |
| Lo anterior + construcción del router | 4,96 | 2,52 | 1,36 |
| Inicio | 18,48 | 4,30 | 3,85 |
| Callback | 17,09 | 11,61 | 11,68 |
| Logout | 8,54 | 5,37 | 6,89 |

Es el primer uso local de cada ruta, no evidencia de un isolate frío concreto en
Cloudflare. El logout inicial remoto de 50 ms no se reprodujo. El callback
mantiene un coste importante incluso tras el primer uso.

Micropruebas calientes, medianas de 25 peticiones tras cinco de calentamiento:

| Operación | Una por petición (ms CPU) | 20 por petición (ms CPU totales) |
|---|---:|---:|
| Respuesta vacía | 0,50 | 0,51 |
| createAuth hasta `$context` | 0,78 | 1,99 |
| createAuth + router | 1,15 | 3,35 |
| Obtener JWKS sintético e importar clave | 1,00 | 6,35 |
| D1 `SELECT 1` | 1,02 | 4,65 |

La resta respecto al control vacío es orientativa, no un ahorro garantizado.
`SELECT 1` no estima el coste de una consulta de negocio. Las pruebas de
router no despachan la solicitud. No sumar micropruebas ni extrapolar el lote
a una petición real.

## Perfil y diagnóstico

V8: intervalo solicitado 100 µs; 10 ciclos de preparación y 100 por etapa
agrupados por ruta. El muestreo asigna el marco más cercano identificable;
hay muestras de runtime, GC y otras sin atribuir. Proporciones sobre muestras
no idle del isolate de aplicación, no tiempos de CPU del proceso ni de D1 remota.

| Ruta | Muestras | Binding D1 | Drizzle | better-call |
|---|---:|---:|---:|---:|
| Inicio | 938 | 11,9 % | 7,0 % | 11,8 % |
| Callback | 1956 | 21,5 % | 4,5 % | 9,4 % |
| Logout | 1322 | 20,0 % | 4,9 % | 9,8 % |

- Inicio: 2 preparaciones de rate limit y 1 de estado OAuth. El bundle
  construye endpoints en `createBetterAuth` y otra vez en `router`. No hay
  evidencia suficiente para introducir un singleton: `authorizedId` es
  mutable y pertenece a una sola petición.
- Callback vinculado: 2 preparaciones de rate limit, 5 de verificación,
  3 de cuenta, 1 de usuario y 1 de sesión. El primer vínculo añade el alta
  de cuenta y activación atómica. No tratar las operaciones de consumo de
  estado como duplicados: protegen frente a replay. 100 canjes y 100 accesos
  JWKS para 100 callbacks. `jose` reunió 80/1956 muestras; no incluye todo
  el trabajo criptográfico nativo. La verificación explícita precede a una
  decodificación del perfil, no a otra verificación de firma.
- Logout: 2 preparaciones de rate limit, lectura de sesión y usuario,
  lectura previa al borrado, borrado, consulta de cuentas del proveedor
  y comprobación posterior de sesión. Better Auth captura errores de borrado:
  la comprobación final evita devolver éxito falso. Las preparaciones no
  equivalen a peticiones de red, filas ni tiempos facturados.

## Decisión pendiente, sin implementación

1. Evaluar primero una reducción acotada de lecturas de identidad mediante
   interfaces soportadas y, por separado, de las consultas del logout. Potencial
   medio; complejidad media. Mantener verificación de `sub`, rol y estado en D1,
   consumo único de state, atomicidad del vínculo y rechazo ante fallo de borrado.
   Si exige sustituir la gestión de sesiones o depender de APIs internas, parar.
2. Comprobar si se puede reducir la construcción repetida de endpoints sin
   compartir estado ni saltar middleware. Potencial mayor en el primer inicio,
   incierto en caliente. No sustituir `auth.handler` por llamadas directas
   que omitan CSRF, rate limiting o gestión de cookies.
3. Dejar JWKS para después: posible beneficio de latencia, CPU local acotada.
   Solo con rotación, caducidad, actualización limitada ante `kid` desconocido
   y validación completa en cada callback. No cachear identidades ni sesiones.
4. No cambiar Astro, proveedor, adaptador completo ni arquitectura por ahora.
   Comparar de una en una las propuestas aprobadas con la referencia y repetir
   pruebas de seguridad. La decisión Free requiere nuevas mediciones remotas
   autorizadas; el objetivo habitual de autenticación sigue siendo P95 ≤8 ms.
