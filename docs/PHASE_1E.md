# Fase 1E · Visor, iluminación y realidad aumentada

**Resultado local:** se reprodujo el visor web del original con proyectos sintéticos de D1 y GLB de R2 local. **AR física pendiente** en iPhone XR y Android. La generación de un archivo USDZ no confirma su presentación en Quick Look.

## Referencia y dependencias

Se extrajo `0e9710e37895d09b303de2634c92e3b1505bdf15` a un directorio ignorado, con su lockfile y el servidor sintético de [Fase 0](BASELINE.md). Se comparó Astro original en desarrollo con el build de la PoC servido por Wrangler. En ambos se utilizó el mismo componente `ModelViewer.astro`, sin editar el código de cámara, estilos ni efectos. La PoC conserva la plantilla en `src/Proposal.astro`; en lugar de Strapi recibe la revisión publicada de `src/db/public.ts`. Sigue aplicando `noindex, nofollow, noarchive`.

| Componente | Versión y compatibilidad |
|---|---|
| `@google/model-viewer` | 4.1.0, requiere Three `^0.172.0` |
| `three` | 0.172.0, una instancia compartida vía import map; `three.module.min.js` y `three.core.min.js` |
| `@google/model-viewer-effects` | 1.5.0, requiere Model Viewer `^4.1.0` |
| `postprocessing` | 6.37.2 incluido en Effects; compatible con Three `>=0.157.0 <0.176.0` |
| Lit y gainmap | Lock original: `lit` 3.3.2 y `@monogrid/gainmap-js` 3.4.0. Distribuciones precompiladas: lit-html 3.2.1, lit-element 4.1.1, reactive-element 2.0.4 y gainmap-js 3.1.0 según código y mapas |
| Montserrat | `@fontsource/montserrat` 5.2.8 |

El sincronizador original copiaba seis archivos antes de intentar copiar Effects, ausente de sus dependencias. De las versiones npm 1.0.0 a 1.5.0 verificadas por integridad del tarball, **solo 1.5.0 coincidió en JS y mapa**. El experimento fija las versiones y `npm ci` ejecuta `scripts/sync-viewer.mjs` en `postinstall`. Compara los ocho artefactos completos con Git antes de escribirlos y recupera componentes, CSS y marca en el experimento. Requiere historia Git con el commit indicado; si se omiten scripts, ejecutar `npm run sync:model-viewer`. No depende del `node_modules` de la aplicación principal.

Se sirve la variante modular, no el segundo bundle autónomo. El exportador USDZ y fflate del mapa coinciden con los de Three r172; el GLTFLoader incluido presenta diferencias respecto al fuente de r172. Recompilar los paquetes desde las dependencias actuales no garantiza equivalencia: la comparación se hace sobre los binarios servidos.

## Integración y comportamiento observado

`npm run db:viewer` vincula exclusivamente fixtures de las revisiones públicas sintéticas. Escribe cuatro GLB y tres MP4 en los dos bindings, con SHA-256 y claves UUID distintas, registra `assets` con el propietario sintético y actualiza `revision_assets`. `/media/{clave}` comprueba publicación y sirve `MEDIA_PUBLIC`. Los 30 SVG de prueba siguen prerenderizados. No hay integración editorial automática: retirar una de esas claves desde `/files` puede dejar el enlace de la revisión sin recurso. Repetir `db:viewer` después de resembrar. La prueba HTTP compara los GLB descargados con los bytes de referencia.

- **Iluminación:** entorno `neutral`, exposición 2.2, compositor `quality`, Bloom selectivo con intensidad 0.9, radio 0.35 y umbral 0.16. Selección por malla si algún material tiene intensidad emisiva positiva y color emisivo no negro o mapa. En `lit.glb` se seleccionaron cinco mallas, no el soporte. «Apagar» pone la intensidad del Bloom a cero y deja la emisión del material; «Encender» restituye 0.9. Sin emisión, selección vacía y botón oculto. No existen deslizadores de intensidad o exposición.
- **Cámara:** 600 ms después de `load`, objetivos alternos `30deg 75deg 105%` y `-30deg 75deg 105%` cada 14,2 s (13 s + 1,2 s en el temporizador; no implica una interpolación de duración exacta). `interpolation-decay=200`. La interacción pausa el recorrido y lo reanuda tras 4,5 s de inactividad. Se comprobaron rueda, arrastre y cambio de destino después de interactuar.
- **Móvil simulado:** altura `min(62vh, 560px)`, ancho completo. Se comprobó con toques simulados que «Interactuar» permite eventos sobre el visor y «Bloquear» los vuelve a impedir. El gesto de pinza, el desplazamiento en un teléfono y su GPU quedan por comprobar.
- **Galería:** se abrió una imagen SVG sintética en el modal de `/preview/fotos`, sin cargar módulos del visor. En `/preview/completo` se comprobó el avance del tiempo de reproducción del MP4 silenciado. Son sustitutos sintéticos, no una matriz de fotografías, formatos o códecs reales.
- **Errores:** se interceptó el GLB en navegador, devolviendo 404 o 200 con bytes inválidos. Ambos mostraron «No pudimos cargar el modelo 3D». Son fallos de transporte/lectura simulados, sin alterar los objetos persistentes.

### Por qué aparecía 99 %

`swift scripts/hidden-viewer.swift` reproduce el caso en una WKWebView de macOS sin ventana. Con ambas aplicaciones, tras 4,5 s: documento oculto, `loaded=true`, `before-render` recibido, cero callbacks de animación ejecutadas y etiqueta 99 %. Al ejecutar manualmente una tanda de callbacks seguía en 99 %; con la segunda llegó `load`, la etiqueta pasó al 100 % y se ocultó el indicador. El código de Model Viewer 4.1.0 anida dos `requestAnimationFrame` antes de `load`. En ventana visible se alcanzó el 100 % sin ese instrumento. La causa reproducida fue la suspensión de fotogramas en la captura oculta, no una descarga incompleta. Una pestaña suspendida puede experimentar la misma espera; no se añadió un temporizador que finja éxito.

## Comparación visual

Playwright 1.66.1, ventanas visibles de macOS, WebGL 2 operativo. WebKit 27.2 informó Apple GPU y Chromium 161.0.8219.4 informó ANGLE Metal Apple M1. Se revisaron visualmente las capturas y se compararon los RGB sin compresión con pérdida. Izquierda: original; derecha: PoC. Mismo viewport, DPR 1, modelos y luz. Tras la carga natural y el primer destino automático, `jumpCameraToGoal()` solo completa la interpolación para fijar el instante de captura. Se esperó también al final de la transición del botón.

| Caso | WebKit | Chromium |
|---|---|---|
| 1440 × 900, Bloom activo | [0 píxeles distintos](../experiments/cloudflare-poc/comparisons/webkit-completo.webp) | [0](../experiments/cloudflare-poc/comparisons/chromium-completo.webp) |
| 1440 × 900, apagado | [0](../experiments/cloudflare-poc/comparisons/webkit-off.webp) | [0](../experiments/cloudflare-poc/comparisons/chromium-off.webp) |
| 1440 × 900, sin emisión | [0](../experiments/cloudflare-poc/comparisons/webkit-sin-emision.webp) | [0](../experiments/cloudflare-poc/comparisons/chromium-sin-emision.webp) |
| 390 × 844, táctil emulado | [0](../experiments/cloudflare-poc/comparisons/webkit-mobile.webp) | [0](../experiments/cloudflare-poc/comparisons/chromium-mobile.webp) |

La coincidencia es por escenario dentro del mismo motor, no entre motores ni para toda la animación. En Chromium sigue visible una barra horizontal fina en la parte superior en las dos aplicaciones al capturar; el texto ya llegó al 100 % y la capa de espera está oculta. No se cambió el estilo. WebKit de escritorio no equivale a Safari de iOS.

### Carga y memoria

Los cuatro módulos suman 1.385.190 bytes (401.275 con gzip local, sin mapas). No se incluyen en propuestas sin modelo. En orden completo / sin emisión / móvil, milisegundos desde navegación hasta el evento `load` del modelo en la última ejecución:

| Motor | Original | PoC |
|---|---|---|
| WebKit | 354 / 215 / 250 | 299 / 231 / 256 |
| Chromium | 3867 / 315 / 368 | 242 / 199 / 222 |

El original se abrió primero. Estas observaciones no aíslan arranque, compilación de shaders, cachés ni diferencias dev/build. No demuestran una mejora de velocidad. Los modelos de 2.736 y 2.672 bytes no representan modelos complejos. Medir posteriormente FPS, memoria, calentamiento y pérdidas de contexto con geometría y texturas sintéticas más exigentes, red limitada y dispositivos físicos. Comprobar decodificadores adicionales si se usan Draco o KTX2.

El canvas de escritorio de 686 × 558 requiere unos 1,46 MiB por superficie RGBA8 simple; el de móvil emulado de 296 × 524 unos 0,59 MiB. Son estimaciones, no mediciones de VRAM. Duplicar resolución en ambos ejes cuadruplica ese coste. Bloom en calidad alta implica superficies adicionales; una textura RGBA8 de 4096² ocupa 64 MiB antes de mipmaps. La conversión USDZ local puede coexistir con GLB, texturas y buffers temporales. No se cambió calidad, exposición ni intensidad.

## Escala y AR

Los dos GLB usan metros, eje Y hacia arriba, ancho en X y profundidad en Z; frente de las letras hacia +Z. El visor midió **1,600 × 0,850 × 0,160 m** en ambos, sin corrección de escala ni rotación del activo. El zoom modifica la cámara. En el USDA exportado se comprobaron `metersPerUnit = 1`, `upAxis = "Y"` y matrices: soporte 1,60 × 0,85 × 0,08 m, letras de 0,08 m, planos centrados a −0,04 y +0,04 m en Z. El recentrado conserva dimensiones. Antes de utilizar otros modelos verificar las unidades de exportación y una medida conocida; evitar escalas negativas.

| Modo | Evidencia y límites |
|---|---|
| Quick Look | Sin `ios-src`, Model Viewer usa `prepareUSDZ()` en el cliente. En navegador se invocó ese método interno de 4.1.0 y se capturó el Blob real antes de abrir el visor nativo. ZIP válido, dos entradas; 6.641 bytes con emisión y 6.594 sin ella en WebKit. `inputs:emissiveColor` solo en el primero. Sin validación de anclaje vertical ni apertura en iOS. |
| Scene Viewer | El código crea un intent con la URL del GLB y `enable_vertical_placement=true`. Requiere que la aplicación nativa pueda descargar esa URL. No se probó en Android. |
| WebXR | La lista explícita `scene-viewer quick-look` lo excluye. Una futura evaluación requeriría habilitarlo por separado, contexto seguro, soporte `immersive-ar` y pruebas del render y colocación. No se activó. |

`ar-scale` queda en `auto`: las medidas del activo se conservan, pero el usuario puede redimensionar. No se envían `resizable=false` ni `allowsContentScaling=0`. No se garantiza escala 1:1 en el mundo real. El compositor web, la exposición, la cámara y el botón no se exportan. Un color emisivo en USDZ no asegura el halo ni la misma intensidad; el exportador trata de forma distinta color y textura emisiva. El motor nativo controla iluminación y tono.

### Prueba física posterior

1. En una red de prueba, preparar un origen HTTPS accesible por ambos teléfonos, con certificado confiable y solo las rutas públicas del experimento. Reenviar a `127.0.0.1:8787` desde el equipo anfitrión. No usar `localhost` en el teléfono. Verificar primero que el GLB se descarga sin sesión y que el visor nativo también alcanza el origen. Si no lo alcanza, registrar bloqueo de red/certificado. No se habilitó este acceso aquí.
2. Marcar en una pared un rectángulo de 160 × 85 cm. Abrir `/preview/completo` y `/preview/sin-emision`. Anotar teléfono, versión del sistema, navegador, tiempo de carga, giro, pinza, bloqueo táctil y diferencias con Bloom encendido/apagado.
3. En iPhone XR usar Safari y «Ver en AR» para probar conversión, apertura de Quick Look, orientación y colocación. En Android usar Chrome con dispositivo ARCore compatible y Servicios de Google Play para RA actualizados. Confirmar que se abre Scene Viewer y entra en RA, no solo vista 3D.
4. Sin redimensionar, comparar contorno y profundidad con las marcas, registrar desviación y estabilidad desde dos ángulos. Documentar si solo admite suelo, si permite cambiar escala, apariencia de emisión, retorno al navegador y tres aperturas consecutivas. Guardar capturas por dispositivo. Una opción ausente o un fallback no cuentan como prueba superada.

Referencias: [Model Viewer AR](https://modelviewer.dev/examples/augmentedreality/), [Quick Look](https://developer.apple.com/augmented-reality/quick-look/), [Scene Viewer](https://developers.google.com/ar/develop/scene-viewer), [unidades glTF](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#coordinate-system-and-units).

## Reproducción local

Desde `experiments/cloudflare-poc`, con Node 24.24.0, npm 11.21.3, Git y Python 3. Usar una base de pruebas: `db:seed` restablece las revisiones sintéticas.

```sh
export ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false
npm ci --no-audit --no-fund
npm run db:migrate
npm run db:seed
npm run auth:setup
npm run db:viewer
npm run check
node_modules/.bin/tsc --noEmit
npm run build
npm run test:restart
npm run preview
```

Con Wrangler en 8787, iniciar en otra terminal `node ../../tests/fixtures/baseline/server.mjs` (4319). En una tercera, preparar una copia aislada vacía y ejecutar la referencia sin credenciales:

```sh
mkdir -p .wrangler/original
git -C ../.. archive 0e9710e | tar -x -C .wrangler/original
cd .wrangler/original
npm ci --no-audit --no-fund
env -i PATH="$PATH" HOME="$HOME" ASTRO_TELEMETRY_DISABLED=1 CMS_URL=http://127.0.0.1:4319 node_modules/.bin/astro dev --host 127.0.0.1 --port 4321
```

En otra terminal desde la PoC, con entorno gráfico:

```sh
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.wrangler/chrome"
node_modules/.bin/playwright install chromium --no-shell
npm run test:viewer
node scripts/compare-viewer.mjs
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.wrangler/webkit"
node_modules/.bin/playwright install webkit
npm run test:viewer -- --webkit
node scripts/compare-viewer.mjs --webkit
# Diagnóstico opcional en macOS con Swift
swift scripts/hidden-viewer.swift
```

Los PNG y USDZ quedan ignorados en `.wrangler/visual-*`; las parejas WebP sin pérdida quedan en `comparisons/`. El comparador usa Sharp instalado por Astro en la referencia. Detener los tres servidores después.

**Regresión:** instalación limpia (411 paquetes), Astro Check (54 archivos, cero errores, advertencias o sugerencias), TypeScript, build, `npm test -- dev`, `test:restart`, `test:db`, `test:scale`, `test:auth`, `test:media` y `test:presign` correctos. `media:gc` sin huérfanos ni referencias faltantes. Se conservaron las pruebas de CPU sin repetirlas. Sin recursos remotos ni despliegue.
