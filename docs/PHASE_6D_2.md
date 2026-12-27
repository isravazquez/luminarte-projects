# 6D.2 · Revisión funcional local

Desde `luminarte-projects` con Node 24, ejecutar `npm run build` y `npm run demo:panel`.
El transporte de prueba escucha solo en loopback, con certificado autofirmado temporal
y proveedor de identidad simulado. Usar perfiles independientes para cada cuenta:

- Administrador: `https://127.0.0.1:4328/login`
- Empleado: `https://127.0.0.1:4328/login?employee=1`

La D1 de revisión persiste en `.wrangler/panel-6d2`, separada de la de desarrollo.
El arranque aplica las migraciones solo ahí y siembra cuando no hay usuarios.
Al reiniciar, entrar de nuevo con la misma identidad. No se necesita `db:migrate`.

1. Abrir Nuevo y volver: no aparece una tarjeta. Guardar con nombre y descripción
   formateada mediante el botón, Ctrl+S o Cmd+S. Reabrir desde el listado.
2. Modificar el texto y recargar. Aceptar la salida y elegir Recuperar o Descartar.
   La recuperación ofrece solo texto en la misma pestaña, usuario y proyecto
   durante una hora; no conserva archivos ni publica cambios.
3. Abrir la misma propuesta publicada en ambos perfiles. Guardar desde uno,
   comprobar que el enlace público conserva la propuesta anterior y guardar
   desde el otro. Elegir cargar la última versión o guardar una copia.
4. En la muestra Yoikami Sushi se pueden probar portada, Bloom, orden y video.
   Los archivos agregados o sustituidos desde el equipo son solo previsualizaciones:
   deben retirarse antes de guardar. Para cancelar una sustitución, recargar
   y recuperar el texto. Las copias multimedia solo resuelven recursos sintéticos
   del servidor local con identificadores y claves independientes. No hay copia física.

`0004_revision_options` añade una tabla y tres triggers, sin reescribir revisiones.
Una revisión sin opciones usa texto plano, portada automática y Bloom automático.
La API escribe las opciones y la proyección plana en el mismo lote que verifica
identidad, versiones y asociaciones. El lector público sigue leyendo texto plano.
Publicar desde el editor y las cargas a almacenamiento remoto quedan fuera de esta revisión.

Validación: `npm run check`, `npm run build`, `npm run test:content`,
`npm run test:db`, `npm run test:auth` y `npm run test:public` (con fixtures y
Worker locales aislados). Las pruebas de identidad y esquema crean bases desechables.
