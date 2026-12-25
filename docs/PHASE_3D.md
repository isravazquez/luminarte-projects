# E2 · 3D — Capacidad del modelo editorial en D1 local

25 de diciembre de 2026. **Mantener una D1 Free para el MVP y aplazar el pago.**
El escenario de 20 años cabe con margen, pero el ensayo de 20.000 proyectos
supera el límite individual Free. La CPU de Workers requiere validación aparte.

## Método y reproducción

Node 24.24.0, Wrangler 4.175.0, `sqlite3` con `dbstat`. Desde la aplicación,
en dos terminales, con los fixtures disponibles en `127.0.0.1:4319`:

```sh
npm run fixtures
```

```sh
WRANGLER_SEND_METRICS=false node tests/scale/run.mjs
```

[Código](../tests/scale/run.mjs) · [Resultados locales, páginas, planes y percentiles](3D/scale.json).
El comando genera `.wrangler/scale.json` y elimina sus bases temporales. Reservar
espacio para la base y una copia. Ejecutado en copia aislada, sin variables de
autenticación, con `--local`, `remoteBindings: false` y persistencia desechable.
No usa `.wrangler/state` ni las bases del laboratorio.

- Se aplicaron las tres migraciones sin cambios. Carga histórica incremental por
  lotes de 100 proyectos con SQL D1, claves foráneas, índices y triggers activos.
  No se simularon 20.000 sesiones ni se facturó la carga como tráfico habitual.
- Por proyecto: UUID, cuatro revisiones (tres históricas y una publicada),
  descripción de unas 260 letras, diez recursos listos con claves y huellas,
  ocho vínculos por revisión (GLB, vídeo, seis fotos) y diez eventos de media.
  10 % archivados, 45 % archivados y reabiertos. Dos identidades sintéticas.
  Sin binarios, sesiones ni tráfico de autenticación.
- En cada corte se comprobaron los recuentos y se cerró el proxy. `meta.size_after`
  coincidió con `page_count × page_size`. `sqlite3 -readonly` se usó únicamente
  para contabilizar las páginas del archivo del emulador. Incluye índices
  automáticos y explícitos; excluye WAL, logs y archivos auxiliares.
- Consultas de lectura antes de añadir casos. Después, sobre una copia por corte,
  se invocó [editProject de 3C](../src/lib/db/editorial.ts) sin modificarlo.
  La instrumentación registra los resultados de `batch()`. Los diez recursos
  se insertan como metadatos sintéticos listos; no es el flujo de carga de E4.
- 20 muestras por operación y escala. Lecturas y escrituras: máximo observado
  de la suma de `meta.rows_read` y `meta.rows_written` de cada llamada. Tiempos:
  percentiles por rango más próximo, reloj de pared de Node, con proxy local,
  preparación y transferencia. No son CPU de Workers, tiempos de red ni SLA.
  `EXPLAIN QUERY PLAN`, preparación de casos y comprobaciones se excluyen.

## Almacenamiento medido

MB decimales. Filas de las cinco tablas editoriales antes de las pruebas.

| Proyectos | Filas | Total MB | Índices MB | Resto MB | KiB/proyecto |
|---:|---:|---:|---:|---:|---:|
| 5.000 | 285.000 | 140,40 | 77,01 | 63,39 | 27,42 |
| 10.000 | 570.000 | 281,56 | 154,80 | 126,75 | 27,50 |
| 20.000 | 1.140.000 | 562,93 | 309,54 | 253,38 | 27,49 |

Los índices ocupan alrededor del 55 %. A 20.000, la PK de `revision_assets`,
`asset_references` y `revision_order` suman 162,50 MB. Respaldan unicidad,
referencias inversas y orden. No se modificó ninguno. Segunda carga independiente
para probar dos operadores: 140,28 / 281,17 / 562,57 MB; la distribución de
UUID y las páginas de índices introducen pequeñas variaciones.

## Consultas por escala

| Consulta | Lecturas 5k | 10k | 20k | P50 / P95 ms a 20k |
|---|---:|---:|---:|---:|
| Slug exacto | 1 | 1 | 1 | 4,60 / 6,11 |
| Prefijo `GLOB`, 25 slugs | 25 | 25 | 25 | 4,47 / 5,64 |
| Subcadena de slug, una coincidencia | 5.000 | 10.000 | 20.000 | 5,36 / 6,10 |
| Nombre publicado contiene texto, activos | 9.000 | 18.000 | 36.000 | 17,18 / 18,14 |
| 25 activos con nombre publicado | 50 | 50 | 50 | 4,17 / 5,21 |
| 25 archivados con nombre publicado | 50 | 50 | 50 | 3,93 / 5,22 |
| Página profunda con OFFSET | 8.050 | 16.050 | 32.050 | 10,14 / 11,17 |
| Misma página por cursor | 51 | 51 | 51 | 3,74 / 4,66 |
| Historial de cuatro revisiones | 5 | 5 | 5 | 3,46 / 4,33 |
| Once eventos | 12 | 12 | 12 | 3,41 / 4,09 |
| Pública con ocho recursos | 19 | 19 | 19 | 3,64 / 5,31 |
| Pública archivada con ocho recursos | 19 | 19 | 19 | 3,42 / 3,79 |
| Slug inexistente | 0 | 0 | 0 | 3,42 / 5,39 |

Cero escrituras en las consultas. `OFFSET` de 4.000, 8.000 y 16.000. Se
compararon las 25 filas completas con el cursor `(updated_at,id)`, incluyendo
empates de fecha. El cursor se supone conocido de la página anterior. La
búsqueda por nombre usa una coincidencia escasa, no representa todos los términos.
Para el MVP: mantener búsqueda exacta/prefijo y cursor. No hacer una búsqueda
libre por pulsación. No hay evidencia que justifique otro motor ahora.

## Operaciones con el servicio de 3C

Los máximos de filas coincidieron en las tres escalas. Tiempos locales en ms.

| Operación | Leídas | Escritas | P50 5k | P50 10k | P50 / P95 20k |
|---|---:|---:|---:|---:|---:|
| Crear y abrir borrador | 12 | 13 | 14,06 | 13,92 | 13,14 / 27,52 |
| Diez metadatos listos (preparación separada) | 20 | 70 | 16,45 | 16,49 | 15,73 / 27,21 |
| Primer guardado, ocho fotos | 55 | 36 | 14,56 | 13,47 | 14,05 / 23,13 |
| Primera publicación | 32 | 7 | 13,75 | 14,11 | 13,40 / 18,15 |
| Borrador desde publicación | 59 | 42 | 14,27 | 14,58 | 14,07 / 16,86 |
| Guardar con ocho referencias existentes | 96 | 44 | 13,36 | 13,51 | 13,49 / 19,52 |
| Republicar | 34 | 8 | 13,76 | 14,26 | 13,41 / 16,98 |
| Recuperar la primera revisión | 62 | 42 | 15,94 | 14,97 | 15,04 / 16,67 |
| Descartar borrador recuperado | 88 | 15 | 15,28 | 15,91 | 14,55 / 18,39 |
| Archivar | 10 | 5 | 9,31 | 9,56 | 9,66 / 14,31 |
| Restaurar proyecto | 8 | 5 | 7,85 | 7,69 | 8,09 / 9,82 |
| Despublicar | 12 | 6 | 10,45 | 11,72 | 10,36 / 12,53 |

Integridad: `foreign_key_check` vacío y `quick_check` correcto en cada escala.
En la segunda carga, ambos operadores guardaron proyectos distintos en paralelo.
Sobre el mismo borrador se verificó un éxito, un conflicto, versión 1 y autor y
texto del ganador en los tres cortes. El comando reproducible incluye también
estas comprobaciones en la copia de trabajo.

## Contrato Proposal

[Ensayo](../tests/scale/proposals.mjs) de ida y vuelta: normalizar con el lector
de 2D, crear, guardar y publicar con 3C, guardar un borrador distinto y reconstruir
desde una consulta SQL de prueba por slug. `null` antes de publicar. Igualdad
profunda de slug, nombre, descripción, modelo, imágenes y vídeos ordenados:
**9/9 en cada escala**. Lecturas: solo-modelo 5, luminoso 7, fotos 9, video 5,
completo 11, vacio 2, texto 2, galeria 65, sin-emision 5.

El test usa claves únicas proyectadas sobre las URL locales compartidas.
Las imágenes SVG sintéticas son alias de presentación, con metadatos de prueba
PNG; no se validó ni importó un archivo real. No sustituye las pruebas del
lector de Fase 5, SSR, R2 ni del visor. El lector actual permanece intacto.

## Estimaciones comerciales y límites

40 proyectos/mes **entre ambos operadores**, 480/año, desde cero, sin purgas.
Se usa el máximo de los tres cocientes medidos (28.155,904 bytes/proyecto).
El 25 % adicional es una sensibilidad al crecimiento, no un intervalo estadístico.

| Años | Proyectos | MB previstos | MB con +25 % | % de 500 MB con margen |
|---:|---:|---:|---:|---:|
| 5 | 2.400 | 67,57 | 84,47 | 16,9 % |
| 10 | 4.800 | 135,15 | 168,94 | 33,8 % |
| 20 | 9.600 | 270,30 | 337,87 | 67,6 % |

El límite nominal de 500 MB se alcanzaría alrededor de 17.750 proyectos con
esta mezcla. Revisar la tendencia al acercarse a 400 MB reales o si aumenta el
número de revisiones, recursos o eventos. Archivar no libera espacio. Cualquier
inventario inicial, identidad, sesiones y otras tablas futuras requieren margen.

**Ejemplo de actividad, no tráfico observado.** En 20 días hábiles/mes, dos
proyectos diarios equivalentes. Por proyecto: alta, diez metadatos, primer
guardado y publicación, tres ciclos de borrador/guardado/republicación, ocho
guardados extra y un archivo/restauración. Suma de máximos: 1.472 lecturas y
770 escrituras por proyecto, o 2.944 y 1.540 al día. Si se añaden 50 páginas
por operador a 51 lecturas y 1.000 aperturas públicas de ocho recursos:
27.044 lecturas/día (0,54 %) y 1.540 escrituras/día (1,54 %). No incluye
autenticación, cargas reales, reintentos, bots u otros servicios de la cuenta.
Concentrar toda la actividad editorial mensual en un día daría 30.800 escrituras
en este supuesto. A 20k, 139 búsquedas como la de nombre ya superarían cinco
millones de lecturas. El número de proyectos por sí solo no predice el tráfico.

Referencias públicas consultadas el 25-12-2026:
[límites D1](https://developers.cloudflare.com/d1/platform/limits/),
[cuotas D1](https://developers.cloudflare.com/d1/platform/pricing/) y
[Workers](https://developers.cloudflare.com/workers/platform/limits/).
Free: 500 MB por D1, 5 GB agregados, 5 millones de lecturas y 100.000 escrituras
diarias; Workers 100.000 solicitudes/día, 10 ms CPU y 128 MB. El emulador
permite superar el tamaño Free. No extrapolar los tiempos del proxy a CPU:
la espera de D1 no equivale a ejecución de código del Worker.

**Pendiente remoto bajo autorización independiente:** tamaño y filas reales
contabilizadas, latencia, CPU y memoria de las rutas integradas, volumen
dinámico de multimedia y errores. En [1F.4E](DECISION_1F_4E.md) las medianas
anteriores de CPU de callback y logout fueron 19 y 14 ms, sin 1102 observados.
Conservar los criterios de esa decisión; no contratar servicios ni cambiar la
arquitectura por esta simulación.

## Orden de commits propuesto (no ejecutado)

1. `Add: document and reproduce OAuth experiments` — instrumentación 1F.4E,
   decisión y plan. Revisar por separado `measure.mjs` antes de incluirlo.
2. `Refactor: migrate Projects to Astro Workers and isolate proposal content`
   — 2B/2D, scripts, dependencias de aplicación y pruebas públicas. Incluir el
   estado de configuración previo a 3B, no un lockfile parcial. Revisar la
   copia local `Footer.ts` por separado; no añadirla automáticamente.
3. `Add: record visual parity for Astro migration` — 2C y evidencias visuales.
4. `Add: define local D1 schema and migrations` — 3B, Drizzle, configuración
   y pruebas de dos migraciones. Usar el estado previo a 3C para journal y test.
5. `Add: protect atomic editorial operations` — 3C, tercera migración, journal,
   servicio, pruebas y documentación.
6. `Add: measure D1 capacity and proposal parity` — 3D, scripts y resultados.

Si no se reconstruyen los cortes intermedios coherentes, agrupar 2B–3C en
un cambio funcional verificable antes que publicar commits rotos. Excluir
persistencia, copias de recuperación, credenciales y archivos temporales.
