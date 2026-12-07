-- ============================================================
--  CK-GASTOS · Cuentas, datos por usuario e historial
--  Ejecutar una vez en Supabase (SQL Editor o psql).
--  Requiere que el login con Google ya esté configurado en Auth.
-- ============================================================

-- 1) Perfiles -------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- ¿El usuario actual es administrador?
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());

-- Sin políticas de INSERT/UPDATE/DELETE: los perfiles solo los crea el
-- trigger de abajo y el rol solo se cambia desde el SQL Editor.

grant select on public.profiles to authenticated;

-- Crear perfil automáticamente al entrar por primera vez.
-- El correo administrador recibe el rol 'admin'.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url',
    case when lower(new.email) = lower('ckarlos2003@gmail.com') then 'admin' else 'user' end
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_new_user();

-- 2) Datos de la app por usuario ------------------------------
create table if not exists public.user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_data enable row level security;

drop policy if exists "user_data_own" on public.user_data;
create policy "user_data_own"
  on public.user_data for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "user_data_admin_read" on public.user_data;
create policy "user_data_admin_read"
  on public.user_data for select to authenticated
  using (public.is_admin());

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists user_data_touch on public.user_data;
create trigger user_data_touch
  before update on public.user_data
  for each row execute function public.touch_updated_at();

grant select, insert, update, delete on public.user_data to authenticated;

-- 3) Historial de actividad -----------------------------------
create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

alter table public.activity_log enable row level security;

drop policy if exists "activity_insert_own" on public.activity_log;
create policy "activity_insert_own"
  on public.activity_log for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "activity_select_own_or_admin" on public.activity_log;
create policy "activity_select_own_or_admin"
  on public.activity_log for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

grant select, insert on public.activity_log to authenticated;
grant usage, select on sequence public.activity_log_id_seq to authenticated;

create index if not exists activity_log_created_idx
  on public.activity_log (created_at desc);
create index if not exists activity_log_user_idx
  on public.activity_log (user_id, created_at desc);

-- 4) Avisos (para la siguiente etapa) -------------------------
create table if not exists public.alerts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  data jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.alerts enable row level security;

drop policy if exists "alerts_own" on public.alerts;
create policy "alerts_own"
  on public.alerts for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "alerts_admin_read" on public.alerts;
create policy "alerts_admin_read"
  on public.alerts for select to authenticated
  using (public.is_admin());

grant select, insert, update, delete on public.alerts to authenticated;
grant usage, select on sequence public.alerts_id_seq to authenticated;

-- 5) Asegurar el rol del administrador -----------------------
insert into public.profiles (id, email, full_name, role)
select id, email, coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name'), 'admin'
from auth.users
where lower(email) = lower('ckarlos2003@gmail.com')
on conflict (id) do update set role = 'admin', email = excluded.email;

-- 6) Limpieza opcional de la tabla de sincronización anterior
--    (se deja por si quieres conservar la copia cifrada).
-- drop table if exists public.sync_rooms;
