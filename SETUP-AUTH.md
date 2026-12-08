# CK-GASTOS · Cuentas con Google y datos por usuario

Guía de lo que ya quedó configurado y cómo funciona.

---

## 1. Qué hace ahora la app

- **Entrar con Google.** Al abrir la app aparece una pantalla con “Continuar con Google”.
  Sin iniciar sesión no se ven los datos.
  La sesión dura mientras el navegador esté abierto: si cierras el navegador o la app,
  al volver a entrar se pide la cuenta otra vez. Recargar la página no la pide.
- **Cada usuario tiene sus propios datos.** Todo se guarda en Supabase en la tabla
  `user_data`, protegida con RLS: nadie puede leer los datos de otra persona.
- **Sincronización automática.** Los cambios que haces en la PC suben solos y se bajan
  solos en el celular (o al revés). No hay botones ni paneles de sincronización.
- **Historial de actividad.** Se registran los accesos, la vinculación de un dispositivo
  nuevo y los cambios de datos.
- **Administrador.** La cuenta `ckarlos2003@gmail.com` es la única con rol `admin`.
  En el menú de su cuenta aparece “Panel de administración” (`admin.html`), donde ve:
  - cuántos usuarios hay y quiénes son,
  - los equipos conectados (PC, laptop, tablet, Android, iPhone/iPad) y su última conexión,
  - cuándo entraron por última vez,
  - qué hicieron (entró, vinculó dispositivo, actualizó datos y con qué montos).

Los demás usuarios **no** ven ese panel ni los datos de nadie más.

---

## 2. Configuración hecha (para referencia)

### Google Cloud

- Proyecto: `grounded-tine-284522` (My First Project).
- Cliente OAuth: **CK Gastos Web** (tipo *Aplicación web*).
- Orígenes autorizados de JavaScript:
  - `https://gastos-jet-two.vercel.app`
  - `http://localhost:8899`
- URI de redireccionamiento autorizado:
  - `https://nohfnphrwhsifknxxdbc.supabase.co/auth/v1/callback`
- Pantalla de consentimiento: tipo **Externo**, estado **Prueba**.
  Usuario de prueba: `ckarlos2003@gmail.com`.

> Mientras la app esté en “Prueba”, solo los correos de la lista de usuarios de prueba
> pueden entrar. Para que entre cualquier persona hay que publicar la app (Google puede
> pedir verificación).

### Supabase

- Proyecto: `ck-gastos` (`nohfnphrwhsifknxxdbc`).
- Proveedor **Google**: habilitado con el Client ID y el Client Secret.
- **Site URL:** `https://gastos-jet-two.vercel.app`
- **URLs de redireccionamiento permitidas:**
  - `https://gastos-jet-two.vercel.app/**`
  - `http://localhost:8899/**`

### Base de datos

Ejecutado con `SUPABASE-AUTH.sql`:

| Tabla | Para qué |
|---|---|
| `profiles` | Correo, nombre, foto y rol (`user` / `admin`) de cada usuario. |
| `user_data` | Todos los datos de la app de cada usuario, en un solo JSON. |
| `devices` | Equipos que abrieron la app (PC, laptop, tablet, celular) y su última conexión. |
| `activity_log` | Historial de accesos y cambios. |
| `alerts` | Avisos (preparada para la siguiente etapa). |

- El perfil se crea solo la primera vez que alguien entra con Google (trigger
  `on_auth_user_created`).
- El correo `ckarlos2003@gmail.com` recibe el rol `admin` automáticamente.

---

## 3. Archivos de la app

| Archivo | Función |
|---|---|
| `index.html` | La app. Al final carga `sync-config.js` y `auth.js`. |
| `auth.js` | Login con Google, sesión, sincronización y menú de cuenta. |
| `admin.html` | Panel del administrador. |
| `sync-config.js` | URL del proyecto Supabase y clave `anon` (pública). |
| `SUPABASE-AUTH.sql` | Script de base de datos (ya ejecutado). |

---

## 4. Cómo probar

1. **PC:** abre `https://gastos-jet-two.vercel.app`, entra con `ckarlos2003@gmail.com`.
2. **Celular:** abre la misma dirección, entra con la misma cuenta.
   Debe aparecer la misma información; si ya había datos locales en el celular con otra
   cuenta, se limpian y se bajan los de la nube.
3. **Prueba de ida y vuelta:** cambia un gasto en la PC, espera unos segundos, recarga
   en el celular y verifica que aparezca.
4. **Administrador:** en la PC entra a `https://gastos-jet-two.vercel.app/admin.html`.

---

## 5. Cosas a tener en cuenta

- La clave `anon` de `sync-config.js` es pública por diseño; quien protege los datos es
  RLS en Supabase.
- No subas el Client Secret ni la contraseña de la base de datos al repositorio.
- Si agregas más usuarios de prueba en Google, solo esos correos podrán entrar mientras
  la app siga en modo “Prueba”.
- Los avisos (tarjetas, compras, préstamos) usan la tabla `alerts` y quedan para la
  siguiente etapa.
