-- Super Lotto · Supabase schema
-- 在 Supabase SQL Editor 里执行；可重复执行。
-- 说明：账号使用邮箱 + 密码；邮箱验证码和重置密码由 Supabase Auth 发送。

-- ---------------------------------------------------------------------------
-- 1. 用户资料：和 auth.users 一一对应
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  phone text unique,
  nickname text,
  avatar_url text,
  created_at timestamptz not null default now()
);

-- 兼容之前已经建好的旧表
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists nickname text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles alter column phone drop not null;

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
on public.profiles
for select
using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
on public.profiles
for insert
with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
on public.profiles
for update
using (auth.uid() = id)
with check (auth.uid() = id);

create unique index if not exists profiles_email_key
on public.profiles (lower(email))
where email is not null;

grant select, insert, update on public.profiles to authenticated;
revoke all on public.profiles from anon;

-- 注册时自动把登录邮箱写成 profiles.email
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, phone, nickname)
  values (
    new.id,
    new.email,
    nullif(new.raw_user_meta_data->>'phone', ''),
    coalesce(
      nullif(new.raw_user_meta_data->>'nickname', ''),
      split_part(coalesce(new.email, ''), '@', 1)
    )
  )
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- 把旧账号的邮箱/昵称补进 profiles
update public.profiles p
set email = u.email
from auth.users u
where p.id = u.id
  and (p.email is null or p.email <> u.email);

update public.profiles
set nickname = split_part(email, '@', 1)
where nickname is null
  and email is not null;

-- 注销本人账号：删除 auth.users 会级联删除 profiles / purchases
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- 注册前检查邮箱是否已经存在，避免同一个邮箱反复注册
create or replace function public.email_registered(p_email text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users
    where lower(email) = lower(trim(p_email))
  );
$$;

revoke all on function public.email_registered(text) from public;
grant execute on function public.email_registered(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. 大乐透历史开奖：所有期都存在这里，前端只读
-- ---------------------------------------------------------------------------
create table if not exists public.draws (
  issue text primary key,
  draw_date date not null,
  front int[] not null,
  back int[] not null,
  first_count int,
  first_amount numeric,
  second_count int,
  second_amount numeric,
  pool numeric,
  sales numeric,
  prize_levels jsonb,
  updated_at timestamptz not null default now(),
  constraint draws_front_len check (cardinality(front) = 5),
  constraint draws_back_len check (cardinality(back) = 2)
);

alter table public.draws add column if not exists prize_levels jsonb;

alter table public.draws enable row level security;

drop policy if exists "draws_public_read" on public.draws;
create policy "draws_public_read"
on public.draws
for select
using (true);

grant select on public.draws to anon, authenticated;
revoke insert, update, delete on public.draws from anon, authenticated;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists draws_touch_updated_at on public.draws;
create trigger draws_touch_updated_at
before update on public.draws
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 3. 用户购买记录：每张号码一行；开奖后由服务端回填中奖状态
-- ---------------------------------------------------------------------------
create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draw_issue text,
  model text not null check (model in ('stat', 'markov', 'ml', 'dl', 'random')),
  train_range text not null check (train_range in ('all', '1y', '1m', '1w')),
  front int[] not null,
  back int[] not null,
  status text not null default 'pending'
    check (status in ('pending', 'won', 'lost')),
  prize_level text,
  prize_amount numeric,
  notified_at timestamptz,
  batch_id uuid,
  batch_index int,
  created_at timestamptz not null default now(),
  constraint purchases_front_len check (cardinality(front) = 5),
  constraint purchases_back_len check (cardinality(back) = 2)
);

alter table public.purchases add column if not exists notified_at timestamptz;
alter table public.purchases add column if not exists batch_id uuid;
alter table public.purchases add column if not exists batch_index int;

alter table public.purchases enable row level security;

drop policy if exists "purchases_select_own" on public.purchases;
create policy "purchases_select_own"
on public.purchases
for select
using (auth.uid() = user_id);

drop policy if exists "purchases_insert_own" on public.purchases;
create policy "purchases_insert_own"
on public.purchases
for insert
with check (auth.uid() = user_id);

drop policy if exists "purchases_delete_own" on public.purchases;
create policy "purchases_delete_own"
on public.purchases
for delete
using (auth.uid() = user_id);

create index if not exists purchases_user_created_idx
on public.purchases (user_id, created_at desc);

create index if not exists purchases_user_batch_idx
on public.purchases (user_id, batch_id);

grant select, insert, delete on public.purchases to authenticated;
revoke all on public.purchases from anon;

-- 让 Supabase API 立刻识别新表
notify pgrst, 'reload schema';
