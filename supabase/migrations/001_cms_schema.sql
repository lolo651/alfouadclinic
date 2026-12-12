-- Al Fouad clinics: content management schema (site content + bookings)
-- Safe to run on an empty project. Creates nothing destructive.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ============ Admins ============
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.admins a where a.user_id = (select auth.uid())) $$;

create policy "admins read own row or all if admin" on public.admins
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));

-- one-time admin invite codes (hashed)
create table if not exists private.admin_invites (
  id bigint generated always as identity primary key,
  code_hash text not null unique,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  used_by uuid
);

create or replace function public.claim_admin(invite_code text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare inv_id bigint;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from public.admins where user_id = auth.uid()) then return true; end if;
  select id into inv_id from private.admin_invites
   where code_hash = encode(extensions.digest(upper(trim(invite_code)), 'sha256'), 'hex') and used_at is null
   for update;
  if inv_id is null then return false; end if;
  update private.admin_invites set used_at = now(), used_by = auth.uid() where id = inv_id;
  insert into public.admins(user_id) values (auth.uid()) on conflict do nothing;
  return true;
end $$;
revoke execute on function public.claim_admin(text) from public, anon;
grant execute on function public.claim_admin(text) to authenticated;

create or replace function public.create_admin_invite()
returns text language plpgsql security definer set search_path = ''
as $$
declare c text;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  c := upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 10));
  insert into private.admin_invites(code_hash) values (encode(extensions.digest(c, 'sha256'), 'hex'));
  return c;
end $$;
revoke execute on function public.create_admin_invite() from public, anon;
grant execute on function public.create_admin_invite() to authenticated;

create or replace function public.list_admins()
returns table(user_id uuid, email text, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  return query select a.user_id, u.email::text, a.created_at
    from public.admins a join auth.users u on u.id = a.user_id order by a.created_at;
end $$;
revoke execute on function public.list_admins() from public, anon;
grant execute on function public.list_admins() to authenticated;

create or replace function public.remove_admin(target uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if target = auth.uid() then raise exception 'cannot remove yourself'; end if;
  delete from public.admins where user_id = target;
end $$;
revoke execute on function public.remove_admin(uuid) from public, anon;
grant execute on function public.remove_admin(uuid) to authenticated;

-- ============ Site settings (texts, contacts, hours, social, visibility, images) ============
create table if not exists public.site_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.site_settings enable row level security;
create policy "public read settings" on public.site_settings for select to anon, authenticated using (true);
create policy "admin insert settings" on public.site_settings for insert to authenticated with check ((select public.is_admin()));
create policy "admin update settings" on public.site_settings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin delete settings" on public.site_settings for delete to authenticated using ((select public.is_admin()));

-- ============ Content lists ============
create table if not exists public.specialties (
  id bigint generated always as identity primary key,
  name text not null,
  description text not null default '',
  icon text not null default '',
  sort_order int not null default 0,
  is_visible boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.doctors (
  id bigint generated always as identity primary key,
  name text not null,
  title text not null default 'استشاري',
  specialty_id bigint references public.specialties(id) on delete set null,
  qualifications text not null default '',
  bio text not null default '',
  days text not null default '',
  hours text not null default '',
  price text not null default '',
  photo_url text not null default '',
  sort_order int not null default 0,
  is_visible boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists doctors_specialty_idx on public.doctors(specialty_id);

create table if not exists public.offers (
  id bigint generated always as identity primary key,
  title text not null,
  description text not null default '',
  badge text not null default '',
  image_url text not null default '',
  link_text text not null default '',
  link_url text not null default '',
  starts_on date,
  ends_on date,
  sort_order int not null default 0,
  is_visible boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.features (
  id bigint generated always as identity primary key,
  title text not null,
  description text not null default '',
  sort_order int not null default 0,
  is_visible boolean not null default true
);

create table if not exists public.testimonials (
  id bigint generated always as identity primary key,
  name text not null,
  text text not null,
  rating int not null default 5 check (rating between 1 and 5),
  sort_order int not null default 0,
  is_visible boolean not null default true
);

do $$
declare t text;
begin
  foreach t in array array['specialties','doctors','offers','features','testimonials'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "public read visible %1$s" on public.%1$I for select to anon, authenticated using (is_visible or (select public.is_admin()))', t);
    execute format('create policy "admin insert %1$s" on public.%1$I for insert to authenticated with check ((select public.is_admin()))', t);
    execute format('create policy "admin update %1$s" on public.%1$I for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    execute format('create policy "admin delete %1$s" on public.%1$I for delete to authenticated using ((select public.is_admin()))', t);
  end loop;
end $$;

-- ============ Bookings (private: admins only) ============
create table if not exists public.bookings (
  id bigint generated always as identity (start with 1001) primary key,
  patient_name text not null check (char_length(patient_name) between 2 and 120),
  phone text not null check (char_length(phone) between 6 and 30),
  specialty_id bigint references public.specialties(id) on delete set null,
  doctor_id bigint references public.doctors(id) on delete set null,
  preferred_date date,
  preferred_time text not null default '',
  notes text not null default '' check (char_length(notes) <= 1000),
  status text not null default 'new' check (status in ('new','confirmed','done','cancelled')),
  admin_notes text not null default '',
  source text not null default 'website' check (source in ('website','admin','phone','whatsapp')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bookings_doctor_idx on public.bookings(doctor_id);
create index if not exists bookings_specialty_idx on public.bookings(specialty_id);
create index if not exists bookings_created_idx on public.bookings(created_at desc);
alter table public.bookings enable row level security;
create policy "admin read bookings" on public.bookings for select to authenticated using ((select public.is_admin()));
create policy "admin insert bookings" on public.bookings for insert to authenticated with check ((select public.is_admin()));
create policy "admin update bookings" on public.bookings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin delete bookings" on public.bookings for delete to authenticated using ((select public.is_admin()));

create or replace function private.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger bookings_touch before update on public.bookings for each row execute function private.touch_updated_at();

-- Public booking goes only through this function (validates input, light rate limit, returns booking number)
create or replace function public.create_booking(
  p_name text, p_phone text, p_specialty_id bigint default null, p_doctor_id bigint default null,
  p_date date default null, p_time text default '', p_notes text default '')
returns bigint language plpgsql security definer set search_path = ''
as $$
declare new_id bigint; clean_phone text;
begin
  clean_phone := regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g');
  if char_length(trim(coalesce(p_name,''))) < 2 then raise exception 'invalid name'; end if;
  if char_length(clean_phone) < 8 then raise exception 'invalid phone'; end if;
  if p_date is not null and p_date < current_date then raise exception 'invalid date'; end if;
  if (select count(*) from public.bookings where phone = clean_phone and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many bookings';
  end if;
  if (select count(*) from public.bookings where created_at > now() - interval '1 minute') >= 20 then
    raise exception 'busy';
  end if;
  insert into public.bookings(patient_name, phone, specialty_id, doctor_id, preferred_date, preferred_time, notes, source)
  values (left(trim(p_name),120), clean_phone, p_specialty_id, p_doctor_id, p_date, left(coalesce(p_time,''),60), left(coalesce(p_notes,''),1000), 'website')
  returning id into new_id;
  return new_id;
end $$;
revoke execute on function public.create_booking(text,text,bigint,bigint,date,text,text) from public;
grant execute on function public.create_booking(text,text,bigint,bigint,date,text,text) to anon, authenticated;

-- ============ Storage bucket for images ============
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-media', 'site-media', true, 5242880, array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do nothing;

create policy "admin read site-media" on storage.objects for select to authenticated using (bucket_id = 'site-media' and (select public.is_admin()));
create policy "admin upload site-media" on storage.objects for insert to authenticated with check (bucket_id = 'site-media' and (select public.is_admin()));
create policy "admin update site-media" on storage.objects for update to authenticated using (bucket_id = 'site-media' and (select public.is_admin()));
create policy "admin delete site-media" on storage.objects for delete to authenticated using (bucket_id = 'site-media' and (select public.is_admin()));
