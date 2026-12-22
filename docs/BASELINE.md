# E1 · Fase 0 — Línea base de Luminarte Projects

**22 de diciembre de 2026** · `main` en `0e9710e37895d09b303de2634c92e3b1505bdf15` · rama creada `refactor/cloudflare`.
Véase el [plan aprobado](IMPLEMENTATION_PLAN.md). Esta referencia corresponde al
Astro actual con adaptador Vercel, no al futuro runtime de Cloudflare.

**Resultado:** la compilación SSR limpia termina correctamente. La sincronización
de las bibliotecas gráficas falla por un paquete ausente. La presentación final del
modelo y la AR siguen pendientes de comprobación visual en un dispositivo visible.

## Origen y aislamiento

Antes del cambio de rama, `git diff --stat HEAD` estaba vacío. Solo se encontró
`src/components/Footer.ts` sin seguimiento. No se modificó ni se incluyó en la
compilación: `src/layouts/BaseLayout.astro` importa explícitamente `Footer.astro`.
El árbol de dependencias existente mostraba paquetes `extraneous`, entre ellos
`html2pdf.js` y `jspdf`. No se limpió ese directorio.

Se extrajo `git archive HEAD` en una carpeta temporal dentro de este repositorio,
sin `.env` ni `node_modules` anteriores. Se instaló el lockfile en esa copia.
Astro recibió únicamente la URL del servidor de prueba en loopback, sin token,
GA4 ni Clarity. El navegador de captura bloqueó recursos HTTP(S) no locales.
Al finalizar se detuvieron los dos servidores y se retiró la copia temporal.
No se cambiaron archivos de aplicación, dependencias declaradas ni el lockfile.

## Inventario reproducible

macOS arm64, Node.js `26.15.0`, npm `11.21.3`. Aplicación `0.0.1`, ESM,
`astro/tsconfigs/strict`, salida `server`. El proyecto no fija `engines`.
`package-lock.json` v3, SHA-256 antes y después:
`f7f8d503a4e2bdd0b440ceb29251548a985d9e25af825cb8693d480bec9a8704`.

| Paquete | Declaración | Resolución |
|---|---|---|
| `astro` | `^5.16.15` | 5.16.15 |
| `@astrojs/vercel` | dev `^9.0.4` | 9.0.4 |
| `tailwindcss` y `@tailwindcss/vite` | `^4.1.18` | 4.1.18 |
| `@fontsource/montserrat` | `^5.2.8` | 5.2.8 |
| `@google/model-viewer` | `^4.1.0` | 4.1.0 |
| `three` | indirecta, peer de Model Viewer `^0.172.0` | 0.172.0 |
| `vite` | indirecta | 6.4.1 |
| `typescript` | indirecta | 5.9.3 |
| `sharp` | indirecta | 0.34.5 |
| `@google/model-viewer-effects` | ausente | solo artefactos en `public/vendor` |
| `@astrojs/check` | ausente | no disponible |

### Compilación y diagnósticos observados

| Comprobación en copia limpia | Resultado |
|---|---|
| `npm ci --offline --no-audit --no-fund` | `ENOTCACHED` para `zwitch@2.0.4`; faltaba en la caché local. |
| `npm ci --no-audit --no-fund` | Correcta: 378 paquetes desde el registro npm con el lockfile existente. |
| `npm ls --depth=0 --offline` | Seis dependencias directas previstas, sin extras en la instalación limpia. |
| `npm run build` | Salida 0, build SSR en 1.09 s. Generó función y estáticos locales del adaptador. No hubo despliegue. |
| `node_modules/.bin/tsc --noEmit --pretty false` | Salida 0. Comprueba TypeScript, no sustituye el análisis de plantillas `.astro`. |
| `astro check` | Solicitó instalar `@astrojs/check` y TypeScript. No se aceptó; comprobación completa pendiente. |
| `npm run sync:model-viewer` | Salida 1 por ausencia de `@google/model-viewer-effects/dist/model-viewer-effects.min.js`. Solo se ejecutó en la copia, tras comprobar los archivos originales. |
| `astro dev` | Arrancó en `127.0.0.1:4321`. Pruebas HTTP y WebKit contra este servidor de desarrollo, no contra el paquete serverless compilado. |

Advertencias: npm señala scripts de instalación sin entrada en `allowScripts`
para `esbuild@0.25.12`, `fsevents@2.3.3` y `sharp@0.34.5`. El import
`@astrojs/vercel/serverless` está obsoleto. Node 26 emitió `DEP0205` por
`module.register()`. El adaptador no admite Node 26 en Vercel y eligió Node 24
para el artefacto. No se demostró la ejecución en Node 24. El proyecto no incluye
un script de pruebas ni comprobación Astro dentro de `build`.

### Auditoría de `public/vendor`

Comparación byte a byte antes de sincronizar, tanto contra la instalación inicial
como contra `npm ci`. El layout incluye los módulos solo si hay URL de modelo.
Usa un import map para `three`; el README menciona el archivo no modular, pero
ese no es el que solicita la plantilla.

| Recurso | Bytes | Evidencia |
|---|---:|---|
| `model-viewer-module.min.js` | 436 244 | Coincide con 4.1.0, incluido su mapa comparado por separado. |
| `model-viewer.min.js` | 979 139 | Coincide con 4.1.0 y su mapa; no es el script activo del layout. |
| `three.module.min.js` | 339 437 | Coincide con 0.172.0. |
| `three.core.min.js` | 366 322 | Coincide con 0.172.0. |
| `model-viewer-effects.min.js` | 243 187 | Sin paquete al que comparar. Su mapa de 629 537 bytes también está versionado. |

SHA-256 de la copia de efectos:
`383e05254a1fff7ca99d83e728ebc91de691b0b450efb1801e128eeed6b950dd`.
La versión exacta no se pudo acreditar. No atribuirle la versión de otro proyecto.
El build usa los archivos públicos existentes y no ejecuta `sync:model-viewer`.
No hay evidencia de un desajuste entre los binarios de Three y Model Viewer;
el problema comprobado es la reproducibilidad de la sincronización.

## Reproducir la referencia sin Strapi

Desde la raíz de `luminarte-projects`, usar dos terminales. Los fixtures están
fuera de `public` y `src/pages`: no se añaden rutas ni recursos a la aplicación.
El servidor solo escucha en `127.0.0.1:4319`. Simula el GET de `/api/projects`
con `filters[slug][$eq]`; no requiere credenciales, persistencia ni paquetes.

```sh
# Terminal 1, desde el árbol que contiene estos fixtures
node tests/fixtures/baseline/server.mjs
```

```sh
# Terminal 2: copia aislada del código versionado de referencia, sin .env
base=$(mktemp -d ./.baseline-XXXXXXXX)
git archive 0e9710e | tar -x -C "$base"
cd "$base"
npm ci --no-audit --no-fund
export CMS_URL=http://127.0.0.1:4319
export CMS_TOKEN='' PUBLIC_GA_MEASUREMENT_ID='' PUBLIC_CLARITY_PROJECT_ID=''
export ASTRO_TELEMETRY_DISABLED=1
npm run build
node_modules/.bin/tsc --noEmit --pretty false
npm run dev -- --host 127.0.0.1 --port 4321
```

Abrir `http://127.0.0.1:4321/preview/completo`. Usar puertos libres, mantener el
origen local y no seguir enlaces comerciales durante la revisión. Finalizar ambos
procesos con Ctrl+C y retirar únicamente la copia temporal creada. Al probar
cambios futuros, sustituir la revisión archivada por la que se quiera comparar.

### Fixtures y resultados HTTP

Se generaron dos GLB de letras «LU» con cajas y materiales de Three.js 0.172.0
mediante `GLTFExporter`: `lit.glb` incluye emisión roja y `plain.glb` carece de ella.
El servidor genera vistas numeradas SVG. El MP4 es un patrón sintético de FFmpeg,
H.264, 320 × 180, 12 fps, 2 s, sin audio. Son recursos de prueba, no fotografías
de clientes ni cargas representativas de rendimiento o compatibilidad social.

| Ruta bajo `/preview/` | HTTP observado | Modelo / elementos de galería |
|---|---:|---|
| `solo-modelo` | 200 | GLB emisivo / 0 |
| `luminoso` | 200 | GLB emisivo / 1 imagen |
| `fotos` | 200 | Sin GLB / 3 imágenes envueltas en `data` |
| `video` | 200 | Sin GLB / 1 vídeo |
| `completo` | 200 | GLB emisivo / 2 imágenes y 1 vídeo |
| `vacio` | 200 | Sin GLB / 0, sin descripción |
| `texto` | 200 | Sin GLB / 0, descripción extensa con saltos |
| `galeria` | 200 | Sin GLB / 30 imágenes y 1 vídeo |
| `sin-emision` | 200 | GLB no emisivo / 0 |
| `missing` | 404 | Respuesta directa, sin layout de error |
| `error` | 502 | El doble responde 503 intencionalmente; el log de fallo del CMS es esperado |

También se verificaron `/` (200), `/404` y `/missing` (404 con página personalizada).
Las nueve propuestas devolvieron `X-Robots-Tag: noindex, nofollow, noarchive`.
En `completo`: `Cache-Control: public, max-age=0, s-maxage=120, stale-while-revalidate=300`,
primera imagen como `og:image`, tarjeta Twitter grande, URLs locales y módulos
condicionales. En seis casos representativos se comprobó un `h1`, canonical, URL de
compartir, referencia del slug en WhatsApp, CTA informativo cuando falta el modelo y
presencia de la tarjeta social. Se comprobó el resumen de 180 caracteres en `texto`
y el fallback `/favicon.png` en `vacio`. No hubo scripts de analítica activos.
El servidor de fixtures respondió `206` a `bytes=0-1023` del vídeo de 23 178 bytes.
Esto prueba el doble local, no la futura distribución R2.

## Referencias visuales

Capturas locales WebKit de macOS (`WKWebView`), reducidas a dimensiones CSS y
guardadas en WebP. Los anchos estrechos no equivalen a pruebas en hardware móvil.

| Captura | Viewport CSS | Estado registrado |
|---|---|---|
| [Escritorio](baseline/desktop.webp) | 1440 × 1670 | `completo`, dos columnas, visor en carga, CTA, galería y pie |
| [Vista estrecha](baseline/narrow.webp) | 390 × 844 | `completo`, primer viewport con visor en carga |
| [Galería ampliada](baseline/modal.webp) | 390 × 844 | `completo`, primera imagen del modal |
| [Solo imágenes](baseline/photos.webp) | 1440 × 1500 | `fotos`, sin modelo, contacto y orden de las tres vistas |
| [Sin recursos](baseline/empty.webp) | 390 × 1792 | `vacio`, mensaje alternativo y acciones comerciales |

**Límite de captura:** WebKit reportó `document.visibilityState = hidden`. A los
4.5 s el visor informaba `loaded = true`, pero el contenedor seguía sin `is-loaded`
y se veía 99 %. No se retocó el DOM para forzar el resultado. Estas capturas
documentan el estado de carga, no el fotograma 3D final ni un fallo confirmado en
Safari visible. No usar el 99 % como resultado esperado de una carga correcta.

En ambos anchos, el control de iluminación se mostró con `lit.glb` y se comprobó
el cambio de `aria-pressed` de `true` a `false` y de vuelta. Con `plain.glb` a
1024 px el control quedó oculto. El modal abrió, avanzó con flecha derecha a
«2 de 3», seleccionó el MP4 mediante Siguiente, cerró con Escape y restauró el
foco. No se comprobó reproducción efectiva, emisión visual ni interacción física.

## Contrato funcional para comparar en fases posteriores

| Área y archivos en `src/` | Conservar / comprobación manual pendiente |
|---|---|
| `pages/preview/[slug].astro`, `layouts/BaseLayout.astro` | URL estable, español, resumen y detalles con saltos, fallback sin modelo, portada y póster, canonical/OG/Twitter, no indexación, preconexiones, carga opcional del visor. |
| `components/Header.astro`, `Footer.astro`, `styles/global.css` | Marca, Montserrat, fondo radial, botones, cabecera compacta, dos columnas en escritorio y apilado estrecho. |
| `components/ModelViewer.astro` | Verificar en navegador visible fin de carga, mensajes de error, cámara ±30°, pausa y vuelta tras 4.5 s, giro y zoom, bloqueo táctil. Exposición 2.2, entorno neutro, Bloom selectivo 0.9/0.35/0.16. Comparar encendido y apagado real, sin exigir apagar la emisión base del material. |
| `components/ModelViewer.astro` y módulos `public/vendor/` | En dispositivo real: Scene Viewer Android, Quick Look iOS sin `ios-src`, USDZ temporal, escala, posición vertical, regreso y apariencia. No comprobado en esta fase. |
| `components/GalleryGrid.astro`, `GalleryModal.astro` | Imágenes antes de vídeos, carga diferida, `playsinline`, pausa al cerrar, navegación circular, Tab/Shift+Tab, Escape y devolución del foco; comprobar reproducción y avance en Safari. |
| `lib/whatsapp.ts`, `components/ShareButton.astro` | Intenciones `approve`, `changes`, `info` con nombre y slug. Compartir nativo, portapapeles y cancelación. Se inspeccionó el HTML sin enviar mensajes ni compartir enlaces externos. |
| `components/Analytics.astro` y componentes públicos | Conservar `whatsapp_click`, `proposal_model_interaction`, `proposal_media_click`, `proposal_share` y sus parámetros. Verificados en código, no enviados. |

La comparación posterior debe distinguir lo observado, el contrato descrito por el
código y las pruebas todavía pendientes. No se midieron Workers, D1, R2 ni Better Auth.
