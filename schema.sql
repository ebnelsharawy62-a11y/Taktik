-- ============================================================
-- تكتيك — قاعدة بيانات Supabase
-- الصق الملف ده كله في Supabase: SQL Editor → New query → Run
-- بيتنفذ مرة واحدة بس في بداية المشروع، وآمن لو اتنفذ تاني.
-- ============================================================

-- حساب المدرب: يوزرنيم فريد مربوط بحساب جوجل (auth.users).
-- username_norm هو الاسم بحروف صغيرة وعليه قيد UNIQUE، فـ "Zouz"
-- و"zouz" ما ينفعش يبقوا حسابين، ومفيش اتنين بنفس اليوزرنيم.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  username_norm text not null unique,
  tutorial_seen boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- حفظ اللعبة: صف واحد لكل لاعب فيه الإعدادات والموسم والمسيرة.
create table if not exists public.game_saves (
  user_id uuid primary key references auth.users (id) on delete cascade,
  setup_json text,
  season_json text,
  career_json text,
  updated_at timestamptz not null default now()
);

-- سجل المباريات المنتهية لكل لاعب.
create table if not exists public.match_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  my_club_id text not null,
  my_club_name text not null,
  opponent_name text not null,
  competition text not null,
  my_goals integer not null check (my_goals between 0 and 30),
  opponent_goals integer not null check (opponent_goals between 0 and 30),
  scorers jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists match_history_user_idx
  on public.match_history (user_id, id desc);

-- ============================================================
-- الأمان: Row Level Security
-- كل لاعب يشوف ويعدّل صفوفه هو بس. من غير السياسات دي أي حد
-- معاه المفتاح العام يقدر يقرأ بيانات الكل، فما تلغيهاش.
-- ============================================================
alter table public.profiles enable row level security;
alter table public.game_saves enable row level security;
alter table public.match_history enable row level security;

drop policy if exists "profiles: own row" on public.profiles;
create policy "profiles: own row" on public.profiles
  for all
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "game_saves: own row" on public.game_saves;
create policy "game_saves: own row" on public.game_saves
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "match_history: own rows" on public.match_history;
create policy "match_history: own rows" on public.match_history
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================
-- فحص توفر اليوزرنيم لحظياً أثناء الكتابة.
-- الدالة بترد «متاح / مش متاح» بس، من غير ما تكشف بيانات أي لاعب،
-- وبتعتبر اسم اللاعب نفسه متاحاً له (عشان تغيير الاسم ما يزعلش).
-- ============================================================
create or replace function public.username_available(p_username text)
returns boolean
language sql
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.profiles
    where username_norm = lower(trim(p_username))
      and id is distinct from auth.uid()
  );
$$;

revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to authenticated;
