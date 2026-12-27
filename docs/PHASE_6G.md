# 6G · Auditoría integral local de 6A–6F

**Dictamen:** el panel supera las pruebas locales de los flujos aprobados.
Se puede planificar la Fase 7. Quedan dos condiciones para producción:
medir la CPU real del Worker, especialmente en autenticación, y vigilar el
crecimiento de D1. **20.000 proyectos de la muestra no caben en una D1 Free.**

Entorno: macOS 27.2.1 arm64, Node 24.24.0 para Astro 7.5.3, Wrangler local y
Miniflare. Copia independiente, identidades sintéticas y HTTPS de loopback.
Respaldo previo `.git/recovery-6g-n_vpqqob/`: 305 archivos con SHA-256,
índice, estado Git y bundle verificado de `0050e47`. Se excluyeron archivos
protegidos y configuración privada. No se modificaron `AUTH_GATE`, el esquema,
las dependencias ni los servicios remotos.

## Resultados e incidencias corregidas

| Área | Evidencia |
|---|---|
| Diseño y navegación | 104 combinaciones de vista, tema y ancho en Chromium. Acceso, tarjetas, lista, filtros, compartir, WhatsApp, archivados, usuarios, alta, proyecto nuevo, edición y opciones. Claro y oscuro, de 320 a 1440 px; diálogos a 390 y 1440. Sin desbordamiento horizontal detectado. |
| Accesibilidad | 48 análisis con axe-core 4.7.0, sin infracciones automáticas detectadas. El análisis excluyó iframes. Revisión adicional de teclado, foco, Escape y contraste. No equivale a certificación WCAG. |
| Sesión y permisos | OAuth simulado: registro cerrado, Gmail autorizado, estado, PKCE, firma, audiencia, origen, vínculo y límites. Sesiones sin renovación, revocación, caducidad, cierre y fallos de cierre. Verificación de rol en servidor, autoría y protección del último administrador incluso en carrera. Cabeceras privadas, `no-store` y `noindex`. |
| Usuarios | Alta pendiente, filtro y búsqueda, nombre editable sin cambiar la identidad, roles, desactivación, reactivación, cierre de sesiones y restricciones de la propia cuenta. |
| Edición | Alta, guardado, formato, vista previa, borrador separado del contenido público y copia independiente. Con dos pestañas, la segunda recibió 409 y pudo guardar su propia copia. Al interrumpir la petición, el texto sobrevivió y se guardó tras reintentar. |
| Publicación | Primera publicación, cancelación y confirmación de actualización, URL y canonical estables. Archivar mantuvo el 200 público; retirar dio 404. Restaurar no republicó. Se conservaron cuatro archivos, orden, formato, portada manual y Bloom apagado. D1 verificó prioridad del borrador, descarte y reversión ante fallos. |
| Distribución | Enlace copiado de la publicación vigente, mensaje editable con acentos y caracteres reservados, URL de WhatsApp comprobada sin enviar. Core Image decodificó el PNG de 2430 × 2430 y coincidió con el enlace. |
| Experiencia pública | 4/4 de contenido, 9/9 propuestas contra Worker local, rutas de error, metadatos y recursos. 55/55 archivos de referencia idénticos por SHA-256. |

Dos ensayos encadenados alternaron Bloom en el mismo proyecto. El segundo
esperaba por error el valor inicial de fábrica. Se repitió el ciclo completo
en una D1 limpia y se verificó el valor retirado y restaurado.

Correcciones locales:

- El control de Bloom pasó de 32 × 19 a 36 × 24 px, con etiqueta de 36 px
  de alto y control nativo en colores forzados. Los bordes de campos pasan
  de 1,27:1 a 3,69:1 en claro y de 1,47:1 a 4,92:1 en oscuro sobre el fondo base.
  Los separadores conservan el estilo anterior.
- La lista multimedia recupera el foco al volver a dibujarse. La portada
  identifica el archivo y el estado de guardado se anuncia. Escape mantiene
  sincronizada la etiqueta de pantalla completa.
- Al caducar la sesión antes del primer guardado se podía perder la referencia
  al texto. Se añadió aviso previo y recuperación al volver a **Nuevo** con la
  misma cuenta y pestaña. Se probó adelantando el temporizador del navegador;
  la caducidad de servidor se probó por separado. Solo nombre y descripción,
  hasta una hora desde la última edición y con `sessionStorage` disponible.
  No recupera archivos locales, portada ni opciones sin guardar.
- El listado resuelve primero la portada explícita y, en su defecto, la
  primera foto disponible por posición. La página de 25 más una fila de
  paginación bajó de 754 a 156 lecturas con portada manual (−79 %) y de
  598 a 156 con automática (−74 %). Se validaron ambos resultados contra
  la portada pública. No hay una petición D1 por tarjeta.

## D1: mediciones locales

Dos conjuntos independientes, dos operadores, 10 % archivados, diez registros
de archivos, cuatro revisiones y ocho asociaciones por revisión y proyecto.
El segundo conjunto añade tres segmentos con formato, viñeta, portada manual
y Bloom por revisión. Tamaños decimales con índices, sin binarios. No representan
un máximo: textos, revisiones y actividad histórica pueden crecer.

| Proyectos | Sin opciones (MB) | Con opciones (MB) | Índices incluidos (MB, con opciones) | % de 500 MB |
|---:|---:|---:|---:|---:|
| 5.000 | 140,14 | 152,96 | 77,83 | 30,6 % |
| 10.000 | 281,36 | 306,56 | 156,33 | 61,3 % |
| 20.000 | 562,77 | 613,45 | 313,13 | 122,7 % |

Máximos de filas leídas/escritas y p95 en ms de **tiempo local transcurrido**
con opciones, 20 muestras por operación y escala. Incluye el proxy local;
hubo otras pruebas en paralelo. Las mediciones de consulta excluyen el resto
de la ruta, como sesión, responsables y SSR. Las de edición suman el lote.

| Operación | Lecturas 5k / 10k / 20k | Escrituras | p95 local 5k / 10k / 20k |
|---|---:|---:|---:|
| Propuesta pública | 20 / 20 / 20 | 0 | 7,0 / 8,5 / 5,1 |
| Recientes | 156 / 156 / 156 | 0 | 6,3 / 8,2 / 4,9 |
| Enlace completo | 6 / 6 / 6 | 0 | 5,5 / 8,0 / 5,6 |
| Nombre | 9.004 / 18.004 / 36.004 | 0 | 12,2 / 31,6 / 33,7 |
| Slug como texto | 9.004 / 18.004 / 36.004 | 0 | 13,5 / 25,3 / 38,4 |
| A–Z | 13.630 / 27.130 / 54.130 | 0 | 11,9 / 24,1 / 25,9 |
| Fecha de creación | 13.604 / 27.104 / 54.104 | 0 | 12,4 / 30,8 / 29,6 |
| Archivados | 1.604 / 3.104 / 6.104 | 0 | 11,1 / 10,8 / 11,8 |
| Filtro sin coincidencias | 9.001 / 18.001 / 36.001 | 0 | 8,1 / 26,2 / 20,5 |
| Crear sin medios | 23 / 23 / 23 | 16 | 57,9 / 32,8 / 33,2 |
| Guardar con ocho medios | 115 / 115 / 115 | 46 | 59,2 / 29,3 / 33,2 |
| Publicar borrador | 36 / 36 / 36 | 7 | 27,1 / 19,0 / 24,5 |
| Retirar y conservar | 121 / 121 / 121 | 47 | 33,2 / 27,9 / 37,0 |
| Archivar | 12 / 12 / 12 | 5 | 27,9 / 14,7 / 23,2 |
| Restaurar con publicación | 17 / 17 / 17 | 5 | 68,3 / 21,1 / 24,2 |

Los seis escenarios pasaron integridad, claves foráneas, edición concurrente
y equivalencia pública. La reconstrucción del esquema comprobó 11 tablas,
23 índices explícitos y 20 triggers. El emulador permite exceder el plan.

## Viabilidad Free y estimaciones

Referencias de [3D](PHASE_3D.md) y del [plan](IMPLEMENTATION_PLAN.md),
sin consultar servicios externos. Reconfirmar cuotas y consumo compartido
antes de lanzamiento.

- **D1 Free:** 500 MB por base, 5 GB agregados, cinco millones de filas
  leídas y 100.000 escritas al día. Los 5 GB no amplían una base individual.
  A unos 30,7 kB/proyecto, 40 altas mensuales desde cero representan unos
  147 MB en diez años, o 184 MB con 25 % extra. El cruce teórico ronda
  16.300 proyectos, o 13.000 con ese margen. Revisar a 400 MB reales o
  antes si aumentan las revisiones. No se propone particionar ahora.
- **Ejemplo diario a 10k**, no previsión: 1.000 visitas públicas, 50 páginas
  recientes, diez búsquedas por nombre, cinco A–Z, veinte guardados y dos
  publicaciones suman 345.862 lecturas (6,9 %) y 934 escrituras (0,93 %)
  de las operaciones medidas. Faltan autenticación, usuarios, aperturas de
  editor, medios, reintentos y otras aplicaciones. Solo 185 consultas A–Z
  ya superarían cinco millones de lecturas. Priorizar enlace completo cuando
  se conoce; revisar índices o estrategia de búsqueda únicamente con aprobación.
- **Workers Free:** 100.000 peticiones dinámicas/día, 10 ms CPU por petición
  y 128 MB como referencias. El ejemplo suma 1.087 acciones, no un recuento
  de invocaciones. No se midieron CPU, memoria del aislado ni cuotas remotas.
  El tiempo de D1 local no equivale a CPU. La [serie remota anterior](DECISION_1F_4E.md)
  registró callback habitual de 19 ms de mediana (5/5 sobre 10 ms), primer
  vínculo de 42 ms y logout de 14 ms de mediana. Es un riesgo real, no una
  medición de 6G. No certificar Free para producción hasta repetir las rutas.
- **Tamaño:** en compilación local, aproximadamente 453 kB gzip de módulos
  de servidor concatenados, 20 kB de JS y 12 kB de CSS en `_astro`. No son
  tamaño de despliegue ni descarga por página. El QR se importa bajo demanda
  (~7 kB gzip); el visor 3D y sus módulos se contabilizan aparte. Evaluar
  memoria, GPU y transferencia en móviles con archivos representativos.

## Mantenimiento y pendientes

- `npm ls --all --offline` correcto. En el lockfile, 76 nombres con varias
  versiones y tres transitivas obsoletas: `@esbuild-kit/core-utils` y
  `@esbuild-kit/esm-loader` vía Drizzle Kit, `node-domexception` vía Wrangler.
  Revisar al actualizar herramientas. La [auditoría de dependencias de la
  consolidación](PHASE_6_SECURITY.md) documenta los avisos y su revisión pendiente.
- Comparación de ventanas exactas de ocho líneas no vacías en `src`: sin
  duplicación entre archivos administrativos. Hay coincidencias públicas
  de portada, pie y 404. El editor y el servicio editorial concentran la
  complejidad; mantener sus pruebas de contrato antes de separar operaciones.
  La vista de usuarios carga el equipo completo: reevaluar si deja de ser pequeño.
- **Plataformas:** Chromium y WKWebView en macOS. WebKit cubrió guardar,
  publicar, compartir, renombrar, archivar y restaurar. Chromium cubrió
  además toque emulado a 375 px, colores forzados, movimiento reducido,
  Ctrl+S y foco. Pendientes Windows real con Edge/Chrome, alto contraste y
  NVDA; Safari con VoiceOver, Firefox, iPhone y Android físicos con teclado,
  portapapeles, descarga y lectura de QR, WhatsApp, vídeo, WebGL, Quick Look
  y Scene Viewer. Revisar subtítulos según audio, contraste sobre imágenes,
  lector de pantalla y navegación dentro del visor.
- **Infraestructura:** con autorización posterior, validar OAuth real,
  callbacks, cookies y revocación; medir p95/p99 en frío y caliente, memoria,
  errores y filas por ruta completa. Objetivos p95 CPU: público ≤5 ms,
  panel ≤7 ms y autenticación habitual ≤8 ms. Verificar recuperación remota
  y vistas previas sociales en un entorno autorizado.
- **Fase 7:** definir antes de implementar el ciclo de archivos privados y
  públicos, validación de objetos, copias independientes, límites, progreso,
  reintentos, cancelación y limpieza tras fallos. Hoy los archivos nuevos y
  sustituciones solo se previsualizan localmente y bloquean el guardado.
  No se inició R2.

## Reproducción en copia aislada

Usar Node 24 y dependencias instaladas. Ejecutar `npm run check` (incluye
TypeScript; 0 errores, 0 advertencias y cuatro avisos informativos), `npm run build`,
`npm run test:content`, `npm run test:db`, `npm run test:auth`. Con
`npm run fixtures` en 4319, ejecutar `node tests/scale/run.mjs` y
`node tests/scale/run.mjs --rich`. Generan `.wrangler/scale.json` y
`.wrangler/scale-rich.json`. Para `test:public`, preparar **solo una D1
local vacía** con las migraciones ya aprobadas y fixtures, e iniciar
`npm run preview` en 8787. Para revisión manual usar `npm run demo:panel`
y el [recorrido de 6F](PHASE_6F.md). Los ensayos de navegador fueron
locales y temporales; no forman parte de CI.
