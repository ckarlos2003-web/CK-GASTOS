# Sincronización entre dispositivos (CK-GASTOS)

La app sigue funcionando sin internet y sin cuenta. La nube es **opcional**:
si no la configuras, todo se guarda solo en el dispositivo, como antes.

## Qué hace

- Guarda una copia de tus datos en Supabase (nube gratuita).
- Los datos viajan **cifrados** (AES-GCM) con tu “clave de sincronización”.
  En la base de datos solo se ve texto ilegible.
- Si cambias algo en la PC, se sube solo y aparece en el celular en segundos.
- Si estás escribiendo, los cambios de otro equipo se aplican al terminar,
  para no pisar lo que estás editando.

## Configuración (una sola vez, 5 minutos)

1. Crea una cuenta gratis en <https://supabase.com> y un proyecto nuevo.
2. En el proyecto, abre **SQL Editor → New query**, pega todo el contenido de
   `SUPABASE-SYNC.sql` y pulsa **Run**.
3. Ve a **Project Settings → API** y copia:
   - **Project URL** (ej. `https://abcd.supabase.co`)
   - **anon public** (la clave larga que empieza con `eyJ...`)
4. Abre la app y pulsa el botón **☁** (abajo a la derecha).
5. Pega la URL y la clave pública → **Guardar configuración**.
6. Escribe una **clave de sincronización** larga (mínimo 8 caracteres).
   - En el **primer** dispositivo: marca “Subir y reemplazar la nube” y activa.
   - En los **demás** dispositivos: deja la casilla sin marcar y activa.
     Así bajan los datos que ya tienes en la nube.
7. Usa la **misma clave** en todos tus dispositivos.

> Guarda la clave en un lugar seguro. Si la pierdes, los datos de la nube no
> se pueden descifrar (siempre queda la copia local de cada dispositivo).

## Botones

- **Subir ahora**: fuerza a enviar los datos de este dispositivo.
- **Bajar ahora**: fuerza a traer los datos de la nube.
- **Desconectar este dispositivo**: deja de sincronizar; no borra nada.

## Notas

- La clave “anon” es pública por diseño; solo permite leer/escribir las filas
  que las políticas del SQL autorizan. El contenido está cifrado.
- Para uso personal es suficiente. Si más adelante quieres **login con Google,
  varios usuarios y panel de administrador**, se cambia el esquema a cuentas
  (ver más abajo).

## Pendiente: login con Google + varios usuarios

Para que cada persona entre con su correo y tú puedas ver quién usó la app y
qué hizo, el siguiente paso es:

1. Activar **Google** como proveedor en Supabase (Authentication → Providers).
2. Crear tablas `profiles`, `user_data` y `activity_log` con RLS por usuario.
3. Marcar tu correo como `admin` para ver el resumen de todos.
4. Reemplazar la “clave de sincronización” por la sesión del usuario.

Eso requiere crear las credenciales de Google OAuth (Google Cloud) y el
proyecto de Supabase.
