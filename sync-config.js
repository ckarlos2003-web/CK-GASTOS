/* ------------------------------------------------------------------
   Configuración de la nube (Supabase)
   ------------------------------------------------------------------
   1. Crea un proyecto gratis en https://supabase.com
   2. En "Project Settings > API" copia:
        - Project URL      -> url
        - anon public key  -> anonKey
   3. Pega los valores abajo.
   4. Ejecuta el SQL de SUPABASE-SYNC.sql en el "SQL Editor".

   La clave "anon" es pública por diseño: solo permite leer/escribir
   las filas que las políticas RLS autoricen. Tus montos viajan
   cifrados con tu clave de sincronización, así que la base de datos
   solo guarda texto ilegible.
------------------------------------------------------------------ */
window.SYNC_CONFIG = {
  url: "",
  anonKey: ""
};
