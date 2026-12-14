-- Durable assessment actions for Lab 2. Lesson completion remains local
-- navigation state; only attempts and skips affect server-computed marks.
create table if not exists public.lab_assessment_records (
  lab_id text not null,
  student_sub text not null,
  student_email text not null,
  student_name text not null,
  roll_number text,
  lesson_id text not null,
  attempt_count integer not null default 0 check (attempt_count between 0 and 100000),
  is_skipped boolean not null default false,
  first_attempt_at timestamptz,
  last_attempt_at timestamptz,
  skipped_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (lab_id, student_sub, lesson_id)
);

create table if not exists public.lab_assessment_events (
  event_id uuid primary key,
  lab_id text not null,
  student_sub text not null,
  student_email text not null,
  student_name text not null,
  roll_number text,
  lesson_id text not null,
  event_type text not null check (event_type in ('attempt', 'skip')),
  occurred_at timestamptz not null default now()
);

create index if not exists lab_assessment_events_student_time_idx
  on public.lab_assessment_events (lab_id, student_sub, occurred_at desc);

alter table public.lab_assessment_records enable row level security;
alter table public.lab_assessment_records force row level security;
alter table public.lab_assessment_events enable row level security;
alter table public.lab_assessment_events force row level security;
revoke all on public.lab_assessment_records, public.lab_assessment_events from public, anon, authenticated;

create or replace function public.record_lab_assessment_event(
  p_event_id uuid,
  p_lab_id text,
  p_student_sub text,
  p_student_email text,
  p_student_name text,
  p_roll_number text,
  p_lesson_id text,
  p_event_type text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_inserted integer;
  v_record public.lab_assessment_records%rowtype;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise insufficient_privilege using message = 'service role required';
  end if;
  if p_lab_id is null or p_lab_id <> 'lab-2' or p_event_type is null or p_event_type not in ('attempt', 'skip') or
     p_lesson_id is null or p_lesson_id not in (
       'variables-and-types', 'operators-and-expressions', 'conditionals', 'loops',
       'functions', 'arrow-functions', 'classes', 'arrays', 'objects', 'dom-and-events',
       'script-tag-inline', 'external-script-file', 'modules', 'promises', 'async-await',
       'fetch-api', 'calculator-html', 'calculator-css', 'calculator-js'
     ) or p_student_sub is null or length(p_student_sub) not between 1 and 255 or
     p_student_email is null or length(p_student_email) not between 3 and 320 or
     p_student_name is null or length(p_student_name) not between 1 and 120 or
     (p_roll_number is not null and length(p_roll_number) > 64) then
    raise invalid_parameter_value using message = 'invalid assessment record';
  end if;

  -- Serialize actions for one student and lesson. A late or duplicate client
  -- request cannot add attempts after a recorded skip.
  perform pg_advisory_xact_lock(hashtextextended(p_lab_id || ':' || p_student_sub || ':' || p_lesson_id, 0));
  if p_event_type = 'attempt' and exists (
    select 1 from public.lab_assessment_records
    where lab_id = p_lab_id and student_sub = p_student_sub
      and lesson_id = p_lesson_id and is_skipped
  ) then
    raise invalid_parameter_value using message = 'exercise already skipped';
  end if;

  insert into public.lab_assessment_events (
    event_id, lab_id, student_sub, student_email, student_name, roll_number,
    lesson_id, event_type, occurred_at
  ) values (
    p_event_id, p_lab_id, p_student_sub, p_student_email, p_student_name,
    nullif(p_roll_number, ''), p_lesson_id, p_event_type, v_now
  ) on conflict (event_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 1 then
    insert into public.lab_assessment_records as existing_row (
      lab_id, student_sub, student_email, student_name, roll_number,
      lesson_id, attempt_count, is_skipped, first_attempt_at,
      last_attempt_at, skipped_at, updated_at
    ) values (
      p_lab_id, p_student_sub, p_student_email, p_student_name,
      nullif(p_roll_number, ''), p_lesson_id,
      case when p_event_type = 'attempt' then 1 else 0 end,
      p_event_type = 'skip',
      case when p_event_type = 'attempt' then v_now else null end,
      case when p_event_type = 'attempt' then v_now else null end,
      case when p_event_type = 'skip' then v_now else null end,
      v_now
    ) on conflict (lab_id, student_sub, lesson_id) do update set
      student_email = excluded.student_email,
      student_name = excluded.student_name,
      roll_number = excluded.roll_number,
      attempt_count = existing_row.attempt_count + case when p_event_type = 'attempt' then 1 else 0 end,
      is_skipped = existing_row.is_skipped or (p_event_type = 'skip'),
      first_attempt_at = coalesce(existing_row.first_attempt_at, excluded.first_attempt_at),
      last_attempt_at = coalesce(excluded.last_attempt_at, existing_row.last_attempt_at),
      skipped_at = coalesce(existing_row.skipped_at, excluded.skipped_at),
      updated_at = v_now;
  end if;

  select * into v_record from public.lab_assessment_records
  where lab_id = p_lab_id and student_sub = p_student_sub and lesson_id = p_lesson_id;
  return jsonb_build_object('attempt_count', v_record.attempt_count, 'is_skipped', v_record.is_skipped);
end;
$$;

create or replace function public.get_lab_assessment_ledger(
  p_lab_id text,
  p_student_sub text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempts jsonb;
  v_skipped jsonb;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise insufficient_privilege using message = 'service role required';
  end if;
  select coalesce(jsonb_object_agg(lesson_id, attempt_count) filter (where attempt_count > 0), '{}'::jsonb)
    into v_attempts from public.lab_assessment_records
    where lab_id = p_lab_id and student_sub = p_student_sub;
  select coalesce(jsonb_agg(lesson_id order by lesson_id), '[]'::jsonb)
    into v_skipped from public.lab_assessment_records
    where lab_id = p_lab_id and student_sub = p_student_sub and is_skipped;
  return jsonb_build_object('attempts', v_attempts, 'skipped', v_skipped);
end;
$$;

revoke all on function public.record_lab_assessment_event(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.get_lab_assessment_ledger(text, text) from public, anon, authenticated;
grant execute on function public.record_lab_assessment_event(uuid, text, text, text, text, text, text, text) to service_role;
grant execute on function public.get_lab_assessment_ledger(text, text) to service_role;
