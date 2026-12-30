# 7H.5 · Integración de R2 privado

El operador confirmó `luminarte-projects-media`, Standard, ubicación automática
en Western North America, acceso público desactivado, 0 B y sin binding al Worker.
La transferencia experimental queda cancelada. Los originales de
`tests/fixtures/baseline/` siguen como referencias locales de pruebas.

El operador confirmó la política CORS, la credencial de objetos restringida
y los dos secretos del entorno. No repetir el alta. La API administrativa
del despliegue no necesita acceso a otros buckets.

## Configuración vigente

1. Confirmar que el bucket sigue sin objetos, `r2.dev` ni dominios públicos.
   Para SigV4 usar [Object Read & Write](https://developers.cloudflare.com/r2/api/tokens/)
   limitado **exclusivamente** a `luminarte-projects-media`. En el entorno
   `cloudflare-validation`, guardar las dos partes de esa credencial como
   `MEDIA_ACCESS_ID` y `MEDIA_ACCESS_SECRET`. Nunca el token administrativo.
   [Editor del Worker](https://developers.cloudflare.com/workers/authorization/workers/#bindings)
   basta para asociar R2 y D1; no ampliar el token de publicación para gestionar R2.
2. Mantener la [política CORS](../validation/cors.json):
   origen exacto del Worker, `PUT`, cabeceras `Content-Type` e `If-None-Match`,
   exposición de `ETag` y 600 segundos. En el panel, usar los campos equivalentes
   del [formato de la consola](https://developers.cloudflare.com/r2/buckets/cors/).
   El archivo `rules` es para Wrangler: `wrangler r2 bucket cors set luminarte-projects-media --file validation/cors.json`
   si el operador ya dispone de permisos. Aplicar por una sola vía.
3. Seguir [7H.4](PHASE_7H_4.md). Incorporar `MEDIA_BUCKET` al Worker existente
   junto con `DB` en la publicación integrada. No hay versión intermedia.

## Validación posterior

Comprobar primero OAuth, panel vacío y ausencia de acceso anónimo a medios
privados. Con autorización para pruebas sintéticas, verificar CORS y SigV4,
PUT por debajo de 32 MiB y multipart desde 32 MiB con partes de 8 MiB,
reanudación, checksum nativo, GET/HEAD/Range, `no-store` y revocación por D1.
Medir el consumo real en Free por separado de workerd local. Revisar seguridad
antes de cargas reales y de producción. Mantener las restricciones USDC/HEVC.

Conciliación en simulación por defecto; proteger referencias y operaciones
vigentes y exigir al menos 604 800 segundos de cuarentena, doble comprobación
y exclusión concurrente. Una restauración de D1 no restaura R2.
