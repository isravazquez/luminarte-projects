# 7C · Transferencias multimedia — 28 de diciembre de 2026

Implementación y validación exclusivamente locales sobre [7B](PHASE_7B.md).
Se verificaron el bundle de `f445556`, el índice y una copia SHA-256 de los
316 archivos del estado aprobado (incluidos los cambios sin commit de 7B) en
`.git/recovery-7c-4yalt7c2/`. Las pruebas se ejecutaron en otra carpeta con
Node 24, datos sintéticos, material de firma efímero y D1/R2 locales.
Sin cambios de dependencias, migraciones, configuración de Wrangler ni recursos remotos.

## Qué queda operativo

- `src/lib/auth/http.ts` incorpora `POST /api/media/uploads` al mismo circuito
  de sesión, origen, JSON acotado, `X-Editor-User` y respuestas privadas `no-store`.
  El contrato de `src/lib/storage/http.ts` acepta solo `reserve`, `sign`, `receive`
  y `cancel`. No acepta claves de objeto, usuario, estado, método o identidad
  multipart elegidos por el navegador. Sin configuración de almacenamiento la
  ruta devuelve 404 a un usuario autorizado. No se habilitó R2 en la aplicación.
- La reserva de 7B conserva la intención y el usuario. Hasta 50 posiciones
  activas por operador, incluyendo reutilizaciones; el límite se comprueba
  en el lote D1, no por pestaña. La misma intención y operación devuelve las
  reservas previas; una distinta colisiona. Un mismo SHA-256 listo se reutiliza
  dentro del proyecto. Dos operaciones distintas todavía pueden transferir el
  mismo contenido antes de confirmarse: se mantienen provisionales separados.
- `sign.ts`: SigV4 S3 limitado a PUT a `pending/{uuid}`, región `auto`, host
  R2 estándar configurado o loopback del laboratorio, MIME y longitud firmados.
  PUT simple con `If-None-Match: *`. Multipart firma número e identificador
  de subida. Validez máxima 600 s, acortada al vencimiento de la reserva.
  El secreto permanece en servidor. No se conservan URLs en D1 o sessionStorage.
- `transfers.ts` (servidor) comprueba sesión, pertenencia, vigencia, destino,
  versión y estado del grupo. Firma de una a cuatro partes por petición.
  `<32 MiB`: PUT simple. `>=32 MiB`: partes de 8 MiB excepto la última.
  El servidor inicia, completa y aborta multipart con el binding. Dos inicios
  simultáneos convergen mediante la versión de reserva; se aborta el sobrante
  después de comprobar en D1 qué identificador ganó.
- `src/components/admin/editor/transfers.ts`: motor `transferMedia` con progreso
  por archivo y total en bytes, resultado y cancelación. Procesa archivos en
  orden y hasta dos partes simultáneas por operación. Los archivos reutilizados
  o sin transferencia de navegador cuentan como bytes resueltos, no tráfico real.
  El progreso describe transporte, nunca publicación ni guardado completado.
  Los PUT van por XHR directamente al destino, sin enviar la sesión del panel.
  No hay escritura de porcentajes en D1 ni sondeo periódico.

## Recuperación y límites de seguridad

1. Conservar el UUID de operación y la intención original al reintentar. La
   transferencia no modifica el borrador ni crea un proyecto. Al perder la
   conexión, tres reintentos adicionales por PUT con espera exponencial y
   variación aleatoria; se vuelve a pedir la firma. Las llamadas de control
   reintentan errores transitorios de forma acotada. Un 401 requiere nueva
   sesión; una reserva de 24 h caducada exige una operación nueva.
2. La pestaña conserva solo ETags de partes por UUID de reserva. Tras recargar,
   proporcionar la misma intención y reseleccionar los archivos. Sin recibos
   se pueden volver a enviar partes. No se usa `ListParts` ni un analizador
   XML. R2 valida los ETags al completar; el Worker revisa cantidad y orden.
   Cambiar los archivos con el mismo tamaño no demuestra identidad: la
   comprobación independiente del SHA-256 real corresponde a 7D.
3. Si R2 completa y D1 falla, `head()` permite identificar el provisional al
   repetir. El servidor compara tamaño y MIME declarado, registra el ETag y
   pasa a `verifying`. No promueve a `prepared`, no crea `assets` listos ni
   expone los bytes. Un ETag multipart no es un SHA-256. Un fallo de metadatos
   deja la reserva en `failed`.
4. Cancelar interrumpe XHR, invalida el grupo en D1 y aborta multipart abierto.
   Repetir permite reintentar un aborto fallido. La caducidad impide firmar y
   confirmar sin esperar al barrido. `expireTransfers` gestiona hasta 25
   reservas por llamada, abortando antes de cerrar filas vencidas. No hay
   cron instalado. Los objetos completos quedan sujetos a la cuarentena de
   siete días y doble comprobación de 7B. Una caída entre crear un multipart y
   registrar su ID puede dejarlo sin referencia; validar la política de aborto
   de incompletos en la fase de conciliación.
5. Las firmas ya emitidas son capacidades temporales, no revocables individualmente
   mediante D1. Incluso tras revocar la sesión puede llegar un PUT provisional
   antes de vencer la firma. Se impiden nuevas firmas y la confirmación. Nunca
   usar la clave provisional para distribución ni confiar en el nombre o MIME.
6. Revisado [el registro de seguridad de 6](PHASE_6_SECURITY.md). Sin procesamiento
   de SVG, HTML, XML, CSS o feeds externos, ni extracción ZIP o conversiones.
   Sigue pendiente revisar dependencias y validación de contenido antes de
   admitir archivos reales y antes de producción. Sin cambios de `AUTH_GATE`.

## Pruebas y mediciones

| Prueba | Resultado |
|---|---|
| `npm run check` | Astro y TypeScript: 0 errores, 0 advertencias, 4 sugerencias anteriores |
| `npm run build`, editor aislado y `sync:model-viewer` | Correctos; ocho distribuciones verificadas |
| `npm run test:db`, `test:content`, `test:auth`, `test:public` | Integridad y rollback; 4/4 contratos, OIDC simulado y API privada, 9/9 propuestas |
| `node tests/transfers.mjs --browser` | Suite base y Chromium local correctos |
| Comparación offline de firmas | PUT simple y multipart coinciden con `aws4fetch` del experimento, sin añadirlo a la app |

`npm run test:transfers` ejecuta la parte sin navegador. La variante `--browser`
usa Playwright ya disponible en el experimento y `TEST_CHROME` para indicar
el ejecutable local. Se usan dos orígenes loopback, un verificador HTTP de
peticiones firmadas y los bindings locales de Miniflare. El navegador usa un
adaptador de control sintético; `test:auth` prueba por separado autenticación,
origen, esquema estricto y emisión de firmas en el Worker Astro compilado.

| Objeto sintético | Bytes | Transferencias previstas |
|---|---:|---:|
| PUT | 33554431 | 1 |
| Multipart en el umbral | 33554432 | 4 |
| MP4 simulado al máximo | 230686720 | 28 |
| Total lógico | 297795583 | 33 |

Con un corte de conexión inducido: pico de dos PUT, 13 solicitudes de control
y 211 filas leídas / 39 escritas en los lotes D1 del adaptador, sin incluir
Better Auth, el tráfico binario, verificación 7D ni guardado editorial. No son
mediciones de CPU o facturación remotas. Reservar cinco archivos pasó de 52 a
55 lecturas y mantuvo 35 escrituras con el límite de reservas simultáneas.

También se comprobaron: rechazo de ruta y longitud alteradas, firma vencida,
sesión revocada, usuario ajeno, repetición condicional, partes desordenadas
o incompletas, última parte de un byte, inicio y recepción concurrentes, fallo
inducido de D1 tras completar en R2, bloqueo del guardado prematuro, metadatos
incorrectos, aborto y vencimiento. En Chromium, un archivo de 40 MiB se
interrumpió tras cuatro partes con 401 simulado; tras recarga se transfirió
solo la quinta. Se canceló otra subida en curso. Ante 503 persistente hubo
cuatro intentos en total y se pudo reanudar después.

## Pendiente de autorización para R2 real

- Comprobar aceptación de SigV4, encabezados firmados (`Content-Length`,
  `Content-Type`, `If-None-Match`), CORS y exposición de ETag, equivalencia
  de identificadores entre binding y S3, respuestas 412 y comportamiento
  de cancelaciones repetidas. Verificar límites efectivos de tamaño y reutilización.
- Medir CPU, memoria, subpeticiones, cuotas y latencia reales; revisar los
  permisos mínimos y la redacción de parámetros firmados. Los ensayos locales
  no prueban la compatibilidad de Safari, Windows, Android ni dispositivos físicos.
- La integración visual con Guardar, mensajes, reselección y CSP específica
  del editor es posterior (7E). Este motor queda separado del guardado real
  hasta disponer de verificación de contenido. Sin inicio de 7D.
