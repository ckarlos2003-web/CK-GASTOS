# GASTOS

App de control de gastos (PWA) con login de Google y sincronización entre
dispositivos mediante Supabase.

## Diseño

- `ui-v2.css`: capa de diseño responsive que se carga después de los estilos
  de la app. Ordena el encabezado, las tarjetas, los formularios y los gráficos
  en PC, laptop, tablet, Android e iOS.
- `ui-v2.js`: en el celular convierte las tablas en tarjetas legibles usando el
  nombre de cada columna. Se actualiza solo cuando la app vuelve a dibujar.

Para cambiar el aspecto general (colores, radios, espacios) edita `ui-v2.css`.
