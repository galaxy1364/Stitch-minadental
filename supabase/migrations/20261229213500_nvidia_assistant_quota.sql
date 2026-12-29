create table public.nvidia_assistant_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  request_count integer not null default 0 check (request_count between 0 and 20),
  primary key (user_id, usage_date)
);

alter table public.nvidia_assistant_usage enable row level security;
revoke all on public.nvidia_assistant_usage from public, anon, authenticated;

create or replace function public.consume_nvidia_assistant_quota()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  accepted boolean;
begin
  if current_user_id is null then
    return false;
  end if;

  if not exists (
    select 1
    from public.clinic_members member
    where member.user_id = current_user_id
  ) then
    return false;
  end if;

  insert into public.nvidia_assistant_usage (user_id, usage_date, request_count)
  values (current_user_id, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, usage_date)
  do update
    set request_count = public.nvidia_assistant_usage.request_count + 1
    where public.nvidia_assistant_usage.request_count < 20
  returning true into accepted;

  return coalesce(accepted, false);
end;
$$;

revoke all on function public.consume_nvidia_assistant_quota() from public, anon;
grant execute on function public.consume_nvidia_assistant_quota() to authenticated;
