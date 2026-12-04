-- ============================================================
-- Расписание КИТИС — начальная схема
-- Выполните этот файл в Supabase → SQL Editor → New query → Run
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- groups
-- ------------------------------------------------------------
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  external_id text,
  created_at  timestamptz not null default now()
);

-- Для баз, созданных до появления external_id.
alter table public.groups add column if not exists external_id text;

-- external_id — идентификатор группы на исходном сайте (например, cg67).
-- Индекс НЕ частичный: PostgREST upsert с onConflict: "external_id"
-- должен уметь найти ограничение. NULL-значения в Postgres уникальны не считаются.
-- drop нужен, если вы уже запускали старую версию миграции с partial index.
drop index if exists public.groups_external_id_key;
create unique index groups_external_id_key
  on public.groups (external_id);

-- ------------------------------------------------------------
-- lessons
-- ------------------------------------------------------------
create table if not exists public.lessons (
  id            uuid primary key default gen_random_uuid(),
  group_id      uuid not null references public.groups(id) on delete cascade,
  date          date not null,
  start_time    time not null,
  end_time      time not null,
  subject       text not null,
  teacher       text,
  room          text,
  lesson_type   text not null default 'other'
                check (lesson_type in ('lecture', 'seminar', 'lab', 'exam', 'other')),
  subgroup      text check (subgroup in ('all', '1', '2')) default 'all',
  external_hash text not null unique,
  updated_at    timestamptz not null default now(),

  -- Добавлено для ручных правок из админки:
  -- is_manual = true  → пару создал/изменил администратор, синк её не трогает
  -- is_hidden = true  → администратор «удалил» синхронизированную пару
  is_manual     boolean not null default false,
  is_hidden     boolean not null default false
);

-- Для баз, созданных до появления ручных правок.
alter table public.lessons add column if not exists is_manual boolean not null default false;
alter table public.lessons add column if not exists is_hidden boolean not null default false;

create index if not exists lessons_group_date_idx
  on public.lessons (group_id, date, start_time);

create index if not exists lessons_date_idx
  on public.lessons (date);

create index if not exists lessons_manual_slot_idx
  on public.lessons (group_id, date, start_time)
  where is_manual = true;

-- ------------------------------------------------------------
-- sync_log
-- ------------------------------------------------------------
create table if not exists public.sync_log (
  id               bigserial primary key,
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  status           text not null check (status in ('running', 'ok', 'error')),
  message          text,
  lessons_upserted integer not null default 0
);

create index if not exists sync_log_started_at_idx
  on public.sync_log (started_at desc);

-- ------------------------------------------------------------
-- updated_at для lessons
-- ------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists lessons_set_updated_at on public.lessons;
create trigger lessons_set_updated_at
  before update on public.lessons
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
alter table public.groups   enable row level security;
alter table public.lessons  enable row level security;
alter table public.sync_log enable row level security;

-- Чтение — всем (anon), запись — только service_role (обходит RLS).
drop policy if exists "groups_select_public" on public.groups;
create policy "groups_select_public"
  on public.groups for select
  to anon, authenticated
  using (true);

drop policy if exists "lessons_select_public" on public.lessons;
create policy "lessons_select_public"
  on public.lessons for select
  to anon, authenticated
  using (true);

-- Лог синка нужен настройкам, чтобы показать дату обновления.
drop policy if exists "sync_log_select_public" on public.sync_log;
create policy "sync_log_select_public"
  on public.sync_log for select
  to anon, authenticated
  using (true);

-- Явные гранты (в Supabase они обычно уже есть, но пусть будут).
grant usage on schema public to anon, authenticated, service_role;
grant select on public.groups, public.lessons, public.sync_log to anon, authenticated;
grant all on public.groups, public.lessons, public.sync_log to service_role;
grant usage, select on sequence public.sync_log_id_seq to service_role;

-- ------------------------------------------------------------
-- Готово. Проверка:
-- select * from public.groups order by name;
-- select * from public.lessons order by date, start_time limit 20;
-- select * from public.sync_log order by started_at desc limit 5;
-- ------------------------------------------------------------
