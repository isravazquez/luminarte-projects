# 6E · Publicación y distribución local

Con Node 24 y las dependencias instaladas, ejecutar `npm run build` y
`npm run demo:panel`. Miniflare usa `.wrangler/panel-6e` y un certificado
autofirmado en loopback. No se requiere una migración nueva.

- Administrador: `https://127.0.0.1:4328/login`
- Empleado: `https://127.0.0.1:4328/login?employee=1` (usar otro perfil).

## Recorrido

1. Crear una propuesta con formato. Guardar y publicar. La primera publicación
   es directa. Copiar el enlace y abrirlo en otra pestaña.
2. Cambiar el nombre y guardar. Verificar que el enlace, la página pública y
   el nombre en Compartir siguen correspondiendo a la publicación anterior.
3. Cancelar la actualización y después confirmarla. Recargar el mismo enlace.
   Para probar portada y Bloom, utilizar Yoikami Sushi.
4. Abrir el mismo borrador desde ambos perfiles; guardar en uno e intentar
   publicar la versión obsoleta en el otro. Se debe ofrecer resolver el conflicto.
5. Desde el listado o el editor, abrir Compartir. Editar el mensaje y comprobar
   el enlace de WhatsApp sin enviarlo. Descargar el PNG y leer su contenido.

El comando de publicación solo lleva identificadores y versiones. El lote
verifica permisos y estado, retira la publicación anterior, activa el borrador
guardado y comprueba el resultado antes de confirmar. Los archivos locales
no se pueden publicar. El lector público une las opciones por revisión vigente
y vuelve al texto plano si falta el formato o no coincide con la proyección.

Compartir consulta el nombre vigente al abrirse, sin sondeo. `wa.me` recibe el
texto únicamente cuando se elige abrir WhatsApp. El enlace usa el origen de
la aplicación y `/preview/<slug>`; en esta demo apunta al propio equipo.

`qrcode-generator` 2.0.4 (MIT, sin dependencias transitivas) aporta la matriz
QR con corrección Q. Se importa al descargar y el navegador pinta el PNG sin
servicios externos, con módulos enteros, cuatro módulos de margen blanco y
un mínimo de 2400 píxeles por lado.

Validación automatizada: `npm run check`, `npm run build`, `npm run test:content`,
`npm run test:db`, `npm run test:auth` y `npm run test:public` con fixtures aislados.
La comprobación funcional local cubrió Chromium, WKWebView y la lectura del
PNG con Core Image de macOS. No se enviaron mensajes.
