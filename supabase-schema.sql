-- ROOMAKE — Supabase 스키마 (v5: 모든 기기가 하나의 공통 데이터 사용 · v8: 걸레 청소 · 청소 영역 일치율)
-- Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 Run 하세요. 여러 번 실행해도 안전합니다.
--
-- 구조
-- · 로그인·기기 등록·공유 공간이 없습니다. 링크로 접속한 모든 기기가 같은 표(cleanings)를 씁니다.
-- · space = 'demo'  : 공개 시연용. 링크를 아는 누구나 보고 기록할 수 있습니다.
--   space = 'private': 실제 개인 기록. 링크(공개 키)로는 보이지도, 바뀌지도 않습니다. 대시보드에서만 보입니다.
-- · RLS는 켜 둡니다. 공개 키로는 demo 데이터만, 정해진 방식으로만 다룰 수 있습니다.
-- · 사진 저장소(cleaning-photos)는 비공개 버킷이고, demo 기록에 연결된 사진만 서명 URL로 열 수 있습니다.

-- ── 청소 기록 ──
create table if not exists public.cleanings (
  id uuid primary key default gen_random_uuid(),
  space text not null default 'demo' check (space in ('demo', 'private')),
  cleaner_name text not null check (cleaner_name in ('서현', '유경')),
  zone_id text not null check (zone_id in ('drawer', 'door', 'bathroom', 'desk')),
  zone_name text not null,
  tool text not null check (tool in ('밀대', '물기제거 스퀴지', '걸레')), -- 스퀴지: 예전 기록 호환용
  cleaning_day date not null default ((now() at time zone 'Asia/Seoul')::date),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  stroke_count integer check (stroke_count is null or stroke_count >= 0),
  active_seconds integer check (active_seconds is null or active_seconds >= 0),
  motion_axis text check (motion_axis is null or motion_axis in ('h', 'v')),
  tracking_status text,
  before_path text,
  after_path text,
  shared boolean not null default false,
  shared_at timestamptz,
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);
create index if not exists cleanings_space_day on public.cleanings (space, cleaning_day);

-- ── 구역별 목표 상태 사진 ──
create table if not exists public.goal_photos (
  space text not null default 'demo' check (space in ('demo', 'private')),
  zone_id text not null check (zone_id in ('drawer', 'door', 'bathroom', 'desk')),
  photo_path text not null,
  updated_at timestamptz not null default now(),
  primary key (space, zone_id)
);

-- 새 기록은 서버가 정한 값으로 시작합니다 (시작 시각·날짜·공유 여부 등은 앱이 임의로 정할 수 없음)
create or replace function public.cleanings_before_insert()
returns trigger language plpgsql as $$
begin
  new.started_at := now();
  new.cleaning_day := (now() at time zone 'Asia/Seoul')::date;
  new.ended_at := null;
  new.duration_seconds := null;
  new.stroke_count := null;
  new.active_seconds := null;
  new.before_path := null;
  new.after_path := null;
  new.shared := false;
  new.shared_at := null;
  return new;
end;
$$;
drop trigger if exists cleanings_before_insert on public.cleanings;
create trigger cleanings_before_insert before insert on public.cleanings
for each row when (current_user in ('anon', 'authenticated'))
execute function public.cleanings_before_insert();

-- 청소 시작: 청소 전 사진이 올라간 것을 확인하고 시작 시각을 기록
create or replace function public.begin_cleaning(p_id uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  started timestamptz;
  path text := 'demo/' || p_id::text || '/before.jpg';
begin
  if not exists (select 1 from storage.objects where bucket_id = 'cleaning-photos' and name = path) then
    raise exception '청소 전 사진이 서버에 없습니다.';
  end if;
  update public.cleanings
  set started_at = now(), cleaning_day = (now() at time zone 'Asia/Seoul')::date, before_path = path
  where id = p_id and space = 'demo' and ended_at is null
  returning started_at into started;
  if started is null then raise exception '시작할 수 있는 청소 기록을 찾지 못했습니다.'; end if;
  return started;
end;
$$;

-- 청소 종료: 청소 후 사진이 올라간 것을 확인하고 시간·횟수를 저장 (값 검증)
create or replace function public.finish_cleaning(
  p_id uuid, p_after_path text, p_stroke_count integer, p_tracking_status text, p_elapsed_seconds integer,
  p_active_seconds integer default null, p_motion_axis text default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  target public.cleanings%rowtype;
begin
  if p_stroke_count < 0 or p_elapsed_seconds < 0 or coalesce(p_active_seconds, 0) < 0 then raise exception '청소 기록 값이 올바르지 않습니다.'; end if;
  if p_motion_axis is not null and p_motion_axis not in ('h', 'v') then raise exception '움직임 방향 값이 올바르지 않습니다.'; end if;
  if coalesce(p_active_seconds, 0) > p_elapsed_seconds then raise exception '반복 동작 시간이 청소 시간보다 깁니다.'; end if;
  if p_after_path <> 'demo/' || p_id::text || '/after.jpg' then raise exception '종료 사진 경로가 올바르지 않습니다.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'cleaning-photos' and name = p_after_path) then
    raise exception '청소 후 사진이 서버에 없습니다.';
  end if;
  select * into target from public.cleanings
  where id = p_id and space = 'demo' and ended_at is null and before_path is not null for update;
  if not found then raise exception '진행 중인 청소 기록을 찾지 못했습니다.'; end if;
  if p_elapsed_seconds > floor(extract(epoch from (now() - target.started_at)))::integer + 2 then
    raise exception '기록된 청소 시간이 서버 경과 시간보다 깁니다.';
  end if;
  update public.cleanings
  set ended_at = now(), duration_seconds = p_elapsed_seconds, stroke_count = p_stroke_count,
      tracking_status = left(coalesce(p_tracking_status, ''), 120), active_seconds = p_active_seconds,
      motion_axis = p_motion_axis, after_path = p_after_path
  where id = p_id;
end;
$$;

-- 기록 보내기: 그날 해당 담당자(서현/유경)가 끝낸 demo 기록을 모두 공유 상태로. 공유된 구역 id 목록을 돌려줍니다.
drop function if exists public.share_cleaning_day(date);
create or replace function public.share_cleaning_day(p_day date, p_name text)
returns setof text language sql volatile security definer set search_path = public as $$
  with updated as (
    update public.cleanings
    set shared = true, shared_at = coalesce(shared_at, now())
    where space = 'demo' and cleaner_name = p_name and cleaning_day = p_day and ended_at is not null
    returning zone_id
  )
  select zone_id from updated;
$$;

-- ── 행 수준 보안(RLS) ──
alter table public.cleanings enable row level security;
alter table public.goal_photos enable row level security;

drop policy if exists "demo cleanings are readable" on public.cleanings;
create policy "demo cleanings are readable" on public.cleanings for select to anon, authenticated
using (space = 'demo');

drop policy if exists "anyone can start a demo cleaning" on public.cleanings;
create policy "anyone can start a demo cleaning" on public.cleanings for insert to anon, authenticated
with check (space = 'demo');

drop policy if exists "unfinished demo cleaning can be cancelled" on public.cleanings;
create policy "unfinished demo cleaning can be cancelled" on public.cleanings for delete to anon, authenticated
using (space = 'demo' and ended_at is null);

drop policy if exists "demo goals are readable" on public.goal_photos;
create policy "demo goals are readable" on public.goal_photos for select to anon, authenticated
using (space = 'demo');
drop policy if exists "demo goals can be saved" on public.goal_photos;
create policy "demo goals can be saved" on public.goal_photos for insert to anon, authenticated
with check (space = 'demo' and photo_path = 'demo/goals/' || zone_id || '.jpg');
drop policy if exists "demo goals can be replaced" on public.goal_photos;
create policy "demo goals can be replaced" on public.goal_photos for update to anon, authenticated
using (space = 'demo')
with check (space = 'demo' and photo_path = 'demo/goals/' || zone_id || '.jpg');

-- 기록 수정은 위 함수로만 (직접 update 불가)
revoke all on public.cleanings, public.goal_photos from anon, authenticated;
grant select, delete on public.cleanings to anon, authenticated;
grant insert (cleaner_name, zone_id, zone_name, tool) on public.cleanings to anon, authenticated;
grant select, insert, update on public.goal_photos to anon, authenticated;

revoke all on function public.begin_cleaning(uuid) from public;
revoke all on function public.finish_cleaning(uuid, text, integer, text, integer, integer, text) from public;
revoke all on function public.share_cleaning_day(date, text) from public;
grant execute on function public.begin_cleaning(uuid) to anon, authenticated;
grant execute on function public.finish_cleaning(uuid, text, integer, text, integer, integer, text) to anon, authenticated;
grant execute on function public.share_cleaning_day(date, text) to anon, authenticated;

-- ── 사진 저장소 (비공개 버킷, demo/ 경로만) ──
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cleaning-photos', 'cleaning-photos', false, 8388608, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 8388608, allowed_mime_types = array['image/jpeg'];

-- 예전 버전(공유 공간·기기 등록)의 사진 정책 제거
drop policy if exists "members can view shared household photos" on storage.objects;
drop policy if exists "members can upload their household photos" on storage.objects;
drop policy if exists "members can replace household goal photos" on storage.objects;
drop policy if exists "cleaner can remove an unfinished photo" on storage.objects;

-- 보기: demo 목표 사진, 그리고 demo 기록에 연결된 사진만 (기록을 private로 바꾸면 그 사진도 안 보임)
drop policy if exists "demo photos are viewable" on storage.objects;
create policy "demo photos are viewable" on storage.objects for select to anon, authenticated
using (
  bucket_id = 'cleaning-photos'
  and (
    exists (select 1 from public.goal_photos g where g.space = 'demo' and g.photo_path = name)
    or exists (select 1 from public.cleanings c where c.space = 'demo' and (c.before_path = name or c.after_path = name))
  )
);

-- 올리기: 진행 중인 demo 기록의 전·후 사진, 또는 demo 목표 사진
drop policy if exists "demo photos can be uploaded" on storage.objects;
create policy "demo photos can be uploaded" on storage.objects for insert to anon, authenticated
with check (
  bucket_id = 'cleaning-photos'
  and (
    name in ('demo/goals/drawer.jpg', 'demo/goals/door.jpg', 'demo/goals/bathroom.jpg', 'demo/goals/desk.jpg')
    or exists (
      select 1 from public.cleanings c
      where c.space = 'demo' and c.ended_at is null
        and name in ('demo/' || c.id::text || '/before.jpg', 'demo/' || c.id::text || '/after.jpg')
    )
  )
);

-- 목표 사진 교체(덮어쓰기)
drop policy if exists "demo goal photos can be replaced" on storage.objects;
create policy "demo goal photos can be replaced" on storage.objects for update to anon, authenticated
using (bucket_id = 'cleaning-photos' and name in ('demo/goals/drawer.jpg', 'demo/goals/door.jpg', 'demo/goals/bathroom.jpg', 'demo/goals/desk.jpg'))
with check (bucket_id = 'cleaning-photos' and name in ('demo/goals/drawer.jpg', 'demo/goals/door.jpg', 'demo/goals/bathroom.jpg', 'demo/goals/desk.jpg'));

-- 취소한(끝나지 않은) 청소의 사진 삭제
drop policy if exists "unfinished demo photos can be removed" on storage.objects;
create policy "unfinished demo photos can be removed" on storage.objects for delete to anon, authenticated
using (
  bucket_id = 'cleaning-photos'
  and exists (
    select 1 from public.cleanings c
    where c.space = 'demo' and c.ended_at is null
      and name in ('demo/' || c.id::text || '/before.jpg', 'demo/' || c.id::text || '/after.jpg')
  )
);

-- ── 예전 버전(초대 코드·공유 공간·기기 등록) 정리 ──
-- 예전 표는 지우지 않고, 공개 키로는 접근할 수 없게 막아 둡니다(대시보드에서만 보임).
do $$
begin
  if to_regclass('public.households') is not null then execute 'revoke all on public.households from anon, authenticated'; end if;
  if to_regclass('public.members') is not null then execute 'revoke all on public.members from anon, authenticated'; end if;
  if to_regclass('public.cleaning_records') is not null then execute 'revoke all on public.cleaning_records from anon, authenticated'; end if;
  if to_regclass('public.zone_goals') is not null then execute 'revoke all on public.zone_goals from anon, authenticated'; end if;
end $$;
drop function if exists public.create_household(text, text);
drop function if exists public.join_household(text, text);
drop function if exists public.leave_household();
drop function if exists public.register_device(text);
drop function if exists public.attach_member(uuid, text);
drop function if exists public.my_display_name(uuid);

-- ── 구역별 기록 보내기 (v6 추가) ──
-- 끝난 demo 기록 1건만 공유 상태로 바꿉니다. 기록을 새로 만들지 않으므로 여러 번 보내도 중복되지 않습니다.
create or replace function public.share_cleaning(p_id uuid)
returns boolean language plpgsql volatile security definer set search_path = public as $$
begin
  update public.cleanings
  set shared = true, shared_at = coalesce(shared_at, now())
  where id = p_id and space = 'demo' and ended_at is not null;
  if not found then raise exception '보낼 수 있는 청소 기록을 찾지 못했습니다.'; end if;
  return true;
end;
$$;
revoke all on function public.share_cleaning(uuid) from public;
grant execute on function public.share_cleaning(uuid) to anon, authenticated;

-- ── 청소 기록 삭제 (v7 추가) ──
-- 기록 id 하나를 받아, 그 기록과 같은 날·같은 사람·같은 구역의 demo 기록만 지웁니다(공유한 기록 포함).
-- 오늘(한국 시간) 기록만 지울 수 있어 이전 날짜 기록은 공개 키로 지워지지 않고, 한 번에 한 구역만 지워집니다.
create or replace function public.delete_cleaning(p_id uuid)
returns integer language plpgsql volatile security definer set search_path = public as $$
declare
  target public.cleanings%rowtype;
  removed integer;
begin
  select * into target from public.cleanings where id = p_id and space = 'demo';
  if not found then raise exception '삭제할 청소 기록을 찾지 못했습니다.'; end if;
  if target.cleaning_day <> (now() at time zone 'Asia/Seoul')::date then raise exception '오늘의 청소 기록만 삭제할 수 있습니다.'; end if;
  delete from public.cleanings
  where space = 'demo' and cleaner_name = target.cleaner_name and zone_id = target.zone_id and cleaning_day = target.cleaning_day;
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.delete_cleaning(uuid) from public;
grant execute on function public.delete_cleaning(uuid) to anon, authenticated;

-- 삭제하는 기록의 청소 전·후 사진: 오늘의 demo 기록에 연결된 사진만 지울 수 있습니다 (목표 사진·이전 날짜 사진 제외)
drop policy if exists "today's demo photos can be removed" on storage.objects;
create policy "today's demo photos can be removed" on storage.objects for delete to anon, authenticated
using (
  bucket_id = 'cleaning-photos'
  and exists (
    select 1 from public.cleanings c
    where c.space = 'demo' and c.cleaning_day = (now() at time zone 'Asia/Seoul')::date
      and name in ('demo/' || c.id::text || '/before.jpg', 'demo/' || c.id::text || '/after.jpg')
  )
);

-- ── 걸레 청소 · 청소 영역 일치율 (v8 추가) ──
-- 이미 v7까지 실행했다면 이 부분만 실행해도 됩니다. 여러 번 실행해도 안전하고, 기존 기록은 바뀌지 않습니다.
-- · 도구에 '걸레' 추가 ('물기제거 스퀴지'는 예전 기록이 그대로 보이도록 남겨 둠)
-- · coverage_pct : 청소 영역 일치율(%) = 걸레가 지나간 고유 영역 ÷ 지정한 청소 영역 × 100 (밀대 기록은 null)
-- · coverage_grid: 결과 화면에 그리는 닦은 영역 지도 "30x40:" + 칸마다 0(영역 밖)·1(닦을 곳)·2(닦은 곳)
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.cleanings'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%tool%'
  loop
    execute format('alter table public.cleanings drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cleanings add constraint cleanings_tool_check check (tool in ('밀대', '물기제거 스퀴지', '걸레'));
alter table public.cleanings add column if not exists coverage_pct numeric(4, 1)
  check (coverage_pct is null or (coverage_pct >= 0 and coverage_pct <= 100));
alter table public.cleanings add column if not exists coverage_grid text
  check (coverage_grid is null or length(coverage_grid) <= 2000);

-- 걸레 청소 종료: finish_cleaning과 같은 검증(사진·경과 시간) + 일치율 저장. 밀대 기록은 계속 finish_cleaning을 씁니다.
create or replace function public.finish_wipe_cleaning(
  p_id uuid, p_after_path text, p_coverage numeric, p_coverage_grid text, p_tracking_status text,
  p_elapsed_seconds integer, p_active_seconds integer default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  target public.cleanings%rowtype;
begin
  if p_coverage is null or p_coverage < 0 or p_coverage > 100 then raise exception '청소 영역 일치율 값이 올바르지 않습니다.'; end if;
  if p_coverage_grid is not null and (length(p_coverage_grid) > 2000 or p_coverage_grid !~ '^[0-9]+x[0-9]+:[012]+$') then
    raise exception '닦은 영역 지도 값이 올바르지 않습니다.';
  end if;
  if p_elapsed_seconds < 0 or coalesce(p_active_seconds, 0) < 0 then raise exception '청소 기록 값이 올바르지 않습니다.'; end if;
  if coalesce(p_active_seconds, 0) > p_elapsed_seconds then raise exception '걸레를 확인한 시간이 청소 시간보다 깁니다.'; end if;
  if p_after_path <> 'demo/' || p_id::text || '/after.jpg' then raise exception '종료 사진 경로가 올바르지 않습니다.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'cleaning-photos' and name = p_after_path) then
    raise exception '청소 후 사진이 서버에 없습니다.';
  end if;
  select * into target from public.cleanings
  where id = p_id and space = 'demo' and tool = '걸레' and ended_at is null and before_path is not null for update;
  if not found then raise exception '진행 중인 걸레 청소 기록을 찾지 못했습니다.'; end if;
  if p_elapsed_seconds > floor(extract(epoch from (now() - target.started_at)))::integer + 2 then
    raise exception '기록된 청소 시간이 서버 경과 시간보다 깁니다.';
  end if;
  update public.cleanings
  set ended_at = now(), duration_seconds = p_elapsed_seconds, stroke_count = null,
      coverage_pct = round(p_coverage, 1), coverage_grid = p_coverage_grid,
      tracking_status = left(coalesce(p_tracking_status, ''), 120), active_seconds = p_active_seconds,
      after_path = p_after_path
  where id = p_id;
end;
$$;
revoke all on function public.finish_wipe_cleaning(uuid, text, numeric, text, text, integer, integer) from public;
grant execute on function public.finish_wipe_cleaning(uuid, text, numeric, text, text, integer, integer) to anon, authenticated;
