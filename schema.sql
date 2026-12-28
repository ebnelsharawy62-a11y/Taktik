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
-- ============================================================
-- تكتيك — أكواد الهدايا
-- شغّل الملف ده مرة واحدة في Supabase: SQL Editor → New query → Run
-- آمن لو اتشغّل تاني. الأكواد نفسها لا تُخزّن كنص صريح؛
-- بيتحفظ SHA-256 hash للكود بعد تطبيعه (حروف كبيرة ومن غير
-- مسافات أو شرطات)، فـ "gift 100" و"GIFT-100" نفس الكود.
-- اللاعب لا يقدر يقرأ جدول الأكواد ولا يعدّله؛ الاستبدال بيتم
-- فقط من دالة redeem_gift_code الذرية.
-- ============================================================

create table if not exists public.gift_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique
    check (code_hash ~ '^[0-9a-f]{64}$'),
  reward_type text not null default 'coins'
    check (reward_type in ('coins')),
  reward_amount integer not null
    check (reward_amount between 1 and 1000000),
  max_redemptions integer not null default 1
    check (max_redemptions between 1 and 1000000),
  redemption_count integer not null default 0
    check (redemption_count >= 0),
  is_active boolean not null default true,
  expires_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (redemption_count <= max_redemptions)
);

create table if not exists public.gift_code_redemptions (
  id uuid primary key default gen_random_uuid(),
  gift_code_id uuid not null
    references public.gift_codes (id) on delete cascade,
  user_id uuid not null
    references auth.users (id) on delete cascade,
  reward_type text not null,
  reward_amount integer not null check (reward_amount > 0),
  redeemed_at timestamptz not null default now(),
  unique (gift_code_id, user_id)
);

create index if not exists gift_code_redemptions_user_idx
  on public.gift_code_redemptions (user_id, redeemed_at desc);

-- محاولات الاستبدال لتقليل تخمين الأكواد: حد أقصى 20 محاولة
-- في الساعة لكل حساب. لا يُخزّن الكود المُدخل نفسه هنا.
create table if not exists public.gift_code_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null
    references auth.users (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists gift_code_attempts_user_time_idx
  on public.gift_code_attempts (user_id, attempted_at desc);

alter table public.gift_codes enable row level security;
alter table public.gift_code_redemptions enable row level security;
alter table public.gift_code_attempts enable row level security;

-- لا سياسات قراءة/كتابة للاعبين إطلاقاً: RLS + سحب الصلاحيات
-- يعني الوصول المباشر من المتصفح مرفوض، والدالة الآمنة فقط هي الطريق.
revoke all on public.gift_codes from public, anon, authenticated;
revoke all on public.gift_code_redemptions from public, anon, authenticated;
revoke all on public.gift_code_attempts from public, anon, authenticated;
revoke all on sequence public.gift_code_attempts_id_seq
  from public, anon, authenticated;

-- تطبيع موحّد للكود عند الإنشاء والاستبدال.
create or replace function public.normalize_gift_code(p_code text)
returns text
language sql
immutable
set search_path = public
as $$
  select upper(regexp_replace(coalesce(p_code, ''), '[\s-]+', '', 'g'));
$$;

revoke all on function public.normalize_gift_code(text)
  from public, anon, authenticated;

-- إنشاء كود جديد: لصاحب اللعبة فقط من SQL Editor.
-- لا تُمنح صلاحية تنفيذها للاعبين، فلا يستطيع أحد إنشاء أكواد من المتصفح.
create or replace function public.create_gift_code(
  p_code text,
  p_coins integer,
  p_max_redemptions integer default 1,
  p_expires_at timestamptz default null,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := public.normalize_gift_code(p_code);
  v_id uuid;
begin
  if char_length(v_code) < 4 or char_length(v_code) > 32 then
    raise exception 'gift code must be 4-32 characters after normalization';
  end if;
  if v_code !~ '^[A-Z0-9_]+$' then
    raise exception 'gift code may contain letters, numbers and underscore only';
  end if;
  if p_coins is null or p_coins < 1 or p_coins > 1000000 then
    raise exception 'coins must be between 1 and 1000000';
  end if;
  if p_max_redemptions is null
     or p_max_redemptions < 1 or p_max_redemptions > 1000000 then
    raise exception 'max redemptions must be between 1 and 1000000';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'expiry must be in the future';
  end if;

  insert into public.gift_codes (
    code_hash, reward_type, reward_amount,
    max_redemptions, expires_at, note
  ) values (
    encode(sha256(convert_to(v_code, 'UTF8')), 'hex'),
    'coins', p_coins, p_max_redemptions, p_expires_at, p_note
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.create_gift_code(
  text, integer, integer, timestamptz, text
) from public, anon, authenticated;

-- استبدال كود: عملية ذرية واحدة.
-- - قفل صف الكود يمنع تجاوز الحد الأقصى مع طلبات متزامنة.
-- - قيد unique يمنع نفس الحساب من الاستبدال مرتين.
-- - الكوينز تُضاف داخل career_json المحفوظ في نفس المعاملة،
--   فلا يضيع الرصيد لو اللاعب قفل الصفحة بعد نجاح الاستبدال.
-- - الكود الخاطئ/المنتهي/المستنفد/المعطّل كلهم يرجعوا "invalid"
--   من غير كشف السبب، حتى لا تساعد الرسائل على التخمين.
create or replace function public.redeem_gift_code(p_code text)
returns table (
  status text,
  reward_type text,
  reward_amount integer,
  coins_balance integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_code text := public.normalize_gift_code(p_code);
  v_gift public.gift_codes%rowtype;
  v_career_json text;
  v_coins numeric;
  v_new_coins integer;
begin
  if v_user is null then
    return query select 'guest'::text, null::text, null::integer, null::integer;
    return;
  end if;

  -- قفل لكل مستخدم حتى لا تتجاوز الطلبات المتزامنة حد المحاولات.
  perform pg_advisory_xact_lock(hashtext('taktik_gift:' || v_user::text));

  delete from public.gift_code_attempts
  where user_id = v_user
    and attempted_at < now() - interval '1 day';

  if (
    select count(*) from public.gift_code_attempts
    where user_id = v_user
      and attempted_at >= now() - interval '1 hour'
  ) >= 20 then
    return query select 'too_many'::text, null::text, null::integer, null::integer;
    return;
  end if;

  insert into public.gift_code_attempts (user_id) values (v_user);

  if char_length(v_code) < 4 or char_length(v_code) > 32
     or v_code !~ '^[A-Z0-9_]+$' then
    return query select 'invalid'::text, null::text, null::integer, null::integer;
    return;
  end if;

  select * into v_gift
  from public.gift_codes
  where code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex')
  for update;

  if not found
     or not v_gift.is_active
     or (v_gift.expires_at is not null and v_gift.expires_at <= now())
     or v_gift.redemption_count >= v_gift.max_redemptions then
    return query select 'invalid'::text, null::text, null::integer, null::integer;
    return;
  end if;

  if exists (
    select 1 from public.gift_code_redemptions
    where gift_code_id = v_gift.id and user_id = v_user
  ) then
    return query select 'already'::text, null::text, null::integer, null::integer;
    return;
  end if;

  -- لازم يكون عند اللاعب حفظ مسيرة صالح قبل استهلاك الكود.
  select gs.career_json into v_career_json
  from public.game_saves gs
  where gs.user_id = v_user
  for update;

  if v_career_json is null then
    return query select 'unavailable'::text, null::text, null::integer, null::integer;
    return;
  end if;

  begin
    v_coins := nullif(v_career_json::jsonb ->> 'coins', '')::numeric;
  exception when others then
    v_coins := null;
  end;

  if v_coins is null or v_coins < 0 or v_coins > 100000000 then
    return query select 'unavailable'::text, null::text, null::integer, null::integer;
    return;
  end if;

  v_new_coins := floor(v_coins)::integer + v_gift.reward_amount;

  insert into public.gift_code_redemptions (
    gift_code_id, user_id, reward_type, reward_amount
  ) values (
    v_gift.id, v_user, v_gift.reward_type, v_gift.reward_amount
  );

  update public.gift_codes
  set redemption_count = redemption_count + 1,
      updated_at = now()
  where id = v_gift.id;

  update public.game_saves
  set career_json = jsonb_set(
        career_json::jsonb, '{coins}', to_jsonb(v_new_coins), true
      )::text,
      updated_at = now()
  where user_id = v_user;

  return query select
    'ok'::text, v_gift.reward_type, v_gift.reward_amount, v_new_coins;
end;
$$;

revoke all on function public.redeem_gift_code(text) from public, anon;
grant execute on function public.redeem_gift_code(text) to authenticated;

-- ============================================================
-- أمثلة إنشاء أكواد (شغّل سطراً واحداً منها في SQL Editor
-- بعد تغيير الكود وقيمة الكوينز، ولا تشغّلها كلها بالغلط):
--
-- 1) كود 100 كوين لمرة واحدة عالمياً:
-- select public.create_gift_code('TAKTIK-100', 100, 1);
--
-- 2) كود 50 كوين لأول 100 لاعب:
-- select public.create_gift_code('WELCOME-50', 50, 100);
--
-- 3) كود 200 كوين لأول 500 لاعب وينتهي بعد 7 أيام:
-- select public.create_gift_code(
--   'WEEK-200', 200, 500, now() + interval '7 days', 'هدية الأسبوع'
-- );
--
-- إيقاف كود لاحقاً (استبدل الكود):
-- update public.gift_codes set is_active = false
-- where code_hash = encode(
--   sha256(convert_to(public.normalize_gift_code('WEEK-200'), 'UTF8')),
--   'hex'
-- );
-- ============================================================
