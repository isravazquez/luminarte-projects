# 7G · Conciliación, cuarentena y recuperación multimedia

28-12-2026. Validación exclusivamente local en una copia aislada de
`refactor/cloudflare` con D1 y R2 desechables, medios y cuentas sintéticos.
Punto de recuperación previo: `.git/recovery-7g-vlsx0mat/`, 348 archivos
verificados por SHA-256, índice, estado y bundle completo verificado. HEAD
`f445556`. Sin migraciones, cambios de dependencias, versiones, configuración
remota ni cambios en la entrada HTTP del Worker. Se mantienen las decisiones
de 7A y el perfil de validación de 7D.

## Ejecución

`src/lib/storage/maintenance.ts` contiene el trabajo por lotes. No se ejecuta
desde el visor, las subidas ni una ruta HTTP. El reloj local en
`tests/panel/local.mjs` se activa expresamente en el laboratorio. Solo en
una **copia aislada** con su propio panel compilado y persistencia sintética:

```sh
npm run demo:panel -- --maintenance
# Para aplicar en el simulador desechable, en lugar de la orden anterior:
npm run demo:panel -- --maintenance --apply
```

El panel inicializa sus propios datos de demostración. La simulación del
mantenimiento no escribe D1, no crea bloqueo, no actualiza objetos, no aborta
cargas ni elimina archivos. Ejecuta un turno al arrancar y luego cada 15 min.
Avanza en memoria; al reiniciar retoma el último cursor persistido en modo
aplicación o comienza desde cero. Para un turno aislado usar
`reconcile(db, bucket, { task: "sweep" })` y consultar `events` (`would-delete`
o `would-confirm`); pasar el `cursor` devuelto al siguiente turno simulado.
Los contadores de simulación son acciones previstas. No registrar el cursor:
es interno. La simulación no reserva los candidatos para ejecuciones futuras.

No hay Cron Trigger remoto. El adaptador actual de Astro expone `fetch`;
conectar `scheduled` al punto de entrada y registrar el cron requerirá
aprobación antes de cambiar esa estructura. El temporizador local solo
funciona mientras está activo el proceso del laboratorio.

## Criterios de conservación

1. Inventario bidireccional: hasta siete claves D1 mediante índice y siete
   entradas LIST por página con cursor R2. HEAD contrasta los metadatos, sin
   descargar los medios. D1 permite descubrir ausencias invisibles a LIST.
   El turno de recibos busca además los residuos por sus claves conocidas
   sin esperar a completar el inventario histórico.
2. Se comprueban todas las referencias de `revision_assets` sin filtrar por
   revisión ni estado del proyecto. También se protegen orígenes de copia,
   reutilizaciones y destinos de reservas activas, aunque ya haya pasado su
   fecha y el barrido todavía no las haya cerrado.
3. Un activo definitivo sin referencias requiere clave canónica, propietario,
   estado, MIME, tamaño, SHA-256 de R2 y procedencia de promoción 7D. Un
   provisional exige reserva terminal identificable, clave, tamaño y MIME;
   si existe SHA-256 nativo se contrasta. No se afirma haber verificado
   íntegramente una transferencia abandonada. Para provisionales confirmados
   se exige además que el definitivo correspondiente exista y concuerde en
   D1 y R2. Si el definitivo falta, se protege el provisional. Una clave
   desconocida sin procedencia verificable genera incidencia, nunca borrado.
4. La primera comprobación crea `media_gc` solo si sigue libre. El plazo
   mínimo es **604.800 segundos desde la detección**, no desde la subida.
   ETag, versión R2, tamaño e instante de escritura identifican el objeto.
   No se reinicia el plazo en cada barrido. Los triggers de 7B cancelan la
   cuarentena al asociar de nuevo un activo o iniciar una reserva. Una
   orfandad posterior requiere siete días nuevos.
5. Al vencer, nueva lectura, comprobación de identidad y toma condicional
   de `deleting` por versión y ausencia de referencias. Desde ese momento
   los triggers excluyen asociaciones concurrentes. Se vuelve a comprobar
   la orden y el objeto antes del DELETE. Solo tras HEAD de ausencia se
   cierran metadatos y orden en un lote D1 con comprobaciones de referencia.
   Una discrepancia se registra y se pospone; una versión distinta no se
   acepta automáticamente como sustituta. Un archivo ausente en cuarentena
   no se interpreta como una eliminación realizada por el sistema.

El binding no proporciona DELETE condicional. La seguridad depende de la
exclusión en D1, claves únicas, PUT sin sobrescritura, firmas vencidas y de
que no haya escritores externos. Un reemplazo externo entre el último HEAD
y el DELETE no se puede excluir desde el binding. Suspender el mantenimiento
antes de restauraciones, cambios manuales o apertura de otros escritores.

## Interrupciones y recuperación

- Una escritura condicional de un objeto privado de coordinación en el mismo
  bucket serializa la aplicación. El marcador contiene propósito, cursores y
  vencimiento. Se usa un identificador aleatorio en cada adquisición y ETag
  para cerrar. Si el marcador es ajeno o inválido se interrumpe el turno.
  Bloqueo de 20 minutos, sin iniciar escrituras en el último minuto.
  Una interrupción no adelanta el cursor persistido. Se reanuda tras vencer
  el bloqueo; las operaciones ya confirmadas se reconocen por su estado.
- Si se pierde la respuesta de DELETE, la orden `deleting` conserva la
  identidad. Si el objeto sigue ahí se verifica otra vez; si falta se
  confirma la ausencia y se completa D1. Un fallo de consulta nunca equivale
  a una ausencia. Los errores de servicio interrumpen el turno.
- Vencimiento de hasta cinco posiciones por turno respetando el plazo de
  verificación. Abortar multipart incompleto antes de cerrar la reserva.
  Los grupos cancelados o fallidos se revisan también desde los recibos.
  Se conservan grupos completos hasta siete días después de la última
  actualización **y** caducidad, sin operaciones activas ni residuos pendientes.
  Se revisan cinco posiciones por turno. Se purga el grupo completo o ninguno.
- Si R2 crea un multipart y el proceso muere **antes de guardar su ID**,
  `R2Bucket.list()` no enumera esa carga incompleta. Verificar posteriormente
  la política nativa de aborto de multipart de R2; no se ha configurado.
- Incidencias mediante código y referencia SHA-256 truncada a 20 hexadecimales.
  No se imprimen nombres, claves, usuarios, firmas, errores crudos ni cursores.
  El resumen local no es un archivo permanente de auditoría. Las órdenes
  diferidas conservan el código en `media_gc.error`.
- Ante pérdida accidental: pausar aplicación y escrituras, preservar D1,
  órdenes y provisionales, revisar referencias y ejecutar simulación.
  Restaurar únicamente desde una copia verificada, comprobar el digest y
  reevaluar antes de reanudar. El ensayo restauró un original sintético
  conservado por la prueba. D1 Time Travel no restaura los bytes de R2.

## Frecuencia y presupuesto

Propuesta inicial: un turno cada 15 minutos, alternando inventario, barrido,
inventario y recibos. Son 96 invocaciones/día, 48 páginas de inventario,
24 barridos y 24 turnos de recibos. Capacidad nominal: 336 posiciones por
sentido y día, 120 vencimientos, hasta 48 eliminaciones nuevas y otras 48
reanudaciones al día, sin fallos ni bloqueos. Para 40 proyectos/mes con ocho
archivos nuevos por proyecto se generan unos 11 provisionales/día, antes de
ediciones y abandonos. Son estimaciones, no garantías de plazo máximo.

Con 4.800 proyectos y diez activos por proyecto, 48.000 posiciones D1
requerirían unos 143 días por vuelta con esta frecuencia. Los recibos
aceleran la detección de provisionales; las ausencias históricas y los
definitivos desvinculados sin recibo pueden tardar una vuelta completa.
Revisar la edad del inventario y del trabajo pendiente al crecer. Para
una vuelta en 30 días con ese tamaño harían falta unas 229 páginas/día
de siete posiciones o lotes mayores, previa medición de CPU y subsolicitudes.

`node tests/maintenance-scale.mjs`, workerd local, 100 y 5.000 proyectos,
cuatro revisiones por proyecto. Activos históricos sintéticos solo en D1
para forzar detección de ausencias; ocho provisionales reales en R2 simulado.
Valores de una ejecución con instrumentación del adaptador:

| Turno | SQL | Filas leídas / escritas | R2 además de 1 GET y 2 PUT de control | Tiempo local |
|---|---:|---:|---|---:|
| Inventario 100 proyectos | 3 | 59 / 0 | 1 LIST, 7 HEAD | 8 ms |
| Inventario 5.000 proyectos | 3 | 43 / 0 | 1 LIST, 7 HEAD | 7 ms |
| Cuarentena de cinco provisionales | 8 | 54 / 15 | 11 HEAD | 15 ms |
| Barrido de dos eliminaciones | 14 | 45 / 6 | 6 HEAD, 2 DELETE | 9–10 ms |
| Barrido sin vencimientos | 4 | 10 / 0 | ninguna | 5 ms |
| Cierre del grupo de ocho recibos | 3 | 33 / 8 | 6 HEAD | 6 ms |

Las páginas no tienen igual composición. En el ejemplo de 48 inventarios
de 43 lecturas, 24 barridos de dos eliminaciones y 24 turnos de cinco altas
de cuarentena: 4.440 lecturas y 504 escrituras D1/día; 192 PUT y 48 LIST
de clase A, 96 GET y 744 HEAD de clase B, más 48 DELETE. En 30 días serían
7.200 operaciones A y 25.200 B, sin otros usos del bucket. El ejemplo combina
turnos medidos, no es una cota máxima ni una proyección de carga sostenida.
En todos los lotes medidos la suma de sentencias y llamadas R2 quedó por
debajo de 50. Los tiempos son transcurridos en local, no CPU facturada.

## Verificación

- `node tests/maintenance.mjs`: pérdida accidental, conservación del
  provisional, restauración sintética, simulación sin escrituras, exclusión,
  borrador, publicación, archivo, histórico, reasociación, reinicio de plazo,
  respuesta de DELETE perdida, cambio de versión con mismo ETag, caída D1,
  promoción abandonada, fallo antes y después de aborto multipart, verificación
  vigente, 18 objetos desconocidos, paginación, registros y marcador ajeno.
- `node tests/maintenance-scale.mjs`: ejecución dentro de workerd, 50.000
  activos preservados, ocho cuarentenas, cuatro barridos, repetición vacía y
  purga íntegra del recibo distribuida en dos páginas.
- `npm run check` (76 archivos, cero errores y advertencias, cuatro sugerencias
  previas), `build`, `test:db`, `test:auth`, `test:content`, `test:transfers`,
  `test:integrity` y `git diff --check` correctos. La integración de identidad
  incluye entrega y revocación de medios del Worker compilado.

7G queda pendiente de revisión. No se inició 7H.
