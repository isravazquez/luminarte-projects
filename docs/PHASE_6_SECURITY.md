# Fase 6 · Registro de riesgo residual de dependencias

**Estado: aceptación temporal para consolidar `refactor/cloudflare`. Revisión
obligatoria antes de producción.** El alcance es el paquete principal de
Projects, no el prototipo histórico. No es una autorización de despliegue.

En la instalación limpia de la fase 6, `npm audit --json` y
`npm audit --omit=dev --json` señalaron los mismos diez paquetes: dos con
severidad alta y ocho moderada, sin críticos. Se trata de tres dependencias
con avisos propios y siete con avisos heredados. Las versiones afectadas ya
estaban en `0050e47`; la única incorporación, `qrcode-generator@2.0.4`, no
está señalada. Las cifras pueden cambiar con la base de avisos de npm.

| Paquete | Relación | Gravedad npm | Origen |
|---|---|---|---|
| `@astrojs/cloudflare@14.4.11` | Directa | Moderada | Astro |
| `astro@7.5.3` | Directa | Moderada | SVGO |
| `svgo@4.1.0` | Transitiva | Moderada | css-select, css-what |
| `css-select@6.0.0` | Transitiva | Alta | domutils, css-what |
| `domutils@3.2.2` | Transitiva | Alta | Avisos propios |
| `css-what@7.0.0` | Transitiva | Moderada | Avisos propios |
| `drizzle-kit@0.31.11` | Directa de desarrollo | Moderada | esm-loader |
| `@esbuild-kit/esm-loader@2.6.5` | Transitiva | Moderada | core-utils |
| `@esbuild-kit/core-utils@3.3.2` | Transitiva | Moderada | esbuild |
| `esbuild@0.18.20` | Transitiva | Moderada | Aviso propio |

## Condiciones de exposición

**SVG, CSS y documentos externos.** `domutils` tiene avisos altos por consumo
de CPU en [removeSubsets](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)
y multiplicación de objetos en [getFeed](https://github.com/advisories/GHSA-67qx-9g9r-35qr).
Los moderados afectan a [búsquedas](https://github.com/advisories/GHSA-qx47-vpjg-465w),
[extracción de texto](https://github.com/advisories/GHSA-f3vc-4w2g-4762),
[recorrido DOM](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj) y
[comparación de posiciones](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp).
`css-what` tiene avisos moderados por [inyección al serializar](https://github.com/advisories/GHSA-4x64-245j-54h4)
y agotamiento de pila al [analizar](https://github.com/advisories/GHSA-2xp8-p559-r942)
o [serializar](https://github.com/advisories/GHSA-9j36-46c5-8qff) selectores.

Astro declara SVGO y lo carga bajo demanda. `experimental.svgOptimizer`
no está habilitado. El panel guarda formato estructurado y no admite CSS,
HTML arbitrario ni feeds como entrada de esas bibliotecas. No se identificó
una ruta de exposición en el Worker ni en el cliente compilados. La inspección
estática no demuestra ausencia de código ni garantiza seguridad futura.

**Servidor local de esbuild.** [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99)
afecta a la lectura desde otros orígenes de respuestas del servidor de
desarrollo de la copia `0.18.20` anidada bajo `core-utils`. No se identificó
su uso como servidor en los comandos actuales. Las copias `0.25.12` y
`0.28.2` no están afectadas por este aviso. Better Auth 1.7.31 declara
Drizzle Kit como peer opcional; la rama figura en el lockfile como
`devOptional` y sigue en el informe con `--omit=dev`. Esto no implica que
el Worker ejecute Drizzle Kit.

## Seguimiento pendiente

- **Antes de admitir archivos en Fase 7:** revisar el flujo completo de
  validación y transformación. No pasar SVG, CSS, HTML, XML ni feeds externos
  a las rutas afectadas. Verificar el tipo real de los objetos y acotar
  tamaño y coste de procesamiento, especialmente en Workers Free.
- **Al actualizar herramientas:** buscar versiones compatibles que resuelvan
  a `domutils >=4.1.0`, `css-what >=8.1.0` y `esbuild >=0.25.0` para estos
  avisos. Los rangos actuales `^3.2.2`, `^7.0.0` y `~0.18.20` no los admiten.
  Conservar Astro 7. No aplicar correcciones automáticas, retrocesos ni
  sustituciones forzadas. Revalidar SSR, editor, SVG y generación de migraciones.
- **Antes de producción o si cambia la exposición:** repetir ambas auditorías,
  revisar el árbol y el código empaquetado, comprobar los avisos vigentes y
  documentar resolución o nueva decisión expresa sobre el riesgo restante.
