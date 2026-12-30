# 7H.3 · Preparación local de validación

29/12/2026 · Base `5fba061` · [Inventario aprobado](PHASE_7H_2.md) ·
[CI/CD](CI_CD.md). Sin ejecutar 7H.4. Las pruebas usan datos sintéticos.

**Actualización 30/12/2026.** El ensayo original de copia en `a07f977` queda
como antecedente. Ahora rige [7H.4, actualización en la misma D1](PHASE_7H_4.md).

## Cambios y límites

- **A. Recuperación.** Bundle Git completo verificado y clonado, copia de los
  353 archivos versionados cotejada por SHA-256, índice y estado inicial.
  Los dos archivos no versionados protegidos están excluidos. Para recuperar,
  verificar `SHA256`, abrir el bundle en otro directorio, comparar los archivos
  afectados y restaurar selectivamente desde `tree/` tras preservar trabajo posterior.
  No limpiar archivos no versionados ni reemplazar el índice a ciegas.
- **B–C. Configuración.** `validation/config.mjs` construye en memoria una lista
  positiva a partir de `dist/server/wrangler.json`. Mantiene Astro SSR, `entry.mjs`,
  Static Assets y `nodejs_compat`. Sólo `DB` de aplicación y `MEDIA_BUCKET`;
  sin rutas, cron, preview adicional ni recursos implícitos. Observabilidad desactivada
  con redacción de query. Se conserva `wrangler.jsonc` local. El inventario simulado
   valida cuenta, nombre e ID de la única D1; en remoto debe proceder del proveedor.
  `AUTH_ORIGIN` se deriva del Worker aprobado. El mapeo en memoria de
  `VALIDATION_GATE` y `VALIDATION_AUTH_SECRET` a `AUTH_GATE` y `BETTER_AUTH_SECRET`
  no cambia la puerta temporal. Google y los secretos S3 conservan sus nombres.
- **D. Almacenamiento.** `MEDIA_ACCOUNT_ID` se deriva del identificador de cuenta
  verificado; no es otra credencial. El editor permite sólo el origen HTTPS S3
  exacto de esa cuenta si coincide con `MEDIA_S3_ENDPOINT` y el bucket autorizado.
  Configuración incompleta: CSP restringida y API 404 antes de reservar. La CSP
  no separa buckets de una cuenta; se requieren también el binding correcto, la firma
  limitada y en 7H.5 una credencial de objetos sólo para `luminarte-projects-media`.
  Política `cors` ensayada: origen exacto del Worker, PUT, Content-Type,
  If-None-Match, ETag expuesto, 600 s. No aplicada. Standard privado, ubicación
  automática, sin `r2.dev` ni dominio público. No acceder a SaveTheDate.
- **E–F. Identidad.** `validation/upgrade.mjs` ensaya el cambio de esquema en
  la D1 local conservando el administrador activo y su vínculo Google.
- **G. Entrega.** En 7H.3 el control manual estaba limitado al preflight local.
  Ahora rige el [workflow integrado](CI_CD.md), con CI sin secretos.

## H. Validación reproducible

En copia aislada con Node 24, lockfiles existentes, telemetría deshabilitada y
dependencias de la aplicación y la PoC instaladas desde caché. Tras `npm run build`:

```sh
node --test tests/validation.test.mjs
node tests/identity.mjs --transition
```

La primera prueba copia `dist` a un directorio desechable, sustituye sólo su
configuración con valores sintéticos y ejecuta el empaquetado Wrangler `--dry-run`.
Comprueba marcadores de secretos y simuladores, destinos incorrectos o ambiguos,
política R2, intención de ejecución y pares versión/bindings de recuperación.
La segunda prueba la actualización desde la PoC, reversión del lote, conservación
de identidad, cero proyectos y medios, rechazo de otro `sub`, segundo acceso y protección del
último administrador. La tabla siguiente refleja el ensayo original.

| Validación local | Resultado |
| --- | --- |
| Node 24.24.0, `npm run sync:model-viewer`, `check`, `build`, build del editor | Ocho distribuciones idénticas. Cero errores y advertencias; cuatro sugerencias. |
| `test:content`, `test:db`, `test:auth`, transición y cuatro pruebas de validación | Correctos. Seis migraciones, 13 tablas, 30 índices, dos vistas y 25 triggers. |
| `test:transfers`, `test:integrity`, `tests/maintenance.mjs` y tres pruebas `*-scale.mjs` de multimedia | Correctos. Límite lógico 500 MiB, conservación de históricos, rechazo USDC/HEVC, cuarentena de 604800 s y simulación por defecto. |
| Chromium 161, `tests/transfers.mjs --browser`, `tests/editor-media.mjs` normal y `--max` | PUT 32 MiB menos un byte; multipart 32 y 220 MiB. Recuperación con dos partes conservadas, cancelación, errores inducidos, copia y conflicto. |
| `test:public` sobre build local | Nueve propuestas; rutas, errores, metadatos, medios y estáticos. |
| `tests/scale/run.mjs` con/sin `--rich` y `--usdz` | Doce escenarios, 5k/10k/20k proyectos. Enriquecido con USDZ: 166,81/334,13/668,51 MB. 20k excede 500 MB de Free; no extrapolar cuotas desde el emulador. |
| PoC histórica | Preparación local, checks, build, D1, escala, reinicio, firmas, permisos, migración simulada y variantes snapshot y legacy correctas. |
| Workflows | YAML y sintaxis Bash revisados localmente; evidencia bloqueada con escala omitida, cancelada o fallida. Sin ejecución alojada. |

Incidencia: puertos 8787 y 4327–4328 ocupados. El primer intento de reinicio
falló; el smoke también necesitaba el puerto alternativo. Se usaron 18787,
18788 y 14327–14328 sólo en la copia aislada, sin detener los procesos previos.
Los resultados locales no miden CPU facturada, memoria del isolate ni cuotas
de la cuenta. Pendientes OAuth, CORS, SigV4, multipart, checksums, recuperación
y permisos reales. Revisar seguridad antes de originales y producción.

## I. Procedimiento vigente

Seguir [7H.4](PHASE_7H_4.md). No utilizar el ensayo de transferencia anterior.
