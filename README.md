# LuminArte Projects

Plataforma de propuestas y previews para clientes de LuminArte.

En `refactor/cloudflare`, Astro lee desde D1 con Drizzle. Las propuestas publicadas
son accesibles por enlace sin iniciar sesión (`/preview/[slug]`), con soporte para:

- modelo 3D (`model`)
- imágenes (`images`)
- videos (`videos`)
- descripción (`description`)

## Uso

Desde `luminarte-projects`, con Node 24, ejecutar `npm ci` y `npm run dev:panel`.
El panel con identidad simulada y medios locales abre en `https://127.0.0.1:4328/login`.
Después de cambios, reiniciar el comando para recompilar. No necesita OAuth ni recursos remotos.

Para desarrollar la vista pública con recarga automática y una D1 **local vacía**:

```bash
npm run fixtures  # mantener en otra terminal para los medios
npm run db:migrate
npm run db:fixtures  # solo una vez
npm run dev
```

Si ya están cargadas las nueve propuestas, basta con `npm run fixtures` y `npm run dev`.
Para probar el build, usar `npm run build` y `npm run preview`. Ver [CI y publicación](docs/CI_CD.md).

## Configuración

- `wrangler.jsonc` declara el Worker existente y sus bindings. D1 y R2 se simulan en desarrollo (`remote: false`).
- Workers Builds: `npm run build:worker` verifica y compila; el despliegue usa `dist/server/wrangler.json`. [Conexión y migraciones](docs/CI_CD.md).
- `PUBLIC_GA_MEASUREMENT_ID` es opcional (activa Google Analytics 4 si existe).
- `PUBLIC_CLARITY_PROJECT_ID` es opcional (activa Microsoft Clarity si existe).

## Rutas principales

- `/` página de apoyo (contacto + contexto de uso)
- `/preview/[slug]` publicación vigente para cliente
- `/404` página de error personalizada

## Contrato `Proposal`

- `slug` texto único
- `name` texto
- `description` texto
- `model` media (GLB)
- `images` media (idealmente múltiple)
- `videos` media (idealmente múltiple)

## Comportamiento de la propuesta

- `noindex` y `X-Robots-Tag` para evitar indexación
- metadata Open Graph/Twitter para compartir mejor por WhatsApp/Slack
- galería fullscreen con imágenes y videos
- control mobile para evitar conflicto entre scroll y giro del modelo 3D

## Mantenimiento útil

- `public/vendor/model-viewer.min.js` se sirve localmente
- script disponible:

```bash
npm --prefix luminarte-projects run sync:model-viewer
```
