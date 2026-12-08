-- ============================================================
--  CK-GASTOS · Equipos conectados
--  Ejecutar una vez en Supabase (SQL Editor o psql).
--  Debe ejecutarse después de SUPABASE-AUTH.sql.
-- ============================================================

create table if not exists public.devices (
  id text primary key,                       -- id generado en el dispositivo
  user_id uuid not null references auth.users(id) on delete cascade,
  name text,                                 -- ej. "Chrome en Android"
  platform text,                             -- Android, iOS, iPadOS, Windows, macOS, Linux
  kind text,                                 -- celular, tablet, laptop, pc
  browser text,
  ua text,
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.devices enable row level security;

-- Cada persona ve y actualiza solo sus equipos.
drop policy if exists "devices_own" on public.devices;
create policy "devices_own"
  on public.devices for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- El administrador puede ver los equipos de todos.
drop policy if exists "devices_admin_read" on public.devices;
create policy "devices_admin_read"
  on public.devices for select to authenticated
  using (public.is_admin());

grant select, insert, update, delete on public.devices to authenticated;

create index if not exists devices_user_idx on public.devices (user_id, last_seen desc);
