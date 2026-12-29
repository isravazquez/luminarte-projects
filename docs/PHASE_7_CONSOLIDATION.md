# Consolidación 7A–7G · 28 de diciembre de 2026

Base `f445556` en `refactor/cloudflare`. Punto de recuperación local
`.git/recovery-7ag-78nbajl1/`: bundle completo verificado, índice, estado y
352 archivos cotejados por SHA-256. Sin incluir los dos archivos protegidos.

## Alcance aprobado

Se mantienen las 18 decisiones de 7A: almacenamiento privado, originales sin
conversión, deduplicación por proyecto, copias físicas independientes,
históricos sin caducidad, permisos por revisión y validación conservadora.
La consolidación reúne:

- [7B](PHASE_7B.md): migración 0005, asociación GLB–USDZ, reservas y exclusión.
- [7C](PHASE_7C.md): PUT, multipart, progreso y reanudación.
- [7D](PHASE_7D.md): inspección estructural y SHA-256 en promoción.
- [7E](PHASE_7E.md): integración en el editor y recuperación de conflictos.
- [7F](PHASE_7F.md): entrega autorizada por D1, GET, HEAD y Range sin caché.
- [7G](PHASE_7G.md): conciliación incremental, simulación predeterminada y
  cuarentena mínima de **604.800 segundos**, reiniciada tras una nueva referencia.

No hay ejecución automática en Cloudflare. El temporizador de demostración
es local y optativo; la aplicación requiere `--apply`. No usarlo con datos reales.

## Restricciones provisionales y validaciones pendientes

- **USDC**: el verificador admite solo el perfil USDA acotado de 7D. Rechaza
  capas binarias USDC, incluso válidas, también si la extensión es `.usd`.
  La extensión USDZ no demuestra compatibilidad. Conservar GLB como principal.
- **HEVC/H.265**: los MP4 admitidos requieren AVC/H.264 compatible (`avc1`
  o `avc3`). Se rechazan `hvc1` y `hev1`; un MP4 de iPhone puede no ser
  admisible. La prueba de etiquetas de códec no reemplaza el corpus real.
  No se transcodifica ni se ha descartado soporte futuro.
- **7H requiere autorización aparte**: interoperabilidad S3 y binding R2,
  firmas, CORS, cabeceras y tamaños, multipart, reintentos, checksums,
  política de aborto para multipart sin ID persistido y protección frente
  a escritores externos (DELETE del binding no es condicional). Sin activar
  recursos, cron, despliegues ni migraciones remotas en esta consolidación.
- Pendientes: CPU, memoria, cuotas y costes reales de Workers, D1 y R2;
  recuperación remota y límites de Time Travel (no recupera los binarios);
  revisión independiente de programación y acceso, OAuth real, dispositivos
  físicos, Quick Look, Scene Viewer, Windows y memoria móvil. Antes de cargas
  reales y nuevamente antes de producción, revisar seguridad. En 7J probar
  originales de LuminArte según el [plan](IMPLEMENTATION_PLAN.md).

## Comprobaciones y presupuesto de CI

Instalación limpia con Node 24 y `npm ci` en copia aislada, ocho distribuciones
3D verificadas. Dos auditorías del paquete principal (`npm audit --json` y
`--omit=dev`) y auditoría del prototipo: mismos diez paquetes afectados que
en [Fase 6](PHASE_6_SECURITY.md), dos altos y ocho moderados, sin críticos.
Sin cambios de dependencias o lockfiles ni correcciones automáticas. Se
mantiene el riesgo residual temporal; el flujo de subida no admite SVG ni
invoca el optimizador SVG para archivos del usuario.

`cloudflare-ci.yml` conserva permisos de lectura y usa servicios simulados.
El job `projects` ejecuta compilación, editor aislado, contratos de contenido,
migraciones, identidad, entrega, transferencias, integridad y conciliación.
Incluye pruebas de tamaño máximo en workerd, Chrome con Playwright ya fijado
en el prototipo y regresión de nueve propuestas desde D1/R2 simulados.
La revisión de reproducción y búsqueda con MP4 sintético generado por FFmpeg
se realiza localmente con `tests/delivery-browser.mjs`, no en el runner.

Referencia previa: 8 min 15 s en `projects`, incluidos 6 min 57 s de escala.
Los lotes multimedia locales de servidor añadieron aproximadamente 77 s
en una ejecución concurrente, sin contar Chrome. La matriz independiente
tras `projects` separa GLB y GLB+USDZ, cada uno con texto plano y enriquecido
a 5.000, 10.000 y 20.000 proyectos. Se mantiene un máximo de 20 min por job;
pasos multimedia de 5, 8 y 5 min, sujetos al máximo del job. Camino crítico
configurado de hasta 40 min sin colas si ambas variantes disponen de runner
en paralelo. No es una garantía de duración ni una medida de CPU facturada.
