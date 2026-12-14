-- Shared, atomic submission reservation. Apply after assessment records migration.
create table if not exists public.lab_submissions (
  lab_id text not null,
  student_sub text not null,
  request_id uuid not null,
  state text not null check (state in ('processing', 'archived')),
  lease_until timestamptz,
  drive_file_id text,
  pdf_sha256 text,
  archived_at timestamptz,
  primary key (lab_id, student_sub)
);
alter table public.lab_submissions enable row level security;
alter table public.lab_submissions force row level security;
revoke all on public.lab_submissions from public, anon, authenticated;

create or replace function public.claim_lab_submission(p_lab_id text, p_student_sub text, p_request_id uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_row public.lab_submissions%rowtype; v_inserted integer;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then raise insufficient_privilege; end if;
  if p_lab_id is distinct from 'lab-2' or nullif(p_student_sub, '') is null or p_request_id is null then raise invalid_parameter_value; end if;
  insert into public.lab_submissions(lab_id, student_sub, request_id, state, lease_until)
    values (p_lab_id, p_student_sub, p_request_id, 'processing', now() + interval '120 seconds')
    on conflict (lab_id, student_sub) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then return 'claimed'; end if;
  select * into v_row from public.lab_submissions
    where lab_id = p_lab_id and student_sub = p_student_sub for update;
  if v_row.state = 'archived' then return 'archived'; end if;
  if v_row.lease_until > now() then return 'busy'; end if;
  update public.lab_submissions set request_id = p_request_id, lease_until = now() + interval '120 seconds'
    where lab_id = p_lab_id and student_sub = p_student_sub;
  return 'claimed';
end; $$;

create or replace function public.finalize_lab_submission(p_lab_id text, p_student_sub text,
  p_request_id uuid, p_drive_file_id text, p_pdf_sha256 text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then raise insufficient_privilege; end if;
  if p_lab_id is distinct from 'lab-2' or nullif(p_student_sub, '') is null or
    p_request_id is null or nullif(p_drive_file_id, '') is null or
    coalesce(p_pdf_sha256 ~ '^[0-9a-f]{64}$', false) = false then raise invalid_parameter_value; end if;
  update public.lab_submissions set state = 'archived', drive_file_id = p_drive_file_id,
    pdf_sha256 = p_pdf_sha256, archived_at = now(), lease_until = null
    where lab_id = p_lab_id and student_sub = p_student_sub and request_id = p_request_id
      and state = 'processing';
  return found;
end; $$;

create or replace function public.release_lab_submission(p_lab_id text, p_student_sub text, p_request_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then raise insufficient_privilege; end if;
  if p_lab_id is distinct from 'lab-2' or nullif(p_student_sub, '') is null or p_request_id is null then raise invalid_parameter_value; end if;
  delete from public.lab_submissions where lab_id = p_lab_id and student_sub = p_student_sub
    and request_id = p_request_id and state = 'processing';
  return found;
end; $$;

revoke all on function public.claim_lab_submission(text,text,uuid) from public, anon, authenticated;
revoke all on function public.finalize_lab_submission(text,text,uuid,text,text) from public, anon, authenticated;
revoke all on function public.release_lab_submission(text,text,uuid) from public, anon, authenticated;
grant execute on function public.claim_lab_submission(text,text,uuid) to service_role;
grant execute on function public.finalize_lab_submission(text,text,uuid,text,text) to service_role;
grant execute on function public.release_lab_submission(text,text,uuid) to service_role;
