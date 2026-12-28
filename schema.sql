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

-- صلاحيات Data API للمستخدمين المسجلين؛ Row Level Security فوق
-- هي اللي بتقصر كل لاعب على صفوفه هو بس.
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.game_saves to authenticated;
grant select, insert, update, delete on public.match_history to authenticated;
grant usage, select on sequence public.match_history_id_seq to authenticated;

-- ============================================================
-- ختم 30 موسماً: رقم عالمي تسلسلي مرة واحدة لكل حساب.
-- شغّل الملف ده (أو الجزء ده بس) في Supabase SQL Editor مرة واحدة.
-- اللاعب لا يقدر يختار رقمه ولا يكرر المطالبة: الدالة ذرية،
-- وبتتحقق من حفظه السحابي إن completedSeasons وصل 30 فعلاً.
-- ============================================================
create table if not exists public.career_completions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  rank bigint not null unique check (rank > 0),
  completed_seasons integer not null check (completed_seasons >= 30),
  summary jsonb not null default '{}'::jsonb,
  completed_at timestamptz not null default now()
);

alter table public.career_completions enable row level security;

drop policy if exists "career_completions: own row" on public.career_completions;
create policy "career_completions: own row" on public.career_completions
  for select
  using (auth.uid() = user_id);

revoke all on public.career_completions from public, anon, authenticated;
grant select on public.career_completions to authenticated;

create or replace function public.claim_career_completion(
  p_completed_seasons integer,
  p_summary jsonb default '{}'::jsonb
)
returns table (rank bigint, completed_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_saved_seasons integer;
  v_rank bigint;
  v_at timestamptz;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if p_completed_seasons is null or p_completed_seasons < 30 then
    raise exception 'career not completed';
  end if;
  if pg_column_size(coalesce(p_summary, '{}'::jsonb)) > 20000 then
    raise exception 'summary too large';
  end if;

  select c.rank, c.completed_at into v_rank, v_at
  from public.career_completions c
  where c.user_id = v_user;
  if v_rank is not null then
    return query select v_rank, v_at;
    return;
  end if;

  select nullif(gs.career_json::jsonb ->> 'completedSeasons', '')::integer
    into v_saved_seasons
  from public.game_saves gs
  where gs.user_id = v_user;
  if coalesce(v_saved_seasons, 0) < 30 then
    raise exception 'saved career has not completed 30 seasons';
  end if;

  perform pg_advisory_xact_lock(hashtext('taktik_career_completions'));

  select c.rank, c.completed_at into v_rank, v_at
  from public.career_completions c
  where c.user_id = v_user;
  if v_rank is not null then
    return query select v_rank, v_at;
    return;
  end if;

  insert into public.career_completions
    (user_id, rank, completed_seasons, summary)
  values (
    v_user,
    coalesce((select max(c.rank) from public.career_completions c), 0) + 1,
    p_completed_seasons,
    coalesce(p_summary, '{}'::jsonb)
  )
  returning career_completions.rank, career_completions.completed_at
    into v_rank, v_at;

  return query select v_rank, v_at;
end;
$$;

revoke all on function public.claim_career_completion(integer, jsonb) from public;
grant execute on function public.claim_career_completion(integer, jsonb)
  to authenticated;
