# 6C · Panel local

Desde `luminarte-projects`, con Node 24, OpenSSL o LibreSSL en el PATH, los
puertos 4327 y 4328 disponibles y las dependencias instaladas:

```sh
npm run build
npm run demo:panel
```

Abrir `https://127.0.0.1:4328/login` y pulsar **Continuar con Google**.
El acceso antiguo por HTTP en 4327 redirige al formulario HTTPS. Si quedó
abierto un formulario antiguo, recargar `/login` antes de enviarlo.
El certificado autofirmado solo cubre `127.0.0.1`, dura un día y se regenera
al reiniciar. El navegador puede mostrar un aviso de confianza. El servidor
no instala certificados ni cambia la confianza del sistema. Las preferencias
del navegador están asociadas al nuevo origen HTTPS.

Para cambiar de perfil, detener con Ctrl+C y ejecutar `npm run demo:panel -- --employee`.
Volver a `/login`. Cada arranque crea una D1 desechable con 32 proyectos activos
y uno archivado. El navegador conserva las preferencias de presentación.

`tests/panel/local.mjs` adapta el navegador de loopback al Worker compilado en
Miniflare. Cumple el paso de validación con un valor aleatorio de esa ejecución
y simula Google con el proveedor de las pruebas de identidad. No requiere `.dev.vars`
ni cuentas reales. Las claves de los ejemplos y el transporte de pruebas no se
incluyen en el Worker. Los enlaces copiados en esta prueba apuntan a loopback.

WebKit no devuelve la cookie `Secure` en HTTP sobre loopback. El POST sin
validación recibe 404 antes de llegar al proveedor simulado. En HTTPS se
espera `GET /login` (200), `POST /api/auth/sign-in/social` (303) y
`GET /admin/projects` (200). El servidor procesa el callback internamente.
El formulario es nativo y no requiere JavaScript. Un origen POST ajeno o
ausente recibe 403.

## Recorrido

- Comprobar las tarjetas iniciales, cambiar a lista y volver a cargar. Probar el
  tema, la barra plegada y la navegación móvil.
- Buscar `Mamba`, `mamba-33de0c8d` y el enlace copiado. El nombre corresponde al
  borrador si existe; la portada y el enlace corresponden a la publicación vigente.
  Los borradores sin publicación muestran una alternativa y carecen de enlace.
- Aplicar filtros de estado, responsable y modificación. Limpiar y probar las
  tres ordenaciones, Siguiente y Anterior. La cifra junto al título es por página.
- Abrir `/admin/projects?view=archived`: el administrador ve el archivo y el
  empleado recibe 403. Cerrar sesión y volver a `/admin/projects`.
- Las fichas son de consulta. La edición y gestión de usuarios quedan pendientes.

## Validación

`npm run check`, `npm run build`, `npm run test:content`, `npm run test:db`
y `npm run test:auth`. Este último prueba también SSR, permisos, paginación,
portadas, enlaces y caducidad. Las regresiones públicas siguen el job `projects`.
Con `npm run fixtures` activo, `node tests/scale/run.mjs` guarda planes y métricas
locales en `.wrangler/scale.json`.

Consulta de proyectos, 20 muestras por escala, sin escrituras. Lecturas máximas y
p95 local en milisegundos. Excluye la comprobación de identidad y la segunda
consulta fija del selector de responsables (id y nombre de usuarios no pendientes).

| Consulta | 5.000 | 10.000 | 20.000 |
| --- | ---: | ---: | ---: |
| Recientes, 25 + 1 | 156 / 4,71 | 156 / 4,80 | 156 / 5,26 |
| Enlace completo | 6 / 4,76 | 6 / 5,57 | 6 / 4,85 |
| Nombre | 9.004 / 11,02 | 18.004 / 17,65 | 36.004 / 34,37 |
| Slug como texto libre | 9.004 / 10,78 | 18.004 / 18,56 | 36.004 / 34,39 |
| Nombre A-Z | 13.630 / 9,78 | 27.130 / 15,57 | 54.130 / 24,94 |

`projects_recent` permite detener la lectura al completar la página. Las revisiones
usan `revision_draft` y `revision_published`; la portada utiliza `revision_order`.
La búsqueda libre incluye subcadenas de nombre y slug y se ejecuta al enviar,
sin consultas por pulsación. El orden A-Z usa `NOCASE` de SQLite, sin colación
española completa. Revisar estos recorridos antes de escalar: el conjunto sintético
de 20.000 ya ocupa 562.769.920 bytes, por encima del límite de 500 MB de D1 Free.
Los tiempos de Miniflare no representan CPU de Workers.
