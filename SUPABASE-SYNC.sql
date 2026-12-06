-- ============================================================
--  CK-GASTOS · Sincronización cifrada
--  Ejecuta este script completo en Supabase:
--  Dashboard > SQL Editor > New query > Run
-- ============================================================

create table if not exists public.sync_rooms (
  room        text primary key,
  payload     text not null,
  updated_at  timestamptz not null default now()
);

-- Mantiene updated_at al día en cada escritura.
create or replace function public.touch_sync_room()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_sync_room on public.sync_rooms;
create trigger trg_touch_sync_room
before update on public.sync_rooms
for each row execute function public.touch_sync_room();

-- Seguridad a nivel de fila (RLS).
alter table public.sync_rooms enable row level security;

drop policy if exists "sync_anon_select" on public.sync_rooms;
drop policy if exists "sync_anon_insert" on public.sync_rooms;
drop policy if exists "sync_anon_update" on public.sync_rooms;

-- La app usa la clave pública "anon". El contenido está cifrado
-- con la clave de sincronización del usuario, así que la base de
-- datos solo almacena texto ilegible.
create policy "sync_anon_select"
  on public.sync_rooms for select
  to anon
  using (true);

create policy "sync_anon_insert"
  on public.sync_rooms for insert
  to anon
  with check (true);

create policy "sync_anon_update"
  on public.sync_rooms for update
  to anon
  using (true)
  with check (true);

-- (Opcional) limpieza de salas sin actividad por más de 1 año:
-- delete from public.sync_rooms where updated_at < now() - interval '1 year';
