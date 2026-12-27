# 6F · Administración local

Con Node 24 y las dependencias instaladas: `npm run build` y `npm run demo:panel`.
La base de revisión está en `.wrangler/panel-6f`. Es independiente de la D1
habitual y de las demos anteriores. No requiere una migración nueva.

- Administrador: `https://127.0.0.1:4328/login`
- Empleado: `https://127.0.0.1:4328/login?employee=1`

Usar perfiles distintos. El proveedor local simula solo estas dos identidades.
Se pueden autorizar otros Gmail ficticios y gestionar sus estados, sin enviar
invitaciones ni contactar con Google.

## Usuarios

En **Usuarios**, buscar por nombre o correo y filtrar por estado. En `⋯`:

- **Editar nombre** modifica únicamente el nombre interno y la marca de edición.
  Mantiene identidad, Gmail, rol, autoría y sesiones.
- **Cambiar rol** y **Desactivar usuario** invalidan las sesiones. No están
  disponibles para la propia cuenta. El último administrador activo con
  vínculo verificado está protegido también en D1.
- **Activar usuario** devuelve la cuenta a Activo si ya existe el vínculo, o
  a Pendiente si falta el primer acceso.
- **Cerrar sesiones** invalida todas las sesiones sin desactivar la cuenta.
  La siguiente petición comprueba el acceso; no hay sondeo.

## Proyectos

El menú `⋯` del listado y del editor ofrece las acciones aplicables. Para
comprobar la conservación, usar **Yoikami Sushi**, añadir texto con formato,
elegir la segunda fotografía, apagar Bloom, guardar y actualizar.

1. Archivar y comprobar que el enlace funciona y la propuesta sale de Proyectos.
2. En Archivados, despublicar. Comprobar que la URL devuelve 404.
3. Restaurar. El enlace sigue reservado, sin publicar. Abrir el borrador y
   comprobar modelo, dos fotos, vídeo, orden, portada, formato y Bloom.
4. Publicar y crear otro borrador distinto. Despublicar de nuevo. El borrador
   ya existente tiene prioridad, incluso si el proyecto estaba archivado.

Sin borrador activo, la despublicación conserva la revisión retirada como
borrador en el mismo lote. Si el proyecto está archivado, se espera a la
restauración para respetar la inmutabilidad. Solo se utiliza la revisión
indicada por el último evento de despublicación, nunca una versión arbitraria.
Las asociaciones reutilizan activos del mismo proyecto, sin cargas ni copias
físicas. Si falla la copia de las opciones, se revierte el lote.

Pruebas: `npm run check`, `npx --no-install tsc --noEmit`, `npm run build`,
`npm run test:content`, `npm run test:db`, `npm run test:auth` y `npm run test:public`
con el servidor de fixtures y Worker en local.
