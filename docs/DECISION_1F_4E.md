# Luminarte Projects · Decisión tras 1F.4C y 1F.4E-A/B

24 de diciembre de 2026 · [Plan general y dependencias](IMPLEMENTATION_PLAN.md)

**Autenticación funcionalmente validada. Viabilidad definitiva de Workers Free
pendiente.** Se acepta el riesgo durante la experimentación. Se mantienen Free,
Google OAuth/OIDC, Better Auth Minimal, Drizzle y D1. V0 sigue desplegada.
V2 se conserva como candidata local sin integrar. Se descartan V1 y V3 (esta
última no se construyó). Se suspenden nuevas optimizaciones de autenticación,
incluidas caché JWKS y reutilización global. Access y Paid quedan aplazados.
Esta decisión no autoriza producción, cambios remotos ni suscripciones.

## Evidencia y límites

- Referencia `338cd4b67943bf8854bea27b5e7f75a27eaa4edf`, Worker experimental
  `b8eddd2e-49a4-42cf-8936-01ad0dcb0353`. [Migración 0003](https://github.com/isravazquez/luminarte-projects/actions/runs/51602589293),
  [publicación](https://github.com/isravazquez/luminarte-projects/actions/runs/51603926393)
  y [verificación del alta pendiente](https://github.com/isravazquez/luminarte-projects/actions/runs/51608725795).
  La excepción de [Time Travel](PHASE_1F_4C_D.md) no sustituye el respaldo SQL en producción.
- Primer acceso real más cinco ciclos con una cuenta preautorizada. Mismo UUID,
  vínculo Google por `sub`, rol `admin`, transición `pending` → `active`,
  correo verificado, sesión persistente y acceso administrativo. Tras logout:
  401 con la puerta reabierta; al cierre, un usuario, una cuenta y cero sesiones.
  Sin contraseña ni tokens Google persistentes y sin datos sensibles visibles
  en las invocaciones revisadas. No acredita gestión multiusuario ni recuperación
  administrativa completa.
- Workers Logs, valores en ms. Muestras de OAuth transcritas por el operador;
  se separan los primeros usos y se omiten datos ausentes. No atribuir los picos
  a arranques en frío sin evidencia del runtime.

| Ruta o etapa | n | CPU mediana (mín.–máx.) | Wall mediana | CPU >10 ms |
|---|---:|---:|---:|---:|
| Inicio Google | 5 | 10 (9–18) | 107 | 1/5 |
| Callback vinculado | 5 | 19 (18–35) | 312 | 5/5 |
| Sesión | 5 | 5 (4–7) | 37 | 0/5 |
| Protegida | 5 | 5 (4–8) | 37 | 0/5 |
| Administración | 5 | 5 (4–7) | 39 | 0/5 |
| Logout | 4 | 14 (10–14) | 157,5 | 3/4 |
| SSR alternado, dos ejemplos, DFW | 10 | 4 (3–17) | 17,5 | 1/10 |

Primer vínculo 42/431 ms CPU/Wall, primer logout 50/292 y primer acceso
administrativo 17/81. No se comunicaron fallos 1102 ni `exceededCpu` en la serie.
La CPU total de inicio + callback recurrente fue 27–53 ms frente a 102–183 ms
en el login correcto por contraseña. El límite se aplica **por petición**.
El Wall Time y los 80 ms de Startup Time del despliegue no son CPU por petición.

[Perfilado A](PHASE_1F_4E_A.md) y [comparación B](PHASE_1F_4E_B.md): 75 muestras
locales por operación y variante en la serie definitiva. V1 ahorró 3,50 % de
CPU mediana en callback, sin consistencia entre series. V2 redujo el logout
de 5,02 a 3,55 ms en mediana (29,17 %) y de 8,44 a 6,65 ms en P95 (21,20 %).
Pasó las pruebas de revocación, incluidos fallos de borrado. Su eliminación
directa no ejecuta hooks del adaptador ni gestiona almacenes secundarios.
No se ha medido V2 en Cloudflare. Las muestras remotas no permiten certificar
P95/P99 ni el comportamiento con carga, propuestas complejas o dispositivos reales.

## Cuándo reconsiderar Workers Paid

1. **Investigar desde el primer incidente.** Ante error 1102, `exceededCpu`,
   `exceededMemory` o interrupción de un flujo crítico, registrar hora UTC,
   versión, ruta sin query, método, estado, Ray ID, CPU, Wall y `outcome`.
   Correlacionar con Workers Logs y Metrics → Errors by outcome. No registrar
   credenciales, cabeceras, cookies, datos de cuenta ni parámetros OAuth.
2. **Determinar la causa.** Un 1102 indica agotamiento de recursos; comprobar
   `outcome` antes de atribuirlo a CPU. Separar memoria, cuota diaria (1027),
   rate limit (429), latencia de Google y fallos D1. Si falla una escritura,
   consultar el estado antes de reintentar; nunca asumir que una sesión quedó
   revocada o que una publicación se completó. No restaurar automáticamente.
3. **Reabrir la decisión de coste** si `exceededCpu` se reproduce con uso
   legítimo, se repiten 1102 atribuibles a CPU o un solo incidente confirmado
   bloquea acceso, revocación, publicación o lectura pública sin recuperación
   segura. Comparar impacto, frecuencia, coste de mantenimiento y precio vigente
   de Paid. Una medición >10 ms con `outcome: ok` es riesgo, no prueba de fallo
   ni autorización de compra. Ningún cambio de plan es automático.
4. **Antes del lanzamiento**, revisar con carga representativa los límites
   [oficiales](https://developers.cloudflare.com/workers/platform/limits/),
   errores, cuotas y objetivos P95 del plan (público ≤5, panel ≤7, autenticación
   ≤8 ms). Documentar una decisión explícita sobre el riesgo residual.

## Roadmap recuperado

Referencia histórica. Para la arquitectura, recuperación y secuencia vigentes
consultar el [plan actualizado](IMPLEMENTATION_PLAN.md) y [7H.4 · D1 única](PHASE_7H_4.md).

| Entrega | Avance y siguiente resultado comprobable |
|---|---|
| E1 · 0–1 | Línea base, PoC Astro/Workers, D1/Drizzle, escala local, multimedia emulada, visor y OAuth validados en el alcance probado. Pendientes: R2 real, AR física, carga representativa y recuperación completa. |
| E2 · 2–3 | **Siguiente propuesta.** Llevar la combinación Astro/Workers validada a la aplicación principal en `refactor/cloudflare`; después definir el esquema definitivo de proyectos, revisiones, recursos, autoría e índices. Probar localmente desde una base vacía sin reutilizar a ciegas el historial experimental. |
| E3 · 4–6 | Integrar identidad y lectura publicada desde D1 sin Strapi. Retomar 1F.4D: roles, revocación, transferencia con historial y protección atómica del último admin activo vinculado. Panel de búsqueda, paginación, creación, edición y vista previa privada. |
| E4 · 7–8 | Cargas directas y validación de medios, aislamiento de borradores, publicación y cambios de revisión, despublicación y archivo. R2 remoto solo con aprobación. |
| E5 · 9–10 | Verificar visor, Bloom, AR Android/iOS, enlaces, metadatos, seguridad y presupuestos reales de CPU. |
| E6 · 11–12 | Respaldos SQL y medios en Synology, restauración aislada demostrada, prueba integral, producción y reversión. Retirar Strapi/VPS y recursos temporales solo tras validar la transición. |

**Primer hito funcional propuesto:** desde el panel local, crear y editar un
borrador con medios de prueba, previsualizarlo como usuario autorizado y
comprobar que `/preview/{slug}` sigue sirviendo solo la versión publicada.
No depende de habilitar R2 remoto. Antes de actualizar el Worker existente
hará falta un flujo que preserve el administrador activo: el despliegue
inicial exige identidades vacías y el contrato anterior de 11 rutas.
