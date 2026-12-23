# 1F.3A · Dependencias y primera invocación

23 de diciembre de 2026. Referencia `f2856d6`, macOS Apple M1, Node 24.24.0.
Se seleccionó exclusivamente B (`better-auth/minimal`, importación estática).
Se descartaron C y D por el sobrecoste repetible del primer login y la falta
de mejora del primer SSR en Miniflare. Sus resultados se conservan como referencia.

## Artefactos de validación

Copia de trabajo aislada con `npm ci` y el mismo lockfile. Para cada variante,
`npm run validation:build` (incluye Astro Check, build y dry-run) y
`npm run validation:test` desde `experiments/cloudflare-poc`. No se pasaron
credenciales de Cloudflare. Tamaños totales según Wrangler; entrada y grafo
estático en bytes de los `.mjs` emitidos, sin duplicar módulos compartidos.

| Variante | KiB | KiB gzip | entry.mjs (B) | Entrada y dependencias estáticas (B) | Módulos |
|---|---:|---:|---:|---:|---:|
| A · General | 2252,05 | 516,02 | 1076991 | 2220452 | 21 |
| B · Minimal | 1704,92 | 416,77 | 1054247 | 1671899 | 13 |
| C · Minimal + handler diferido, incluido el driver | 1702,21 | 415,53 | 272724 | 465186 | 13 |
| D · Handler diferido, driver compartido estático | 1703,68 | 416,45 | 272802 | 603269 | 15 |

- A → B: Better Auth 1.7.31 admite `better-auth/minimal` con el adaptador explícito de Drizzle 0.45.4. No se usa el migrador integrado de Better Auth. El código de Kysely y su adaptador desaparece del artefacto (8 módulos con referencias de implementación → 0). Esto no desinstala dependencias transitivas. El servidor de pruebas de la PoC también usa `minimal` para probar recuperación, permisos y sesiones.
- B → C: mover la autenticación a `src/auth/handler.ts` en el build aislado. Solo se importa después de validar host, ruta, método, puerta y, para POST, origen y JSON. Drizzle también pasa a cargarse en el primer uso de la página pública.
- C → D: mantener estático `drizzle-orm/d1`, que también usa la consulta pública. El cliente privado solo se construye tras superar la puerta. Se conservan opciones, esquema, validación de operador, cookies y scrypt.
- Inspección: recorrer imports y reexports estáticos desde `entry.mjs` y luego desde el módulo `_slug__` con el parser de TypeScript. En D, esos dos grafos unidos suman 657355 B. El `import()` del handler apunta a un módulo de 1065669 B con Better Auth, su adaptador, esquema de autenticación, Zod y dependencias criptográficas. Las rutas del manifiesto de Astro no son imports estáticos.
- Control en Miniflare: en una copia en memoria se hizo fallar la evaluación del módulo privado. Ambas propuestas dieron 200 y `/protected` y `/api/auth/session` sin puerta dieron 404. Solo el control con puerta válida en `/protected` dio el 500 inducido. El fallo no forma parte del código del candidato.

## Medición local

Nueve muestras por escenario y variante, rotando el orden de las cuatro variantes.
Dos instancias nuevas de Miniflare por ronda y variante: (1) dos logins correctos;
(2) dos GET de `/preview/ar-lit` y primer login correcto. Misma identidad sintética
en memoria para comparar y D1 local desechable por instancia. Sin red externa.
Se midió desde `dispatchFetch` hasta consumir el cuerpo, comprobando el contenido
SSR o la cookie y el HTTP 200. No incluye arranque del proceso ni carga de fixtures.

| Mediana de duración local (ms) | A | B | C | D |
|---|---:|---:|---:|---:|
| Primer SSR | 11,63 | 11,46 | 14,09 | 12,67 |
| Segundo SSR | 3,84 | 4,87 | 3,80 | 3,78 |
| Login como primera solicitud | 71,66 | 71,32 | 88,77 | 87,46 |
| Segundo login | 57,88 | 57,98 | 58,03 | 58,08 |
| Primer login tras dos SSR | 69,50 | 68,06 | 83,96 | 84,20 |

CPU aproximada del conjunto de procesos `workerd` del ensayo, no del isolate
de Cloudflare: diferencias usuario + sistema de `proc_pid_rusage`, conversión
`mach_timebase_info` 125/3 a ns en este equipo, comprobada contra el reloj de CPU
del proceso. Incluye el simulador D1. Valores redondeados a partir de las mediciones.

| CPU local mediana aprox. (ms) | A | B | C | D |
|---|---:|---:|---:|---:|
| Primer SSR | 11,3 | 11,3 | 14,2 | 12,9 |
| Primer login | 71,7 | 71,3 | 90,4 | 88,8 |
| Segundo login | 58,3 | 58,8 | 58,8 | 58,8 |
| Primer login tras SSR | 70,0 | 68,3 | 85,8 | 85,8 |

La variante D reduce el grafo inicial un 72,8 %, pero agrega unos 17 ms de CPU
local al primer login respecto de A. El efecto desaparece en el segundo login.
No es una predicción de CPU remota ni una prueba de incumplimiento de Workers Free.
No se ha acreditado que el coste se mantenga dentro del presupuesto de 10 ms.
La variante B es el control más prometedor para una evaluación independiente.

## Regresión del experimento D

- Correctos: Astro Check, TypeScript, build SSR, smoke dev/preview, D1 local,
  escala, reinicio, autenticación, recuperación, caducidad, multimedia local,
  conciliación, firmas offline, pruebas HTTP y de preflight, y validación aislada.
- Visor: WebKit 4/4 comparaciones sin diferencias; Chromium 3/4 sin diferencias
  en el ensayo original. En `off` hubo 1736 píxeles distintos en el botón
  «Encender». La diferencia persistió esperando 350 ms y desapareció al retirar
  el puntero del botón en ambas capturas (4/4). El control solo cambió la captura
  en una copia temporal, no el visor ni las pruebas del repositorio.
- Las 11 verificaciones HTTP del Worker existente pasaron al primer intento.
  Corresponden a la versión anterior, no al candidato.

## Regresión de B seleccionada

Frente a `f2856d6`, solo cambia el import estático en `src/auth/server.ts`
y `validation/worker.ts`. No hay `validation/handler.ts` ni cambios en el
preparador. El build limpio de confirmación produjo 13 módulos, 1704,93 KiB
(416,77 KiB gzip) y entrada de 1054251 bytes. Se verificó la presencia de
`better-auth/dist/auth/minimal.mjs` en la entrada y la ausencia de Kysely y
del handler diferido. El manifiesto incluye rutas de build que pueden variar
ligeramente de longitud entre copias.

Pasaron Astro Check, TypeScript, compilación, smoke dev y preview, D1 local,
escala, reinicio, autenticación y recuperación, multimedia local, conciliación,
firmas offline, los siete tests de HTTP y preflight y la validación de Miniflare.
En el primer intento de preview el puerto local aún no aceptaba la petición;
se verificó `/api/health` antes del smoke satisfactorio. Chromium y WebKit
coincidieron con la referencia en las ocho capturas originales (0 píxeles de
diferencia) sin modificar el test. No se requieren cambios de esquema.

## Protocolo de comparación remota de B

Con `initialize_d1=false`, verificar el SHA
y la versión publicada. El smoke del workflow ya solicita ambas URLs, por lo
que la siguiente petición manual no identifica por sí sola un arranque en frío.
Para medir 20 GET alternando estrictamente `ar-lit` y `ar-plain`, guardar inicio
UTC, Ray ID, HTTP, duración de cliente y número de ronda. Separar primera petición
tras inactividad, primer uso de cada slug y consecutivas. En Workers & Pages →
luminarte-projects → Observability → Logs, filtrar el intervalo UTC, versión y
`$metadata.rayId` sin el sufijo de ubicación. Comparar `$workers.cpuTimeMs`,
`$workers.wallTimeMs` y `$workers.outcome`; contrastar con Metrics → Runtime →
Cold starts, Startup time y GC. No inferir CPU ni isolate nuevo de la latencia.
