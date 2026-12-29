create extension if not exists pgcrypto;
create extension if not exists btree_gist;

create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

create table public.clinic_members (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'dentist', 'receptionist')),
  created_at timestamptz not null default now(),
  primary key (clinic_id, user_id)
);

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null check (length(trim(last_name)) > 0),
  phone text not null check (length(trim(phone)) > 0),
  birth_date date,
  allergies text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, id)
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null,
  provider_name text not null check (length(trim(provider_name)) > 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'confirmed', 'cancelled', 'completed')),
  notes text not null default '',
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (clinic_id, patient_id)
    references public.patients(clinic_id, id) on delete restrict,
  check (ends_at > starts_at),
  exclude using gist (
    clinic_id with =,
    provider_name with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status in ('scheduled', 'confirmed'))
);

create index patients_clinic_name_idx
  on public.patients (clinic_id, last_name, first_name);
create index appointments_clinic_starts_idx
  on public.appointments (clinic_id, starts_at);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger patients_set_updated_at
before update on public.patients
for each row execute function public.set_updated_at();

create trigger appointments_set_updated_at
before update on public.appointments
for each row execute function public.set_updated_at();

create or replace function public.set_appointment_creator()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_by = (select auth.uid());
  return new;
end;
$$;

create trigger appointments_set_creator
before insert on public.appointments
for each row execute function public.set_appointment_creator();

create or replace function public.is_clinic_member(target_clinic_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.clinic_members member
    where member.clinic_id = target_clinic_id
      and member.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_clinic_admin(target_clinic_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.clinic_members member
    where member.clinic_id = target_clinic_id
      and member.user_id = (select auth.uid())
      and member.role in ('owner', 'admin')
  );
$$;

revoke all on function public.is_clinic_member(uuid) from public, anon;
revoke all on function public.is_clinic_admin(uuid) from public, anon;
grant execute on function public.is_clinic_member(uuid) to authenticated;
grant execute on function public.is_clinic_admin(uuid) to authenticated;

alter table public.clinics enable row level security;
alter table public.clinic_members enable row level security;
alter table public.patients enable row level security;
alter table public.appointments enable row level security;

create policy "members can read their clinics"
  on public.clinics for select to authenticated
  using (public.is_clinic_member(id));

create policy "users can read their own memberships"
  on public.clinic_members for select to authenticated
  using (user_id = (select auth.uid()));

create policy "members can read clinic patients"
  on public.patients for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy "members can create clinic patients"
  on public.patients for insert to authenticated
  with check (public.is_clinic_member(clinic_id));

create policy "members can update clinic patients"
  on public.patients for update to authenticated
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

create policy "admins can delete clinic patients"
  on public.patients for delete to authenticated
  using (public.is_clinic_admin(clinic_id));

create policy "members can read clinic appointments"
  on public.appointments for select to authenticated
  using (public.is_clinic_member(clinic_id));

create policy "members can create clinic appointments"
  on public.appointments for insert to authenticated
  with check (public.is_clinic_member(clinic_id));

create policy "members can update clinic appointments"
  on public.appointments for update to authenticated
  using (public.is_clinic_member(clinic_id))
  with check (public.is_clinic_member(clinic_id));

create policy "admins can delete clinic appointments"
  on public.appointments for delete to authenticated
  using (public.is_clinic_admin(clinic_id));

grant select on public.clinics, public.clinic_members to authenticated;
grant select, insert, update, delete on public.patients, public.appointments to authenticated;
