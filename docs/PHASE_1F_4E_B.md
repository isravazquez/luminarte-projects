# 1F.4E · B — Variantes locales de OAuth y logout

Referencia `338cd4b67943bf8854bea27b5e7f75a27eaa4edf`, macOS, Node 24.24.0.
Experimentos en copias `.wrangler/experiment-V*`. El Worker desplegable
conserva V0. No hay cambios de esquema, JWKS, autorización, dependencias ni SSR.

## Reproducción

Desde `experiments/cloudflare-poc`, con dependencias instaladas y el estado
sintético de [A](PHASE_1F_4E_A.md) ya preparado. Nunca usar datos reales.
Si no existe el build de revisión, prepararlo con
`LOCAL_REVIEW=1 node staging/prepare.mjs --d1-only`.

```sh
for v in V0 V1 V2; do
  node validation/variants.mjs "$v" || exit 1
  LOCAL_VARIANT="$v" node validation/test.mjs --snapshot || exit 1
  LOCAL_VARIANT="$v" node validation/profile.mjs --queries || exit 1
done
node validation/compare.mjs V0 V1 V2
for v in V0 V2; do
  LOCAL_VARIANT="$v" PROFILE_RESTART=1 node validation/profile.mjs --bench || exit 1
done
```

Cada build ejecuta Astro check y build. Las mediciones usan `proc_pid_rusage`
del proceso hijo workerd; incluyen D1 emulada y excluyen el proveedor sintético
en Node. Sin inspector ni proxy SQL en el benchmark de CPU. Una copia desechable
de la base por proceso. Orden secuencial V0/V1/V2, V1/V2/V0, V2/V0/V1.
Se agregan las últimas 25 observaciones de cada etiqueta por proceso, sin
eliminar picos (75 por ruta y variante). Los inicios incluyen casos de primera
vinculación, login recurrente y rechazo. Percentiles por rango más próximo.
Reducción = 100 × (1 − variante / V0), usando valores sin redondear.

## Hipótesis y resultados

- **V0:** referencia sin modificaciones.
- **V1:** solo en callback, `advanced.database.joins` y relaciones Drizzle ya
  definidas. Preparaciones SQL de 12 a 11 (14 a 13 al vincular). Los controles
  de identidad y consumo de estado siguen activos. Una consulta menos no se
  tradujo en un ahorro consistente. Descartar.
- **V2:** solo en logout, hook público `createAuthMiddleware` en `hooks.before`
  tras las comprobaciones del Worker y el rate limit del router. Verificar
  cookie con `getSignedCookie`, eliminar por token con parámetro enlazado,
  `deleteSessionCookie` y conservar la relectura de `auth.api.getSession` del
  Worker. De 8 a 4 preparaciones: dos de rate limit, DELETE y comprobación.
  Candidata local; no se integra en el Worker de referencia. El DELETE directo
  no ejecuta hooks de borrado del adaptador, almacenes secundarios ni logout
  del proveedor. No existen esos requisitos en la configuración actual;
  reevaluar antes de añadirlos o cambiar Better Auth.
- **V3:** no procede porque V1 no superó el criterio de utilidad.

Serie final, en ms. Cada celda muestra CPU P50/P95 y Wall P50/P95.

| Etapa | V0 | V1 | V2 |
|---|---|---|---|
| Inicio | 2,95/4,86 · 3,93/4,85 | 3,01/4,74 · 3,93/5,20 | 3,07/4,92 · 3,93/4,91 |
| Vínculo | 8,36/11,07 · 10,39/13,07 | 8,53/13,48 · 10,08/13,34 | 8,55/11,66 · 10,14/13,39 |
| Callback | 7,72/9,87 · 9,52/11,65 | 7,45/8,99 · 9,51/10,95 | 7,69/11,32 · 9,37/13,61 |
| Logout | 5,02/8,44 · 5,72/8,08 | 4,97/7,49 · 5,67/7,55 | 3,55/6,65 · 4,48/5,97 |
| Sesión | 2,50/4,95 · 2,85/4,60 | 2,60/4,50 · 2,82/4,61 | 2,48/4,80 · 2,87/4,29 |
| Protegida | 2,55/6,07 · 3,06/6,23 | 2,57/4,27 · 3,06/4,60 | 2,54/4,74 · 2,96/5,05 |
| Denegado | 6,31/8,68 · 8,44/9,68 | 7,03/11,09 · 8,97/11,89 | 6,72/11,02 · 8,61/10,33 |
| SSR | 3,13/4,96 · 3,39/4,22 | 3,12/4,92 · 3,40/4,21 | 3,16/5,00 · 3,42/4,26 |

La primera comparación exploratoria (75 por etapa) dio −0,15 % de ahorro
mediano en callback V1 y 32,08 % en logout V2 con hook registrado para todas
las rutas. En la serie final, restringiendo el registro al logout, el ahorro
de V2 fue 29,17 % P50 y 21,20 % P95. Medianas por ronda V0 → V2:
5,02 → 3,55; 5,02 → 3,55; 4,92 → 3,61. V1 ahorró 3,50 % P50 y 8,90 %
P95 en callback, pero empeoró la mediana del vínculo 2,12 % y la del rechazo
11,37 %. En V2 también subieron los P95 del callback y rechazo (14,67 % y
26,92 %); esos caminos no ejecutan el hook y no se acredita causalidad.

Medianas del logout en ocho reinicios por variante, ciclos 1/2/3:
V0 8,74/5,46/7,16; V2 6,72/3,88/5,39. Es el primer logout tras inicio
y callback locales, no una medida de isolates fríos de Cloudflare.

## Seguridad y límites

Pasaron las 13 rutas y la suite sintética en las tres variantes: origen,
puerta, PKCE, firma, emisor, audiencia, expiración, correo verificado, rechazo
de replay, concurrencia y rollback del vínculo, tokens no persistidos, roles,
revocación administrativa y sesiones tras reinicio. Se amplió logout para
comprobar firma alterada conservando el token, POST cruzado o no vacío,
429 sin revocación, dos sesiones independientes, repetición idempotente,
atributos de ambas cookies expiradas y fallo silencioso con `RAISE(IGNORE)`
además de `RAISE(ABORT)`. Las pruebas de fallo se ejecutan solo en copias.

No convertir el ahorro local a CPU remota. La referencia real de H fue
19 ms de mediana en callback y 14 ms en logout. El callback continúa siendo
el principal impedimento para aprobar Workers Free.
