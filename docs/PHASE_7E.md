# 7E · Editor multimedia integrado

Pruebas locales del 28 de diciembre de 2026, sobre `refactor/cloudflare`.
Punto previo `.git/recovery-7e-xdhrv32l/`: bundle completo verificado, índice,
estado y 340 archivos con SHA-256. Se preservaron los cambios de 7B–7D. Sin
dependencias, cambios de versiones, migraciones ni infraestructura adicional.

## Recorrido

- Una zona de selección y arrastre. Las miniaturas, el visor y la propuesta
  privada usan URLs de objeto antes de guardar. Se liberan al quitar archivos.
  El selector admite GLB y USDZ en cualquier orden dentro del mismo lote.
- El menú de cada fila permite sustituir, retirar y mover dentro de su tipo.
  La primera foto es la portada automática. Elegir una fija la portada;
  volver a pulsarla devuelve la selección al modo automático.
- Al cambiar un GLB con USDZ se pide sustituir también el USDZ, conservarlo
  expresamente o retirarlo. Quitar el GLB retira ambos del borrador. Bloom
  conserva su configuración y el visor sigue usando el GLB. No se ejecuta AR
  en la vista privada.
- Avisos orientativos desde 4 MiB por foto, 80 por vídeo, 25 por GLB o USDZ y
  200 en total. La interfaz abrevia como MB. No bloquean ni convierten archivos.
  Los límites y perfiles vinculantes siguen siendo [7B](PHASE_7B.md) y
  [7D](PHASE_7D.md), con rechazo provisional de USDC.
- Guardar con archivos nuevos o copiar con medios utiliza la API privada de
  [7C](PHASE_7C.md): reserva, transferencia, recepción, verificación y `commit`.
  Este último reutiliza la intención validada, las versiones y la transacción
  de 7B. Los identificadores devueltos por reserva sustituyen a los temporales
  solo tras confirmar el grupo. La publicación sigue siendo explícita.
- El diálogo distingue preparación, progreso global y por archivo, verificación
  y confirmación. Se puede cancelar antes de la confirmación final. Al cancelar
  se conservan los cambios para un nuevo intento. Los fallos transitorios
  permiten repetir la misma operación y aprovechar las partes ya recibidas.
  Una versión obsoleta ofrece guardar una copia o cargar la última versión.
- Recuperación en la misma pestaña y cuenta durante una hora: texto, orden,
  portada, asociación, Bloom y metadatos. No se guardan binarios ni URLs firmadas
  en `sessionStorage`. Hay que reseleccionar originales locales. Antes del primer
  cálculo de hash se identifican por nombre y tamaño; tras preparar la subida
  se contrasta también el SHA-256. Se puede recuperar solo el texto.

## Laboratorio y límites

`npm run demo:panel` en la copia aislada, con D1 y R2 de Miniflare, proveedor
de identidad simulado y HTTPS en loopback. `tests/panel/local.mjs` canjea cada
permiso de subida por un PUT local de un solo uso y permite al editor autenticado
leer las muestras guardadas. No es el servidor de entrega de 7F ni una prueba
de interoperabilidad S3/R2 remota. La sesión de prueba dura una hora.

Web Crypto lee un original completo cada vez **en el navegador** para SHA-256.
Esto puede requerir memoria adicional en móviles. El Worker conserva la copia
en flujo y la verificación nativa de R2. Ni la CPU facturada por Workers Free
ni la compatibilidad física de iPhone se deducen de este laboratorio.

## Evidencia

- `npm run check`: 73 archivos, cero errores y advertencias, cuatro sugerencias
  previas. Build SSR y build estático del editor aislado correctos.
- `test:db`, `test:auth`, `test:content` (4/4), `test:transfers`, `test:integrity`
  y `test:public` (9/9) satisfactorios. Se comprobó además que `commit` rechaza
  una intención alterada, una identidad distinta y una reserva sin preparar;
  repetir la confirmación devuelve el mismo recibo.
- `node tests/editor-media.mjs` y variante `--max` con Chromium experimental
  instalado, `TEST_CHROME` y `SHOTS` opcional. Solo contra un panel de laboratorio
  desechable. Se probaron arrastre, selección, portada, orden, Bloom, sustitución,
  USDC, cancelación, fallos inducidos, reintentos, recuperación, conflicto entre
  pestañas y copia independiente. Se revisaron 1440, 390 y 320 px en claro u
  oscuro, sin desbordamiento horizontal.
- MP4 sintéticos de 32 y 220 MiB con caja `free`. Tras interrumpir la subida
  con dos partes completadas y recargar, solo se enviaron 2 de 4 y 26 de 28
  respectivamente. En el segundo ensayo se rechazó una reselección con igual
  nombre y tamaño pero distinto contenido. Se reabrieron ambos borradores tras
  reiniciar el laboratorio y se comprobó la recuperación de solo texto.

Próxima validación con originales comerciales: [7J](IMPLEMENTATION_PLAN.md#7j--compatibilidad-multimedia-antes-de-producción),
previa revisión de seguridad y autorización. 7F queda pendiente.
