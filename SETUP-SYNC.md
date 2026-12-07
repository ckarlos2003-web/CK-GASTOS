# Sincronización entre dispositivos (CK-GASTOS)

La nube ya está creada y conectada: **proyecto Supabase `ck-gastos`**, región
São Paulo, plan gratuito. No hay que crear nada más.

## Cómo activarla (solo una vez por dispositivo)

La sincronización es **interna**: no hay botón ni opción visible en la app.

1. Abre la app con **`#sync` al final de la dirección**, por ejemplo:
   `https://gastos-jet-two.vercel.app/#sync`
   (en PC también sirve **Ctrl + Alt + S**).
2. Escribe una **clave de sincronización** larga (mínimo 8 caracteres).
   - En el **primer** dispositivo: marca “Subir y reemplazar la nube” y pulsa
     **Activar sincronización**.
   - En el **celular** (y demás equipos): escribe **la misma clave**, deja la
     casilla **sin marcar** y pulsa **Activar**.
3. Listo: verás “Todo sincronizado” y la hora de la última sincronización.
   Cierra el panel con la **×**, con **Escape** o tocando fuera.

> Usa la misma clave en todos tus dispositivos y guárdala en un lugar seguro.
> Si la pierdes, los datos de la nube no se pueden descifrar (siempre queda la
> copia local de cada equipo).

## Qué hace

- Guarda una copia de tus datos **cifrada** (AES-GCM). En la base de datos solo
  se ve texto ilegible.
- Al cambiar algo, se sube solo y aparece en los otros equipos en segundos.
- Si estás escribiendo, los cambios de otro equipo se aplican al terminar,
  para no pisar lo que estás editando.
- Sin internet la app sigue funcionando con los datos locales.

## Botones

- **Subir ahora**: fuerza a enviar los datos de este dispositivo.
- **Bajar ahora**: fuerza a traer los datos de la nube.
- **Desconectar este dispositivo**: deja de sincronizar; no borra nada.

## Datos técnicos

- Tabla: `public.sync_rooms` (room, payload cifrado, updated_at).
- El “room” se deriva de la clave de sincronización (SHA-256); la clave de
  cifrado se deriva con PBKDF2 (150 000 iteraciones).
- La clave “anon” está en `sync-config.js`; es pública por diseño y solo
  permite lo que las políticas RLS autorizan.
- El SQL está en `SUPABASE-SYNC.sql` (ya ejecutado).

## Siguiente paso (opcional): login con Google

Para que varias personas entren con su correo, cada una con sus finanzas, y tú
como administrador veas quién entró y qué hizo, se cambia el esquema a cuentas:
`profiles`, `user_data`, `activity_log` y `alerts` con RLS por usuario. Ese es
el siguiente proyecto.
