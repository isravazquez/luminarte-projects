# Comparativas de Luminarte Projects · E2 / 2C

**Izquierda: Astro 5 original. Derecha: Astro 7 migrado.** Abrir las imágenes a tamaño natural para revisar la luz, los bordes y el texto. Cada par es un WebP sin pérdida. Los mapas adicionales colorean todos los píxeles RGB distintos, incluso si la variación es de un solo nivel. El fondo negro representa igualdad. Ninguna diferencia queda aprobada por este informe.

Las columnas numéricas son píxeles distintos de la captura actual, no diferencias respecto de las imágenes históricas. Las referencias 1E contienen dos mitades; se utiliza la izquierda, correspondiente al original. Las cinco referencias de fase 0 se tomaron en WKWebView y algunas muestran la carga al 99 %. No son una plantilla de aceptación del visor cargado.

## Chromium

| Par antes / después | Tamaño por versión | Píxeles distintos | Referencia histórica |
|---|---:|---:|---|
| [Bloom activo](chromium-completo.webp) | 1440 × 900 | 0 | [1E](../../experiments/cloudflare-poc/comparisons/chromium-completo.webp) |
| [Bloom apagado](chromium-off.webp) | 1440 × 900 | [95 · mapa](chromium-off-diff.webp) | [1E](../../experiments/cloudflare-poc/comparisons/chromium-off.webp) |
| [Sin emisión](chromium-sin-emision.webp) | 1440 × 900 | 0 | [1E](../../experiments/cloudflare-poc/comparisons/chromium-sin-emision.webp) |
| [Bloom móvil](chromium-mobile.webp) | 390 × 844 | 0 | [1E](../../experiments/cloudflare-poc/comparisons/chromium-mobile.webp) |
| [Escritorio completo](chromium-desktop.webp) | 1440 × 1670 | [143 · mapa](chromium-desktop-diff.webp) | [Fase 0](../baseline/desktop.webp) |
| [Vista estrecha](chromium-narrow.webp) | 390 × 844 | 0 | [Fase 0](../baseline/narrow.webp) |
| [Modal de imagen](chromium-modal.webp) | 390 × 844 | [1253 · mapa](chromium-modal-diff.webp) | [Fase 0](../baseline/modal.webp) |
| [Solo fotografías](chromium-photos.webp) | 1440 × 1500 | [66 · mapa](chromium-photos-diff.webp) | [Fase 0](../baseline/photos.webp) |
| [Sin recursos](chromium-empty.webp) | 390 × 1792 | 0 | [Fase 0](../baseline/empty.webp) |
| [Galería de 31 elementos](chromium-galeria.webp) | 768 × 1024 | 0 | — |
| [Solo vídeo](chromium-video.webp) | 390 × 844 | [57 · mapa](chromium-video-diff.webp) | — |
| [Texto largo](chromium-texto.webp) | 320 × 720 | 0 | — |
| [Tableta sin emisión](chromium-tablet.webp) | 1024 × 768 | 0 | — |
| [Luminoso](chromium-luminoso.webp) | 1280 × 800 | 0 | — |
| [Solo modelo](chromium-solo.webp) | 375 × 812 | 0 | — |

## WebKit

| Par antes / después | Tamaño por versión | Píxeles distintos | Referencia histórica |
|---|---:|---:|---|
| [Bloom activo](webkit-completo.webp) | 1440 × 900 | 0 | [1E](../../experiments/cloudflare-poc/comparisons/webkit-completo.webp) |
| [Bloom apagado](webkit-off.webp) | 1440 × 900 | 0 | [1E](../../experiments/cloudflare-poc/comparisons/webkit-off.webp) |
| [Sin emisión](webkit-sin-emision.webp) | 1440 × 900 | 0 | [1E](../../experiments/cloudflare-poc/comparisons/webkit-sin-emision.webp) |
| [Bloom móvil](webkit-mobile.webp) | 390 × 844 | 0 | [1E](../../experiments/cloudflare-poc/comparisons/webkit-mobile.webp) |
| [Escritorio completo](webkit-desktop.webp) | 1440 × 1670 | [5992 · mapa](webkit-desktop-diff.webp) | [Fase 0](../baseline/desktop.webp) |
| [Vista estrecha](webkit-narrow.webp) | 390 × 844 | 0 | [Fase 0](../baseline/narrow.webp) |
| [Modal de imagen](webkit-modal.webp) | 390 × 844 | [77 · mapa](webkit-modal-diff.webp) | [Fase 0](../baseline/modal.webp) |
| [Solo fotografías](webkit-photos.webp) | 1440 × 1500 | [77 · mapa](webkit-photos-diff.webp) | [Fase 0](../baseline/photos.webp) |
| [Sin recursos](webkit-empty.webp) | 390 × 1792 | 0 | [Fase 0](../baseline/empty.webp) |
| [Galería de 31 elementos](webkit-galeria.webp) | 768 × 1024 | 0 | — |
| [Solo vídeo](webkit-video.webp) | 390 × 844 | 0 | — |
| [Texto largo](webkit-texto.webp) | 320 × 720 | 0 | — |
| [Tableta sin emisión](webkit-tablet.webp) | 1024 × 768 | 0 | — |
| [Luminoso](webkit-luminoso.webp) | 1280 × 800 | 0 | — |
| [Solo modelo](webkit-solo.webp) | 375 × 812 | 0 | — |

## Repeticiones para revisión

- [Chromium: fotos, variación de renderizado y contador](chromium-photos-repeat.webp)
- [WebKit: escritorio con los recursos blob locales permitidos](webkit-desktop-repeat.webp)

[Informe y límites de las pruebas](../PHASE_2C.md) · [Métricas RGB](metrics.json)
