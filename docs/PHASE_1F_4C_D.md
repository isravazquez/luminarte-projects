# 1F.4C · Bloque D — 24 de diciembre de 2026

Destino confirmado por el operador en el panel: `luminarte-projects-db`,
UUID `bdefdd6b-bce5-4d08-b49c-b429d783aec0`. Wrangler local recibió el
error 10000; las comprobaciones D1 proceden del panel.

- `quick_check`: `ok`; `foreign_key_check`: sin filas.
- Historial: `0000_baseline.sql`, `0001_auth.sql`, en ese orden.
- Inventario: 9 tablas sin las internas y 9 índices explícitos. Se comprobaron
  cantidades, no todas las definiciones de columnas e índices.
- Proyectos 2, revisiones 2, recursos 3, `rate_limit` 2; usuarios, cuentas,
  sesiones y verificaciones 0. Worker anterior: 11/11 rutas por GET.
- El operador guardó en privado el bookmark actual, hora UTC y UUID.
  Por excepción expresa para esta base experimental se omitieron el volcado
  SQL y la prueba de restauración. Solo se dispone de Time Travel.

## Recuperación con autorización independiente

1. Detener escrituras y confirmar cuenta, UUID, versión del Worker y punto
   de recuperación. Comprobar la ventana de siete días de Workers Free.
   Si el punto caducó, detenerse: no hay copia SQL para reconstruirlo.
2. Guardar el bookmark del estado actual y evaluar los cambios posteriores
   que se perderían. Si solo falla el Worker, evaluar primero la recuperación
   de código descrita en [1F.4C.1](PHASE_1F_4C_1.md).
3. Solo con autorización para sobrescribir D1, seleccionar en Time Travel
   el punto privado confirmado. Conservar el bookmark de deshacer devuelto.
4. Antes de reabrir, repetir integridad, historial e inventario contra los
   resultados anteriores y verificar las 11 rutas con el Worker compatible.

## Excepción previa al Bloque E

La regla general y obligatoria en producción es conservar y probar el respaldo
SQL y declarar su SHA-256 real. Solo para `0003_google.sql` en esta D1
experimental, el operador podrá declarar en el quinto campo del permiso:

`migrate:<run_number>:<sha_git_completo>:<uuid_worker_activo>:time-travel-only-0003-google`

No crear `VALIDATION_OPERATION` hasta autorizar E. Antes de emitir el permiso,
confirmar en privado que el punto guardado sigue disponible y corresponde al
estado previo; renovarlo si procede. El marcador declara esa comprobación.
Actions consulta la disponibilidad actual, no recibe el punto privado.
No usar su huella como sustituto del SHA-256 del SQL.

El entorno del job y `RELEASE_ENVIRONMENT` comparten el mismo valor YAML.
La excepción exige `cloudflare-validation`, `refactor/cloudflare`, el UUID
anteriormente confirmado, la versión anterior fijada y el historial exacto
0000/0001. Se conservan las comprobaciones del paquete, destino e integridad.
Si 0003 ya figura en el historial, el permiso no sirve para volver a aplicarla.
Retirar el permiso después del intento, incluso si falla.
