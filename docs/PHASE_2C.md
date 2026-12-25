# E2 · 2C — Regresión de la experiencia pública

**Ejecución local terminada; aceptación visual pendiente.** [Índice de los 30 pares, mapas y dos repeticiones](2C/README.md). Izquierda Astro 5, derecha Astro 7. No se corrigió ni aprobó ninguna diferencia.

## Método

- Astro 5.16.15 del commit `0e9710e37895d09b303de2634c92e3b1505bdf15` en desarrollo (4321) frente a la aplicación principal de 2B con Astro 7.5.3 compilada y servida por Wrangler local (8787). Copias independientes, instalaciones offline, mismo [servidor sintético](../tests/fixtures/baseline/server.mjs) en 4319. No se usaron credenciales reales. El cambio incluye runtime, empaquetado y CSS; no permite atribuir todo a Astro.
- Playwright, Chromium 161.0.8219.4 y WebKit 27.2 en ventanas visibles, WebGL 2, DPR 1, `es-MX`. Comparación dentro de cada motor. Las nueve propuestas están representadas. Se revisaron hojas de contacto y recortes; los WebP conservan el tamaño original sin pérdida. Métricas sobre capturas PNG RGB antes de convertir.
- Se adaptó en una copia local el [ensayo 1E](../experiments/cloudflare-poc/scripts/test-viewer.mjs) para registrar materiales y consola. Tras carga natural, primer destino `30deg 75deg 105%`, `jumpCameraToGoal()` y dos fotogramas. Para apagar Bloom se esperó el fin de la transición del botón. El resultado describe un fotograma, no toda la animación.
- [Métricas](2C/metrics.json): `count` = píxeles con algún canal distinto; `above` = alguno difiere más de 8/255; `max` = máxima diferencia de canal; `mae` = error absoluto medio por canal; `bounds` = rectángulo inclusivo x1,y1,x2,y2; `history` = discrepancias de cada versión frente a la referencia histórica. No se usó umbral de aprobación.
- Las cinco [referencias de fase 0](BASELINE.md) proceden de WKWebView, con reescalado y dos escenas en carga. Sus diferencias globales con WebKit visible no miden la migración. Se reprodujeron sus tamaños y contenidos en los dos motores. Siete de las ocho vistas del visor coincidieron exactamente también con la mitad original de [1E](PHASE_1E.md); en Chromium apagado ambas versiones difirieron de 1E en 11.484 píxeles cada una.

## Diferencias pendientes de revisión

22 de 30 pares idénticos. Los otros ocho se detallan aquí y en los mapas. La prioridad indica impacto observado, no aceptación.

| Escena | Chromium / WebKit: píxeles distintos | Clasificación |
|---|---:|---|
| Bloom apagado | 95 / 0 | Baja. Chromium: máximo 1/255 en x=752–849, y=291–330, zona del interruptor. No afecta las letras del modelo en la comparación directa. |
| Escritorio completo | 143 / 5.992 | Baja, mixta. Contador y zona multimedia. En [segunda toma WebKit](2C/webkit-desktop-repeat.webp) quedan 77 píxeles en el contador. Chromium repitió 143. |
| Fotos | 66 / 77 | Cambio de texto reproducible, bajo: `3elementos` → `3 elementos` según `innerText` en los dos motores. La plantilla original no cambió. |
| Modal | 1.253 / 77 | Baja. Chromium: máximo 5/255; tras estabilizar, 893 con máximo 1. WebKit: 77 en la zona del contador de fondo, también al repetir. |
| Solo vídeo | 57 / 0 | Baja. Chromium: máximo 1/255; cero al repetir. |

**Variabilidad adicional en fotos:** [repetición Chromium](2C/chromium-photos-repeat.webp). En tres pares alternados se midieron 66, 189.568 y 189.568 píxeles distintos. Al comparar cada versión consigo misma, las dos alternan entre 0 y 189.502 píxeles diferentes respecto a su primera toma. El gradiente calculado es idéntico. No se acredita un cambio de paleta propio de Astro 7; queda abierta la variación de rasterización. En WebKit los tres pares repitieron 77.

**Foco del modal, prioridad media:** al abrir con clic y cerrar con Escape, WebKit no devolvió el foco a la miniatura en ninguna versión, incluso tras repetir. Chromium sí. Al activar mediante teclado (Enter) y cerrar con Escape, los dos motores restauraron el foco en ambas versiones. Incidencia compartida, no nueva de 2B.

## Funciones comprobadas

- Bloom encendido, sin emisión y móvil: cero píxeles distintos en los dos motores. Mismos materiales y valores RGB lineales; letras `[0.92158, 0.03820, 0.05448, 1]`, emisión `[1, 0.00857, 0.02956]` o cero, rugosidad 1 y metalicidad 0. Exposición 2,2; entorno neutro; 5 mallas seleccionadas o 0. Intensidad 0,9 → 0 → 0,9; radio 0,35; umbral 0,16. El control se oculta sin emisión. Apagar Bloom no quita la emisión del material.
- Carga al 100 %, indicador oculto, canvas 686 × 558 o 296 × 524. Zoom con rueda, giro por arrastre y reanudación hacia −30° tras la interacción. Bloqueo y desbloqueo táctil emulados. Mensaje de error ante GLB inexistente o corrupto y alternativa sin GLB.
- Mismas dimensiones de documento por motor, sin desbordamiento horizontal observado a 320, 375, 390, 768, 1024, 1280 y 1440 px. Montserrat en ambos. No se comparó Chromium con WebKit como si fueran el mismo renderizador.
- SVG sintéticos decodificados, navegación con flechas y botones, 31 elementos con vuelta al inicio, cierre con Escape, controles de navegación ocultos para vídeo único. MP4 silenciado con avance de tiempo y pausa al cerrar. No representa fotografías, vídeos y códecs de producción.
- WhatsApp: destino, mensaje de aprobación, cambios e información, nombre, referencia y apertura segura. Sin envío real. Compartir: simulación de API nativa, cancelación, copia al portapapeles y falta de soporte; título, texto, URL y mensajes comprobados sin tocar portapapeles real.
- Consola: fallos intencionados al forzar GLB 404 y corrupto. En la primera serie ampliada el filtro de red también bloqueó iconos `blob:` de controles internos de WebKit. Al permitir los blobs de loopback desaparecieron los errores en la repetición de escritorio, modal, fotos y vídeo y en la serie de rendimiento. Sin excepciones JS no controladas observadas.

## Rendimiento local

Serie de control con blobs permitidos, seis navegaciones por versión y motor en `/preview/completo`, 1440 × 900, alternando el orden de cada pareja. Medianas en ms desde navegación. `responseStart` incluye el entorno local. Los 30 intervalos de `requestAnimationFrame` miden la cadencia del navegador, no FPS de la GPU.

| Motor | responseStart 5 → 7 | Evento load del modelo 5 → 7 | Variación | Cadencia 5 → 7 |
|---|---:|---:|---:|---:|
| Chromium | 12 → 11,5 | 211,5 → 227,5 | +16 ms (+7,6 %) | 60 → 60 Hz |
| WebKit | 5 → 6,5 | 243,5 → 263,5 | +20 ms (+8,2 %) | 60 → 60 Hz |

Primera serie: Chromium 206 → 232,5 ms, WebKit 242,5 → 258,5 ms. Señal de ralentización local en ambas series, pendiente de seguimiento; no se demuestra causa ni impacto en producción. No mezclar el primer uso separado (919 → 253 y 422 → 271 ms respectivamente, siempre Astro 5 primero) con las medianas. Modelos de menos de 3 KB, sin carga representativa, VRAM ni CPU remota.

## USDZ y validación física

Ocho exportaciones reales desde `prepareUSDZ()` del visor: dos motores × dos versiones × dos GLB. ZIP íntegro, dos entradas, USDA idéntico entre versiones dentro de cada motor, metros y eje Y. 6.641 bytes con emisión y 6.594 sin ella. Dimensiones 1,60 × 0,85 × 0,16 m. `scene-viewer quick-look`, colocación en pared y escala automática; WebXR no configurado. El halo web no forma parte del USDZ.

Pendiente en iPhone/Safari y Android/Chrome con ARCore: acceso HTTPS a los modelos, apertura de Quick Look y Scene Viewer en AR, anclaje, escala frente a una marca de 160 × 85 cm, orientación, pinza, desplazamiento, luz nativa, retorno y reaperturas. Probar también compartir y WhatsApp reales, memoria y temperatura con recursos representativos. Seguir el [protocolo físico de 1E](PHASE_1E.md#prueba-física-posterior). No se habilitó acceso externo.
