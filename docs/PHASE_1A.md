# E1 · Fase 1A — Astro en Workers local

**22 de diciembre de 2026.** En `refactor/cloudflare`, sobre la [línea base](BASELINE.md)
`61dade9`, se validaron desarrollo y artefacto compilado en `workerd` local.
El resultado acredita compatibilidad funcional del prototipo. No determina el
consumo de CPU en Cloudflare ni la viabilidad del plan Free.

## Selección de versiones

Se contrastaron las guías oficiales con `latest`, `engines` y `peerDependencies`
del registro npm. Astro **7.5.3** era la última estable consultada; requiere Node
`>=22.23.4` y npm `>=9.6.5`. Se usó Node 24 LTS en macOS arm64.

| Componente | Versión probada |
|---|---|
| Node.js / npm | 24.24.0 Krypton / 11.21.3 |
| Astro / `@astrojs/cloudflare` | 7.5.3 / 14.4.11 |
| Wrangler / `@cloudflare/vite-plugin` | 4.175.0 / 1.72.3 |
| Miniflare / workerd | 5.20261210.1 / 1.20261210.1 |
| Vite / Tailwind CSS y `@tailwindcss/vite` | 8.4.5 / 4.3.5 |
| TypeScript / `@astrojs/check` / `@types/node` | 6.0.3 / 0.9.12 / 24.19.5 |

- El adaptador 15.0.0 ya figura estable en npm y pide Astro `^7.5.0`. La guía
  de migración aún menciona `@beta` y 7.4.0; cambia Wrangler por `cf` y
  `cloudflare.config.ts`. Para probar Wrangler se eligió la última 14.x,
  que declara Astro `^7.4.0` y Wrangler `^4.125.0`. No se probó la rama 15.
- Con Wrangler 4.177.0 se instalaron dos versiones de `workerd`: el plugin Vite
  fija Wrangler 4.175.0. Al alinear la CLI con el plugin, `npm ls` confirmó una
  única versión del runtime. No se forzaron dependencias incompatibles.
- `@astrojs/check` acepta TypeScript 5 o 6. Se fijó 6 y se generaron tipos de
  `Env` y del runtime con `wrangler types` antes de `astro check`.

## Diferencias con la aplicación actual

| Aspecto | Aplicación principal | [Experimento](../experiments/cloudflare-poc/) |
|---|---|---|
| Servidor | Astro 5.16.15, adaptador Vercel 9.0.4, función Node | Astro 7 SSR, `src/worker.ts` delega a `@astrojs/cloudflare/handler`; Node ejecuta herramientas, `workerd` las solicitudes |
| Compilación | `astro build`, salida Vercel | `dist/client` para estáticos y `dist/server/entry.mjs` para SSR; Wrangler usa `dist/server/wrangler.json` mediante `.wrangler/deploy/config.json` |
| Datos | Strapi vía `CMS_URL` y token opcional | `env` de `cloudflare:workers`, `FIXTURE_ORIGIN` restringido a loopback, solo lectura de los fixtures existentes |
| Recursos | Medios del CMS y módulos 3D públicos | `ASSETS`, `run_worker_first: false`, imágenes sin transformación; solo se comprueban referencias y cantidades de medios |
| Tipado y estilos | Estricto, sin Astro Check instalado; Tailwind 4.1.18 | Estricto, tipos generados, Astro Check y Tailwind por Vite |

`wrangler.jsonc` fija `compatibility_date: 2026-12-10` y `nodejs_compat`.
Se desactivaron sesiones y se usó `imageService: "passthrough"` para evitar
bindings adicionales. Wrangler mostró solo `ASSETS` y `FIXTURE_ORIGIN` locales.
No se importa el código de la aplicación principal ni se necesita su `.env`.

## Reproducción

En cada terminal partir de `experiments/cloudflare-poc/` con Node 24.24.0
(`.nvmrc`) y npm. Usar puertos libres. No hace falta iniciar sesión en Cloudflare.

```sh
# Terminal A
npm ci --no-audit --no-fund
npm run fixtures
```

```sh
# Terminal B
export ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false
npm run check
node_modules/.bin/tsc --noEmit
npm run dev
# Una vez ejecutado «npm test -- dev» en C, detener dev con Ctrl+C.
npm run build
npm run preview
```

```sh
# Terminal C: con Astro dev en 127.0.0.1:4325
npm test -- dev
# Después del build, con Wrangler local en 127.0.0.1:8787
npm test
```

Detener A y B con Ctrl+C. Para revertir la prueba basta con retirar el directorio
del experimento y este informe; los fixtures de la Fase 0 son independientes.

## Evidencia

- `npm ci`: 359 paquetes en la configuración final. npm advirtió de
  `node-domexception@1.0.0` obsoleto y scripts sin `allowScripts` de `esbuild`,
  `fsevents` y `workerd`. Ninguno impidió las comprobaciones.
- `npm run check`: 8 archivos, 0 errores, 0 advertencias, 0 sugerencias.
  `tsc --noEmit` terminó con código 0. `astro build` generó `/index.html`,
  CSS de Tailwind y la entrada SSR sin errores.
- `smoke.mjs`: pasaron 16 solicitudes en desarrollo y 17 con `wrangler dev --local`
  sobre el build. El número adicional corresponde al CSS compilado.

| Prueba | Desarrollo | Build bajo Wrangler |
|---|---|---|
| `/` con `prerender = true` | 200, pasa por Worker | 200, estática |
| `/probe.txt` | 200, estático | 200, estático |
| `/_astro/*.css` | Estilos gestionados por Vite | 200, estático; contiene `.bg-slate-950` |
| `/ssr` | 200, dos UUID distintos | 200, dos UUID distintos |
| `/api/health` | JSON `Cloudflare-Workers`, ambos bindings válidos | Mismo resultado |
| `/preview/[slug]` | 9 de 9 propuestas, 200 | 9 de 9 propuestas, 200 |
| `/preview/missing` y `/preview/error` | 404 y 502 | 404 y 502 |

El punto de entrada añade `X-Poc-Worker: executed` a todas sus respuestas,
incluidos 404 y 502. La prueba exige esa marca en las rutas dinámicas y su
ausencia en cada recurso estático; verifica además el contenido. El build,
no el servidor de desarrollo, permite comprobar el enrutamiento final de `/`.

Se comprobaron nombre, modelo, cantidad de imágenes y vídeos, etiquetas `img`
y `X-Robots-Tag` para los nueve casos, incluida la variante `images.data`.
El 503 simulado por el servidor de la Fase 0 genera deliberadamente un log de
error y una respuesta 502. No se probó el visor ni la AR en este prototipo.

**Incompatibilidad reproducida:** `fetch` con `redirect: "error"` produjo 502
porque este runtime exige la bandera `fetch_redirect_error` para ese modo.
Se corrigió con `redirect: "manual"` y comprobación de `response.ok`: no se
siguen redirecciones ni se aceptan respuestas 3xx.

## Recomendaciones

Mantener las versiones fijadas para reproducir esta prueba. Antes de migrar
la aplicación, revisar el mantenimiento de la rama 14 y decidir si se valida
`cf` por separado. Conservar las pruebas del artefacto compilado para detectar
cambios de enrutamiento. Los tiempos de respuesta de Wrangler local incluyen
espera y trabajo del equipo anfitrión: no equivalen a `$workers.cpuTimeMs`.
La CPU y los límites reales requieren mediciones remotas autorizadas.

### Fuentes oficiales consultadas

- Astro: [instalación](https://docs.astro.build/en/install-and-setup/) y [adaptador Cloudflare y migración a v15](https://docs.astro.build/en/guides/integrations-guide/cloudflare/).
- Cloudflare: [Astro en Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/), [desarrollo local](https://developers.cloudflare.com/workers/development-testing/) y [enrutamiento de Static Assets](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/).
- Manifiestos npm: [Astro 7.5.3](https://registry.npmjs.org/astro/7.5.3), [adaptador 14.4.11](https://registry.npmjs.org/@astrojs%2fcloudflare/14.4.11) y [15.0.0](https://registry.npmjs.org/@astrojs%2fcloudflare/15.0.0).
