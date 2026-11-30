-- 머리카락을 치우자! — Supabase 스키마
-- Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 Run 하세요. 여러 번 실행해도 안전합니다.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  invite_code_hash text not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  display_name text not null check (display_name in ('서현', '유경')),
  created_at timestamptz not null default now(),
  unique (household_id, display_name)
);

create table if not exists public.cleaning_records (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  cleaner_id uuid not null references auth.users(id) on delete cascade,
  cleaner_name text not null check (cleaner_name in ('서현', '유경')),
  zone_id text not null check (zone_id in ('drawer', 'door', 'bathroom', 'desk')),
  zone_name text not null,
  cleaning_day date not null default ((now() at time zone 'Asia/Seoul')::date),
  tool text not null check (tool in ('밀대', '물기제거 스퀴지')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  stroke_count integer check (stroke_count is null or stroke_count >= 0),
  tracking_status text,
  before_path text,
  after_path text,
  shared boolean not null default false,
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);

-- v2: 트래킹 결과와 공유 시각 (이미 만든 테이블에도 안전하게 추가)
alter table public.cleaning_records add column if not exists active_seconds integer check (active_seconds is null or active_seconds >= 0);
alter table public.cleaning_records add column if not exists motion_axis text check (motion_axis is null or motion_axis in ('h', 'v'));
alter table public.cleaning_records add column if not exists shared_at timestamptz;
create index if not exists cleaning_records_household_day on public.cleaning_records (household_id, cleaning_day);

create table if not exists public.zone_goals (
  household_id uuid not null references public.households(id) on delete cascade,
  zone_id text not null check (zone_id in ('drawer', 'door', 'bathroom', 'desk')),
  photo_path text not null,
  updated_at timestamptz not null default now(),
  primary key (household_id, zone_id)
);

create or replace function public.is_household_member(target_household uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members
    where household_id = target_household and user_id = auth.uid()
  );
$$;

create or replace function public.set_cleaning_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  member_name text;
begin
  select display_name into member_name
  from public.members
  where user_id = auth.uid() and household_id = new.household_id;
  if member_name is null then
    raise exception '공유 공간 멤버만 기록을 만들 수 있습니다.';
  end if;
  new.cleaner_id := auth.uid();
  new.cleaner_name := member_name;
  new.started_at := now();
  new.cleaning_day := (now() at time zone 'Asia/Seoul')::date;
  new.shared := false;
  return new;
end;
$$;

drop trigger if exists cleaning_owner_before_insert on public.cleaning_records;
create trigger cleaning_owner_before_insert
before insert on public.cleaning_records
for each row execute function public.set_cleaning_owner();

create or replace function public.create_household(p_invite_code text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  new_household uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if length(trim(p_invite_code)) < 12 then raise exception '초대 코드는 12자 이상이어야 합니다.'; end if;
  if p_display_name not in ('서현', '유경') then raise exception '등록할 수 없는 사용자입니다.'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception '이 기기는 이미 공유 공간에 연결되어 있습니다.';
  end if;
  insert into public.households (invite_code_hash, created_by)
  values (crypt(lower(trim(p_invite_code)), gen_salt('bf', 10)), auth.uid())
  returning id into new_household;
  insert into public.members (user_id, household_id, display_name)
  values (auth.uid(), new_household, p_display_name);
  return new_household;
end;
$$;

create or replace function public.join_household(p_invite_code text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  target_household uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_display_name not in ('서현', '유경') then raise exception '등록할 수 없는 사용자입니다.'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception '이 기기는 이미 공유 공간에 연결되어 있습니다.';
  end if;
  select id into target_household
  from public.households
  where invite_code_hash = crypt(lower(trim(p_invite_code)), invite_code_hash)
  limit 1;
  if target_household is null then raise exception '초대 코드가 올바르지 않습니다.'; end if;
  insert into public.members (user_id, household_id, display_name)
  values (auth.uid(), target_household, p_display_name);
  return target_household;
end;
$$;

create or replace function public.begin_cleaning(p_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  started timestamptz;
begin
  update public.cleaning_records
  set started_at = now(), cleaning_day = (now() at time zone 'Asia/Seoul')::date
  where id = p_id and cleaner_id = auth.uid() and ended_at is null and before_path is not null
  returning started_at into started;
  if started is null then raise exception '시작할 수 있는 본인 청소 기록을 찾지 못했습니다.'; end if;
  return started;
end;
$$;

drop function if exists public.finish_cleaning(uuid, text, integer, text, integer);
create or replace function public.finish_cleaning(
  p_id uuid,
  p_after_path text,
  p_stroke_count integer,
  p_tracking_status text,
  p_elapsed_seconds integer,
  p_active_seconds integer default null,
  p_motion_axis text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.cleaning_records%rowtype;
begin
  if p_stroke_count < 0 or p_elapsed_seconds < 0 or coalesce(p_active_seconds, 0) < 0 then raise exception '청소 기록 값이 올바르지 않습니다.'; end if;
  if p_motion_axis is not null and p_motion_axis not in ('h', 'v') then raise exception '움직임 방향 값이 올바르지 않습니다.'; end if;
  if coalesce(p_active_seconds, 0) > p_elapsed_seconds then raise exception '반복 동작 시간이 청소 시간보다 깁니다.'; end if;
  select * into target from public.cleaning_records
  where id = p_id and cleaner_id = auth.uid() and ended_at is null
  for update;
  if not found then raise exception '진행 중인 본인 청소 기록을 찾지 못했습니다.'; end if;
  if p_after_path <> (target.household_id::text || '/' || auth.uid()::text || '/' || p_id::text || '/after.jpg') then
    raise exception '종료 사진 경로가 올바르지 않습니다.';
  end if;
  if p_elapsed_seconds > floor(extract(epoch from (now() - target.started_at)))::integer + 2 then
    raise exception '기록된 청소 시간이 서버 경과 시간보다 깁니다.';
  end if;
  update public.cleaning_records
  set ended_at = now(),
      duration_seconds = p_elapsed_seconds,
      stroke_count = p_stroke_count,
      tracking_status = left(coalesce(p_tracking_status, ''), 120),
      active_seconds = p_active_seconds,
      motion_axis = p_motion_axis,
      after_path = p_after_path
  where id = p_id;
end;
$$;

-- 담당자가 그날 끝낸 기록 전체를 룸메이트에게 공유합니다. 공유된 구역 id 목록을 돌려줍니다.
create or replace function public.share_cleaning_day(p_day date)
returns setof text
language sql
volatile
security definer
set search_path = public
as $$
  with updated as (
    update public.cleaning_records
    set shared = true, shared_at = coalesce(shared_at, now())
    where cleaner_id = auth.uid() and cleaning_day = p_day and ended_at is not null
    returning zone_id
  )
  select zone_id from updated;
$$;

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.cleaning_records enable row level security;
alter table public.zone_goals enable row level security;

drop policy if exists "members can view their household members" on public.members;
create policy "members can view their household members"
on public.members for select to authenticated
using (public.is_household_member(household_id));

drop policy if exists "members can view own or shared cleaning records" on public.cleaning_records;
create policy "members can view own or shared cleaning records"
on public.cleaning_records for select to authenticated
using (public.is_household_member(household_id) and (cleaner_id = auth.uid() or shared));

drop policy if exists "members can start their own cleaning records" on public.cleaning_records;
create policy "members can start their own cleaning records"
on public.cleaning_records for insert to authenticated
with check (public.is_household_member(household_id) and cleaner_id = auth.uid());

drop policy if exists "cleaner can update their own record" on public.cleaning_records;
create policy "cleaner can update their own record"
on public.cleaning_records for update to authenticated
using (cleaner_id = auth.uid() and public.is_household_member(household_id))
with check (cleaner_id = auth.uid() and public.is_household_member(household_id));

drop policy if exists "cleaner can cancel an unfinished record" on public.cleaning_records;
create policy "cleaner can cancel an unfinished record"
on public.cleaning_records for delete to authenticated
using (cleaner_id = auth.uid() and ended_at is null);

drop policy if exists "household members can view goals" on public.zone_goals;
create policy "household members can view goals"
on public.zone_goals for select to authenticated
using (public.is_household_member(household_id));

drop policy if exists "household members can save goals" on public.zone_goals;
create policy "household members can save goals"
on public.zone_goals for insert to authenticated
with check (public.is_household_member(household_id));

drop policy if exists "household members can update goals" on public.zone_goals;
create policy "household members can update goals"
on public.zone_goals for update to authenticated
using (public.is_household_member(household_id))
with check (public.is_household_member(household_id));

grant select on public.members, public.cleaning_records, public.zone_goals to authenticated;
grant insert, delete on public.cleaning_records to authenticated;
-- 기록 수정은 시작 사진 경로만 직접 허용. 종료·공유는 검증하는 RPC로만 처리합니다.
revoke update on public.cleaning_records from authenticated;
grant update (before_path) on public.cleaning_records to authenticated;
grant insert, update on public.zone_goals to authenticated;
revoke all on function public.create_household(text, text) from public, anon;
revoke all on function public.join_household(text, text) from public, anon;
revoke all on function public.begin_cleaning(uuid) from public, anon;
revoke all on function public.finish_cleaning(uuid, text, integer, text, integer, integer, text) from public, anon;
revoke all on function public.share_cleaning_day(date) from public, anon;
revoke all on function public.is_household_member(uuid) from public, anon;
grant execute on function public.create_household(text, text) to authenticated;
grant execute on function public.join_household(text, text) to authenticated;
grant execute on function public.begin_cleaning(uuid) to authenticated;
grant execute on function public.finish_cleaning(uuid, text, integer, text, integer, integer, text) to authenticated;
grant execute on function public.share_cleaning_day(date) to authenticated;
grant execute on function public.is_household_member(uuid) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cleaning-photos', 'cleaning-photos', false, 8388608, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 8388608, allowed_mime_types = array['image/jpeg'];

drop policy if exists "members can view shared household photos" on storage.objects;
create policy "members can view shared household photos"
on storage.objects for select to authenticated
using (
  bucket_id = 'cleaning-photos'
  and (
    exists (
      select 1 from public.zone_goals g
      where g.photo_path = name and public.is_household_member(g.household_id)
    )
    or exists (
      select 1 from public.cleaning_records r
      where r.household_id::text = split_part(name, '/', 1)
        and (r.before_path = name or r.after_path = name)
        and public.is_household_member(r.household_id)
        and (r.cleaner_id = auth.uid() or r.shared)
    )
  )
);

drop policy if exists "members can upload their household photos" on storage.objects;
create policy "members can upload their household photos"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'cleaning-photos'
  and (
    (
      split_part(name, '/', 2) = auth.uid()::text
      and exists (
        select 1 from public.cleaning_records r
        where r.id::text = split_part(name, '/', 3)
          and r.household_id::text = split_part(name, '/', 1)
          and r.cleaner_id = auth.uid()
          and r.ended_at is null
      )
    )
    or (
      split_part(name, '/', 2) = 'goals'
      and public.is_household_member(split_part(name, '/', 1)::uuid)
    )
  )
);

drop policy if exists "members can replace household goal photos" on storage.objects;
create policy "members can replace household goal photos"
on storage.objects for update to authenticated
using (
  bucket_id = 'cleaning-photos'
  and split_part(name, '/', 2) = 'goals'
  and public.is_household_member(split_part(name, '/', 1)::uuid)
)
with check (
  bucket_id = 'cleaning-photos'
  and split_part(name, '/', 2) = 'goals'
  and public.is_household_member(split_part(name, '/', 1)::uuid)
);

drop policy if exists "cleaner can remove an unfinished photo" on storage.objects;
create policy "cleaner can remove an unfinished photo"
on storage.objects for delete to authenticated
using (
  bucket_id = 'cleaning-photos'
  and split_part(name, '/', 2) = auth.uid()::text
  and exists (
    select 1 from public.cleaning_records r
    where r.id::text = split_part(name, '/', 3)
      and r.household_id::text = split_part(name, '/', 1)
      and r.cleaner_id = auth.uid()
      and r.ended_at is null
  )
);
