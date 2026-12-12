-- =====================================================================
-- عيادات الفؤاد – قاعدة بيانات لوحة التحكم (النسخة النهائية للمراجعة)
-- * لا يحتوي على أي أمر حذف أو مسح جداول، وكل أمر تعديل بيانات فيه شرط WHERE.
-- * آمن لإعادة التنفيذ: كل جدول/سياسة/عمود بيتعمل فقط لو مش موجود، والبيانات الأولية بتتضاف فقط لو الجدول فاضي.
-- * "الحذف" من لوحة التحكم = أرشفة قابلة للاسترجاع.
-- * مفيش أي مفتاح service_role في الموقع؛ الموقع بيستخدم المفتاح العام (publishable) فقط والحماية كلها بـ RLS.
-- =====================================================================

-- ================= 0) فحوصات قبل أي تغيير =================
-- التأكد من وجود وتفعيل pgcrypto (مطلوب للتشفير والأكواد العشوائية)
create extension if not exists pgcrypto with schema extensions;
do $$ begin
  if not exists (select 1 from pg_extension where extname = 'pgcrypto') then
    raise exception 'pgcrypto is not available – stopping without changes';
  end if;
  perform extensions.gen_random_bytes(4);
  perform extensions.digest('test', 'sha256');
end $$;

-- فحص ومعالجة السياسات القديمة: أي سياسة RLS مش من ضمن سياسات النظام ده على جداول المرضى أو الصلاحيات أو المحتوى
-- بيتم "تحييدها" (بدون حذف): بتتعدل عشان تبقى للمسؤول فقط، فمستحيل تفتح وصول لغير المسؤول.
create or replace function public.is_admin()
returns boolean language plpgsql stable security definer set search_path = ''
as $$ begin
  if to_regclass('public.admins') is null then return false; end if;
  return exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active);
end $$;
do $$
declare p record;
begin
  for p in
    select tablename, policyname, cmd from pg_policies
    where schemaname = 'public'
      and tablename in ('bookings','admins','site_settings','specialties','doctors','offers','features','testimonials')
      and policyname not in ('admins: read own row, admins read all', 'settings: public read', 'settings: admin insert', 'settings: admin edit', 'specialties: public read', 'specialties: admin insert', 'specialties: admin edit', 'doctors: public read', 'doctors: admin insert', 'doctors: admin edit', 'offers: public read', 'offers: admin insert', 'offers: admin edit', 'features: public read', 'features: admin insert', 'features: admin edit', 'testimonials: public read', 'testimonials: admin insert', 'testimonials: admin edit', 'bookings: admin read', 'bookings: admin insert', 'bookings: admin edit')
  loop
    raise notice 'Neutralizing unknown policy % on %', p.policyname, p.tablename;
    if p.cmd = 'INSERT' then
      execute format('alter policy %I on public.%I to authenticated with check ((select public.is_admin()))', p.policyname, p.tablename);
    elsif p.cmd in ('SELECT') or p.cmd not in ('UPDATE','ALL') then
      execute format('alter policy %I on public.%I to authenticated using ((select public.is_admin()))', p.policyname, p.tablename);
    else
      execute format('alter policy %I on public.%I to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', p.policyname, p.tablename);
    end if;
  end loop;
end $$;

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon;
revoke all on schema private from authenticated;

-- ================= 1) المسؤولين =================
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

create table if not exists private.admin_invites (
  id bigint generated always as identity primary key,
  code_hash text not null unique,
  note text not null default '',
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now(),
  used_at timestamptz,
  used_by uuid
);

create table if not exists private.admin_claim_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  succeeded boolean not null,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active) $$;

-- تفعيل الحساب كمسؤول بكود دعوة: الكود يُستخدم مرة واحدة، صالح 7 أيام، وحد أقصى 5 محاولات خاطئة في الساعة
create or replace function public.claim_admin(invite_code text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare inv_id bigint; uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  if exists (select 1 from public.admins where user_id = uid and active) then return true; end if;
  if (select count(*) from private.admin_claim_attempts
       where user_id = uid and not succeeded and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many attempts';
  end if;
  select id into inv_id from private.admin_invites
   where code_hash = encode(extensions.digest(upper(regexp_replace(coalesce(invite_code,''), '[^0-9A-Za-z]', '', 'g')), 'sha256'), 'hex')
     and used_at is null and expires_at > now()
   for update;
  insert into private.admin_claim_attempts(user_id, succeeded) values (uid, inv_id is not null);
  if inv_id is null then return false; end if;
  update private.admin_invites set used_at = now(), used_by = uid where id = inv_id;
  insert into public.admins(user_id, active) values (uid, true)
    on conflict (user_id) do update set active = true where public.admins.user_id = excluded.user_id;
  return true;
end $$;

create or replace function public.create_admin_invite()
returns text language plpgsql security definer set search_path = ''
as $$
declare c text;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  c := upper(encode(extensions.gen_random_bytes(10), 'hex'));
  insert into private.admin_invites(code_hash, note) values (encode(extensions.digest(c, 'sha256'), 'hex'), 'created by ' || auth.uid()::text);
  return c;
end $$;

create or replace function public.list_admins()
returns table(user_id uuid, email text, active boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  return query select a.user_id, u.email::text, a.active, a.created_at
    from public.admins a join auth.users u on u.id = a.user_id order by a.created_at;
end $$;

create or replace function public.set_admin_active(target uuid, is_active boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if target = auth.uid() then raise exception 'cannot change yourself'; end if;
  update public.admins set active = is_active where user_id = target;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'admins' and policyname = 'admins: read own row, admins read all') then
    create policy "admins: read own row, admins read all" on public.admins for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
  end if;
end $$;

-- ================= 2) إعدادات ونصوص الموقع =================
create table if not exists public.site_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.site_settings enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'site_settings' and policyname = 'settings: public read') then
    create policy "settings: public read" on public.site_settings for select to anon, authenticated using (true);
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'site_settings' and policyname = 'settings: admin insert') then
    create policy "settings: admin insert" on public.site_settings for insert to authenticated with check ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'site_settings' and policyname = 'settings: admin edit') then
    create policy "settings: admin edit" on public.site_settings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;

-- ================= 3) محتوى الموقع =================
create table if not exists public.specialties (
  id bigint generated always as identity primary key,
  name text not null,
  description text not null default '',
  icon text not null default '',
  sort_order int not null default 0,
  is_visible boolean not null default true,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.doctors (
  id bigint generated always as identity primary key,
  name text not null,
  title text not null default 'استشاري',
  specialty_id bigint references public.specialties(id),
  qualifications text not null default '',
  bio text not null default '',
  days text not null default '',
  hours text not null default '',
  price text not null default '',
  photo_url text not null default '',
  sort_order int not null default 0,
  is_visible boolean not null default true,
  archived boolean not null default false,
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
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.features (
  id bigint generated always as identity primary key,
  title text not null,
  description text not null default '',
  sort_order int not null default 0,
  is_visible boolean not null default true,
  archived boolean not null default false
);
create table if not exists public.testimonials (
  id bigint generated always as identity primary key,
  name text not null,
  text text not null,
  rating int not null default 5 check (rating between 1 and 5),
  sort_order int not null default 0,
  is_visible boolean not null default true,
  archived boolean not null default false
);

alter table public.specialties enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'specialties' and policyname = 'specialties: public read') then
    create policy "specialties: public read" on public.specialties for select to anon, authenticated using ((is_visible and not archived) or (select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'specialties' and policyname = 'specialties: admin insert') then
    create policy "specialties: admin insert" on public.specialties for insert to authenticated with check ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'specialties' and policyname = 'specialties: admin edit') then
    create policy "specialties: admin edit" on public.specialties for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;
alter table public.doctors enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'doctors' and policyname = 'doctors: public read') then
    create policy "doctors: public read" on public.doctors for select to anon, authenticated using ((is_visible and not archived) or (select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'doctors' and policyname = 'doctors: admin insert') then
    create policy "doctors: admin insert" on public.doctors for insert to authenticated with check ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'doctors' and policyname = 'doctors: admin edit') then
    create policy "doctors: admin edit" on public.doctors for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;
alter table public.offers enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'offers' and policyname = 'offers: public read') then
    create policy "offers: public read" on public.offers for select to anon, authenticated using ((is_visible and not archived) or (select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'offers' and policyname = 'offers: admin insert') then
    create policy "offers: admin insert" on public.offers for insert to authenticated with check ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'offers' and policyname = 'offers: admin edit') then
    create policy "offers: admin edit" on public.offers for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;
alter table public.features enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'features' and policyname = 'features: public read') then
    create policy "features: public read" on public.features for select to anon, authenticated using ((is_visible and not archived) or (select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'features' and policyname = 'features: admin insert') then
    create policy "features: admin insert" on public.features for insert to authenticated with check ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'features' and policyname = 'features: admin edit') then
    create policy "features: admin edit" on public.features for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;
alter table public.testimonials enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'testimonials' and policyname = 'testimonials: public read') then
    create policy "testimonials: public read" on public.testimonials for select to anon, authenticated using ((is_visible and not archived) or (select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'testimonials' and policyname = 'testimonials: admin insert') then
    create policy "testimonials: admin insert" on public.testimonials for insert to authenticated with check ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'testimonials' and policyname = 'testimonials: admin edit') then
    create policy "testimonials: admin edit" on public.testimonials for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;

-- ================= 4) الحجوزات (بيانات مرضى – للمسؤول فقط) =================
create table if not exists public.bookings (
  id bigint generated always as identity (start with 1001) primary key,
  patient_name text not null check (char_length(patient_name) between 2 and 120),
  phone text not null check (char_length(phone) between 6 and 30),
  specialty_id bigint references public.specialties(id),
  doctor_id bigint references public.doctors(id),
  preferred_date date,
  preferred_time text not null default '',
  notes text not null default '' check (char_length(notes) <= 1000),
  status text not null default 'new' check (status in ('new','confirmed','done','cancelled')),
  admin_notes text not null default '',
  source text not null default 'website' check (source in ('website','admin','phone','whatsapp')),
  client_hash text not null default '',
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bookings_doctor_idx on public.bookings(doctor_id);
create index if not exists bookings_specialty_idx on public.bookings(specialty_id);
create index if not exists bookings_created_idx on public.bookings(created_at desc);
create index if not exists bookings_phone_idx on public.bookings(phone, created_at desc);
create index if not exists bookings_client_idx on public.bookings(client_hash, created_at desc);
alter table public.bookings enable row level security;


do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bookings' and policyname = 'bookings: admin read') then
    create policy "bookings: admin read" on public.bookings for select to authenticated using ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bookings' and policyname = 'bookings: admin insert') then
    create policy "bookings: admin insert" on public.bookings for insert to authenticated with check ((select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bookings' and policyname = 'bookings: admin edit') then
    create policy "bookings: admin edit" on public.bookings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create or replace trigger bookings_touch before update on public.bookings
  for each row execute function public.touch_updated_at();

-- الحجز من الموقع: الطريق الوحيد لإضافة حجز من الزائر.
-- الدالة دي مقفولة على الزوار تمامًا؛ بينفّذها بس خادم Supabase (Edge Function "create-booking")
-- بعد ما يتحقق من CAPTCHA (Cloudflare Turnstile) من جهة الخادم.
create or replace function public.create_booking(
  p_client text, p_name text, p_phone text, p_specialty_id bigint default null, p_doctor_id bigint default null,
  p_date date default null, p_time text default '', p_notes text default '')
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  new_id bigint; ph text; nm text; doc_spec bigint;
  client text := encode(extensions.digest(coalesce(nullif(p_client, ''), 'unknown'), 'sha256'), 'hex');
begin
  -- Transaction lock: كل الحجوزات بتتراجع واحدة واحدة، فالطلبات المتزامنة مش بتقدر تعدّي الحدود
  perform pg_advisory_xact_lock(hashtext('alfouad-create-booking'));

  nm := btrim(regexp_replace(coalesce(p_name,''), '[[:space:]]+', ' ', 'g'));
  if char_length(nm) < 3 or char_length(nm) > 120 or nm !~ '^[[:alpha:][:space:].''-]+$' then raise exception 'invalid name'; end if;

  -- رقم مصري: موبايل 01xxxxxxxxx أو أرضي 02xxxxxxxx (بيقبل +20 / 0020 والأرقام العربي)
  ph := translate(coalesce(p_phone,''), '٠١٢٣٤٥٦٧٨٩', '0123456789');
  ph := regexp_replace(ph, '[^0-9]', '', 'g');
  if ph like '0020%' then ph := '0' || substr(ph, 5);
  elsif ph like '20%' and char_length(ph) = 12 then ph := '0' || substr(ph, 3); end if;
  if ph !~ '^0(1[0125][0-9]{8}|2[0-9]{8})$' then raise exception 'invalid phone'; end if;

  if p_date is not null and (p_date < current_date or p_date > current_date + 90) then raise exception 'invalid date'; end if;
  if char_length(coalesce(p_notes,'')) > 1000 or char_length(coalesce(p_time,'')) > 60 then raise exception 'too long'; end if;

  if p_specialty_id is not null and not exists (select 1 from public.specialties where id = p_specialty_id and is_visible and not archived) then
    raise exception 'invalid specialty'; end if;
  if p_doctor_id is not null then
    select specialty_id into doc_spec from public.doctors where id = p_doctor_id and is_visible and not archived;
    if not found then raise exception 'invalid doctor'; end if;
    if p_specialty_id is not null and doc_spec is distinct from p_specialty_id then raise exception 'invalid doctor'; end if;
  end if;

  -- منع التكرار والحجوزات الوهمية
  if exists (select 1 from public.bookings where phone = ph and status in ('new','confirmed') and not archived
             and coalesce(doctor_id,0) = coalesce(p_doctor_id,0) and coalesce(preferred_date, current_date) = coalesce(p_date, current_date)
             and created_at > now() - interval '7 days') then
    raise exception 'duplicate booking'; end if;
  if (select count(*) from public.bookings where phone = ph and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many bookings'; end if;
  if (select count(*) from public.bookings where client_hash = client and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many bookings'; end if;
  if (select count(*) from public.bookings where created_at > now() - interval '1 minute') >= 20 then
    raise exception 'busy'; end if;

  insert into public.bookings(patient_name, phone, specialty_id, doctor_id, preferred_date, preferred_time, notes, source, client_hash)
  values (nm, ph, p_specialty_id, p_doctor_id, p_date, coalesce(p_time,''), coalesce(p_notes,''), 'website', client)
  returning id into new_id;
  return new_id;
end $$;

-- ================= 5) صلاحيات الجداول (صريحة) =================
-- Supabase بيدي الأدوار العامة صلاحيات افتراضية على الجداول الجديدة (منها صلاحيات خطرة بتتخطى RLS)،
-- فبنسحب كل حاجة ونرجّع اللازم بس.
revoke all on table public.admins, public.site_settings, public.specialties, public.doctors, public.offers,
  public.features, public.testimonials, public.bookings from public, anon, authenticated;
grant select on table public.site_settings, public.specialties, public.doctors, public.offers, public.features, public.testimonials to anon, authenticated;
grant insert, update on table public.site_settings, public.specialties, public.doctors, public.offers, public.features, public.testimonials to authenticated;
grant select on table public.admins to authenticated;
grant select, insert, update on table public.bookings to authenticated;
grant select, insert, update on table public.admins, public.site_settings, public.specialties, public.doctors, public.offers,
  public.features, public.testimonials, public.bookings to service_role;

-- ================= 6) صلاحيات تنفيذ الدوال (صريحة) =================
revoke execute on function public.is_admin() from public;
revoke execute on function public.claim_admin(text) from public;
revoke execute on function public.create_admin_invite() from public;
revoke execute on function public.list_admins() from public;
revoke execute on function public.set_admin_active(uuid, boolean) from public;
revoke execute on function public.touch_updated_at() from public;
revoke execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) from public;

revoke execute on function public.claim_admin(text) from anon;
revoke execute on function public.create_admin_invite() from anon;
revoke execute on function public.list_admins() from anon;
revoke execute on function public.set_admin_active(uuid, boolean) from anon;
revoke execute on function public.touch_updated_at() from anon;
revoke execute on function public.touch_updated_at() from authenticated;

grant execute on function public.is_admin() to anon, authenticated;            -- مطلوبة داخل سياسات RLS
revoke execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) from anon;
revoke execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) from authenticated;
grant execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) to service_role;   -- الخادم فقط (بعد CAPTCHA)
grant execute on function public.claim_admin(text) to authenticated;
grant execute on function public.create_admin_invite() to authenticated;    -- وجوه الدالة تتأكد إنه مسؤول
grant execute on function public.list_admins() to authenticated;            -- وجوه الدالة تتأكد إنه مسؤول
grant execute on function public.set_admin_active(uuid, boolean) to authenticated; -- وجوه الدالة تتأكد إنه مسؤول

-- ================= 7) تخزين صور الموقع والأطباء فقط =================
-- bucket عام للقراءة (عشان الصور تظهر على الموقع)، صور فقط، حد أقصى 5 ميجا، والرفع للمسؤول فقط
-- وفي فولدرات محددة: site (اللوجو والصور الرئيسية) / doctors / offers. مفيش أي بيانات مرضى في التخزين.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-media', 'site-media', true, 5242880, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'site-media: admin list') then
    create policy "site-media: admin list" on storage.objects for select to authenticated using (bucket_id = 'site-media' and (select public.is_admin()));
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'site-media: admin upload') then
    create policy "site-media: admin upload" on storage.objects for insert to authenticated with check (bucket_id = 'site-media' and (select public.is_admin()) and (storage.foldername(name))[1] in ('site','doctors','offers'));
  end if;
end $$;

-- ================= 8) البيانات الأولية = محتوى الموقع الحالي بالظبط (تتضاف فقط لو مش موجودة) =================
insert into public.site_settings(key, value) values
  ('address', 'شارع الهرم، الجيزة، مصر'),
  ('phone', '01096977079'),
  ('brand_name', 'عيادات الفؤاد التخصصية'),
  ('brand_name_en', 'AL FOUAD SPECIALIZED CLINICS'),
  ('hero_eyebrow', 'نخبة من الأطباء الاستشاريين'),
  ('hero_title', 'عيادات الفؤاد التخصصية..'),
  ('hero_subtitle', 'رعايتك الطبية تبدأ من هنا'),
  ('hero_text', 'نقدم لكم رعاية طبية متكاملة من خلال نخبة من الأطباء الاستشاريين في مختلف التخصصات، مع الحرص على تقديم أفضل مستوى من الخدمة والاهتمام براحة المريض'),
  ('hero_cta', 'احجز موعدك الآن'),
  ('hero_point_1', 'جميع الأطباء استشاريون'),
  ('hero_point_2', 'حجز إلكتروني فوري'),
  ('hero_point_3', 'موقع مميز بشارع الهرم'),
  ('hero_card1_title', 'أطباء استشاريون'),
  ('hero_card1_text', 'خبرات طويلة في كل تخصص'),
  ('hero_card2_title', 'احجز في دقيقة'),
  ('hero_card2_text', 'مواعيد متاحة يوميًا'),
  ('hero_card3_title', 'رضا المرضى أولويتنا'),
  ('stat_1_label', 'طبيب استشاري'),
  ('stat_1_value', '+15'),
  ('stat_2_label', 'تخصص طبي'),
  ('stat_2_value', '+12'),
  ('stat_3_label', 'مريض سعيد'),
  ('stat_3_value', '+20,000'),
  ('stat_4_label', 'سنوات من الخبرة'),
  ('stat_4_value', '+10'),
  ('about_box1_title', 'أطباء استشاريون'),
  ('about_box1_text', 'في جميع التخصصات'),
  ('about_box2_title', 'مواعيد منظمة'),
  ('about_box2_text', 'انتظار أقل وراحة أكبر'),
  ('about_box3_title', 'خصوصية تامة'),
  ('about_box3_text', 'لبياناتك الطبية'),
  ('about_box4_title', 'رعاية إنسانية'),
  ('about_box4_text', 'اهتمام بكل التفاصيل'),
  ('about_badge_value', '100%'),
  ('about_badge_text', 'أطباء بدرجة استشاري'),
  ('about_eyebrow', 'من نحن'),
  ('about_title', 'صرح طبي متكامل في قلب الجيزة'),
  ('about_text', 'عيادات الفؤاد التخصصية مجمع عيادات متخصصة بشارع الهرم يضم نخبة من الأطباء الاستشاريين في مختلف التخصصات الطبية، نعمل بروح الفريق الواحد لنقدم لكل مريض تشخيصًا دقيقًا وخطة علاج واضحة في بيئة مريحة وآمنة، مع نظام مواعيد منظم يحترم وقتك.'),
  ('about_point_1', 'تشخيص دقيق وخطة علاج واضحة'),
  ('about_point_2', 'أحدث البروتوكولات العلاجية'),
  ('about_point_3', 'بيئة نظيفة ومعقمة'),
  ('about_point_4', 'متابعة مستمرة بعد الكشف'),
  ('about_button', 'تعرّف علينا أكثر'),
  ('specialties_eyebrow', 'التخصصات الطبية'),
  ('specialties_title', 'تخصصات طبية متكاملة تحت سقف واحد'),
  ('specialties_text', 'نخبة من الاستشاريين في أهم التخصصات الطبية، لتحصل على التشخيص والعلاج المناسب في مكان واحد.'),
  ('doctors_eyebrow', 'أطباؤنا'),
  ('doctors_title', 'نخبة من الأطباء الاستشاريين'),
  ('doctors_text', 'جميع أطباء عيادات الفؤاد بدرجة استشاري، بخبرات علمية وعملية واسعة.'),
  ('doctors_button', 'جميع الأطباء'),
  ('features_eyebrow', 'لماذا عيادات الفؤاد؟'),
  ('features_title', 'مميزات تجعلنا اختيارك الأول'),
  ('booking_eyebrow', 'الحجز الإلكتروني'),
  ('booking_title', 'احجز موعدك في 4 خطوات بسيطة'),
  ('step_1_title', 'اختر التخصص'),
  ('step_1_text', 'حدد التخصص الطبي المناسب لحالتك.'),
  ('step_2_title', 'اختر الطبيب'),
  ('step_2_text', 'اختر الطبيب الاستشاري المفضل لك.'),
  ('step_3_title', 'اختر الموعد'),
  ('step_3_text', 'اختر اليوم والساعة من المواعيد المتاحة.'),
  ('step_4_title', 'أكد الحجز'),
  ('step_4_text', 'أدخل بياناتك واستلم رقم الحجز فورًا.'),
  ('booking_cta', 'ابدأ الحجز الآن'),
  ('testimonials_eyebrow', 'آراء المرضى'),
  ('testimonials_title', 'ثقة مرضانا هي سر نجاحنا'),
  ('testimonials_button', 'كل الآراء وشاركنا تجربتك'),
  ('contact_eyebrow', 'الموقع والتواصل'),
  ('contact_title', 'زورونا أو تواصلوا معنا'),
  ('contact_text', 'نسعد بخدمتكم في شارع الهرم، الجيزة، مصر'),
  ('contact_phone_label', 'الهاتف والحجز'),
  ('contact_whatsapp_label', 'واتساب'),
  ('contact_whatsapp_text', 'راسلنا مباشرة'),
  ('contact_address_label', 'العنوان'),
  ('contact_form_title', 'أرسل استفسارك'),
  ('footer_cta_title', 'صحتك تستحق الأفضل'),
  ('footer_cta_text', 'احجز الآن مع نخبة من الأطباء الاستشاريين في عيادات الفؤاد التخصصية'),
  ('footer_about', 'رعاية طبية متكاملة على يد نخبة من الأطباء الاستشاريين في مختلف التخصصات، في قلب شارع الهرم بالجيزة.'),
  ('hours_days', 'السبت – الخميس'),
  ('hours_time', 'من 12 ظهرًا حتى 11 مساءً'),
  ('hours_off_days', 'الجمعة'),
  ('hours_off_time', 'إجازة (أو حسب جدول الأطباء)'),
  ('offers_eyebrow', 'العروض'),
  ('offers_title', 'عروض وإعلانات العيادات'),
  ('offers_text', 'تابع أحدث العروض والخصومات المتاحة لفترة محدودة.'),
  ('booking_form_title', 'احجز أونلاين الآن'),
  ('booking_form_text', 'املأ البيانات وهنتواصل معاك لتأكيد الموعد.'),
  ('whatsapp', '201096977079'),
  ('whatsapp_message', 'مرحبًا، أود حجز موعد في عيادات الفؤاد التخصصية'),
  ('map_query', 'شارع الهرم، الجيزة، مصر'),
  ('logo_url', ''),
  ('hero_image_url', ''),
  ('social_facebook', ''),
  ('social_instagram', ''),
  ('social_tiktok', ''),
  ('social_youtube', ''),
  ('social_x', ''),
  ('social_linkedin', ''),
  ('site_title', 'عيادات الفؤاد التخصصية | شارع الهرم – الجيزة'),
  ('meta_description', 'عيادات الفؤاد التخصصية بشارع الهرم – الجيزة: نخبة من الأطباء الاستشاريين في الباطنة والقلب والعظام والجلدية والنساء والأنف والأذن وغيرها. احجز موعدك أونلاين أو اتصل 01096977079.'),
  ('show_stats', 'false'),
  ('turnstile_site_key', '0x4AAAAAAGsh7-6iS70RvhFw'),
  ('show_topbar', 'true'),
  ('show_hero', 'true'),
  ('show_offers', 'true'),
  ('show_about', 'true'),
  ('show_specialties', 'true'),
  ('show_doctors', 'true'),
  ('show_features', 'true'),
  ('show_booking', 'true'),
  ('show_booking_form', 'false'),
  ('show_testimonials', 'true'),
  ('show_contact', 'true'),
  ('show_map', 'true'),
  ('show_floating_buttons', 'true')
on conflict (key) do nothing;
insert into public.specialties(name, description, icon, sort_order)
select * from (values
  ('الباطنة العامة', 'تشخيص وعلاج أمراض الباطنة والضغط والحميات ومتابعة الأمراض المزمنة بخطة علاج متكاملة.', 'stethoscope', 1),
  ('القلب والأوعية الدموية', 'رعاية متخصصة لصحة القلب تشمل التشخيص المبكر وعلاج أمراض القلب والشرايين وارتفاع ضغط الدم.', 'heart-pulse', 2),
  ('العظام والمفاصل', 'علاج إصابات وآلام العظام والمفاصل والعمود الفقري والإصابات الرياضية.', 'bone', 3),
  ('الجلدية والتجميل', 'تشخيص وعلاج الأمراض الجلدية ومشاكل الشعر والأظافر وأحدث جلسات التجميل غير الجراحي.', 'sparkles', 4),
  ('النساء والتوليد', 'رعاية صحة المرأة في جميع المراحل، ومتابعة الحمل والولادة وعلاج تأخر الإنجاب.', 'flower', 5),
  ('الأنف والأذن والحنجرة', 'تشخيص وعلاج أمراض الأنف والجيوب الأنفية والأذن والحنجرة ومشاكل السمع.', 'ear', 6),
  ('المخ والأعصاب', 'تشخيص وعلاج أمراض الجهاز العصبي والصداع المزمن والصرع وآلام الأعصاب.', 'brain', 7),
  ('المسالك البولية', 'علاج أمراض الكلى والمسالك البولية والبروستاتا وأمراض الذكورة.', 'droplets', 8)
) v(name, description, icon, sort_order)
where not exists (select 1 from public.specialties);
-- الأطباء وآراء المرضى: بيانات مبدئية (مش مؤكدة) فبتتضاف مخفية (is_visible = false)، ومش هتظهر على الموقع إلا لما تراجعيها وتفعّليها من لوحة التحكم.
insert into public.doctors(name, specialty_id, qualifications, days, price, sort_order, is_visible)
select v.name, (select s.id from public.specialties s where s.name = v.spec order by s.id limit 1), v.qual, v.days, v.price, v.sort_order, false
from (values
  ('د. أحمد عبد الرحمن', 'الباطنة العامة', 'دكتوراه الأمراض الباطنة – جامعة القاهرة', 'السبت، الإثنين، الأربعاء', '٤٠٠ ج.م', 1),
  ('د. منى السيد', 'الباطنة العامة', 'دكتوراه الأمراض الباطنة – جامعة عين شمس', 'السبت، الأحد، الثلاثاء، الخميس', '٣٥٠ ج.م', 2),
  ('د. خالد مصطفى', 'القلب والأوعية الدموية', 'دكتوراه أمراض القلب والأوعية الدموية – جامعة القاهرة', 'الأحد، الثلاثاء، الخميس', '٥٠٠ ج.م', 3),
  ('د. هشام فاروق', 'العظام والمفاصل', 'دكتوراه جراحة العظام – جامعة القاهرة', 'السبت، الإثنين، الأربعاء', '٤٥٠ ج.م', 4),
  ('د. ريهام عادل', 'الجلدية والتجميل', 'دكتوراه الأمراض الجلدية والتناسلية – جامعة عين شمس', 'الإثنين، الأربعاء، الجمعة', '٤٠٠ ج.م', 5),
  ('د. سارة محمود', 'النساء والتوليد', 'دكتوراه أمراض النساء والتوليد – جامعة القاهرة', 'الأحد، الثلاثاء، الخميس', '٤٥٠ ج.م', 6),
  ('د. عمرو حسن', 'الأنف والأذن والحنجرة', 'دكتوراه الأنف والأذن والحنجرة – جامعة عين شمس', 'السبت، الأحد، الثلاثاء، الخميس', '٤٠٠ ج.م', 7),
  ('د. ياسر إبراهيم', 'المخ والأعصاب', 'دكتوراه المخ والأعصاب – جامعة القاهرة', 'الإثنين، الأربعاء، الجمعة', '٥٠٠ ج.م', 8)
) v(name, spec, qual, days, price, sort_order)
where not exists (select 1 from public.doctors);
insert into public.features(title, description, sort_order)
select * from (values
  ('أطباء استشاريون فقط', 'جميع أطبائنا بدرجة استشاري وخبرات طويلة في تخصصاتهم.', 1),
  ('حجز إلكتروني سهل', 'احجز موعدك في أقل من دقيقة واختر الوقت المناسب لك.', 2),
  ('احترام المواعيد', 'نظام مواعيد دقيق يقلل وقت الانتظار داخل العيادة.', 3),
  ('خصوصية وأمان', 'نحافظ على سرية بياناتك ومعلوماتك الطبية بالكامل.', 4),
  ('بيئة مريحة ونظيفة', 'عيادات مجهزة وفق أعلى معايير التعقيم والراحة.', 5),
  ('موقع مميز', 'في قلب شارع الهرم بالجيزة وسهل الوصول إليه.', 6)
) v(title, description, sort_order)
where not exists (select 1 from public.features);
insert into public.testimonials(name, text, rating, sort_order, is_visible)
select *, false from (values
  ('محمد علي', 'تجربة ممتازة من أول الحجز لحد الكشف، الدكتور شرح لي كل حاجة بالتفصيل والمواعيد مضبوطة جدًا.', 5, 1),
  ('هبة أحمد', 'العيادة نظيفة جدًا والاستقبال محترم، والحجز أونلاين وفر عليّ وقت كبير. شكرًا عيادات الفؤاد.', 5, 2),
  ('أحمد سمير', 'أطباء على مستوى عالي من الخبرة والاحترام، وأسعار الكشف مناسبة. أنصح بها جدًا.', 5, 3),
  ('نادية حسين', 'متابعة حملي كلها كانت هنا، اهتمام كبير وراحة نفسية. ربنا يبارك فيكم.', 4, 4),
  ('كريم محمود', 'احترام للمواعيد ومفيش انتظار طويل، ودي حاجة نادرة. الدكتور كان متعاون جدًا.', 5, 5),
  ('سلمى إبراهيم', 'تعامل راقي من الجميع، والمكان سهل الوصول له في شارع الهرم.', 5, 6)
) v(name, text, rating, sort_order)
where not exists (select 1 from public.testimonials);

-- ================= 9) فحص نهائي بعد التنفيذ (لو أي شرط مش متحقق، التنفيذ كله بيتلغي) =================
do $$
declare n int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.bookings'::regclass) then raise exception 'RLS not enabled on bookings'; end if;
  -- الزائر: قراءة فقط على جداول المحتوى، ولا أي صلاحية على الحجوزات والمسؤولين
  if exists (select 1 from pg_class c, aclexplode(c.relacl) a
             where c.oid in ('public.bookings'::regclass, 'public.admins'::regclass)
               and a.grantee in (0, 'anon'::regrole::oid)) then
    raise exception 'anon has privileges on bookings/admins'; end if;
  if exists (select 1 from pg_class c, aclexplode(c.relacl) a
             where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
               and a.grantee in (0, 'anon'::regrole::oid) and a.privilege_type <> 'SELECT') then
    raise exception 'anon has non-read privileges on a public table'; end if;
  if exists (select 1 from pg_class c, aclexplode(c.relacl) a
             where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
               and a.grantee = 'authenticated'::regrole::oid and a.privilege_type not in ('SELECT','INSERT','UPDATE')) then
    raise exception 'authenticated has extra privileges on a public table'; end if;
  if has_function_privilege('anon', 'public.create_booking(text, text, text, bigint, bigint, date, text, text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.create_booking(text, text, text, bigint, bigint, date, text, text)', 'EXECUTE') then
    raise exception 'create_booking must be server-only'; end if;
  if false then
    raise exception 'anon still has privileges on bookings'; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'bookings'
    and (roles && array['anon','public']::name[] or coalesce(qual,'') not like '%is_admin()%' and coalesce(with_check,'') not like '%is_admin()%');
  if n > 0 then raise exception 'bookings has a policy that is not admin-only'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'a public table has RLS disabled'; end if;
  if has_function_privilege('anon', 'public.claim_admin(text)', 'EXECUTE') or has_function_privilege('anon', 'public.list_admins()', 'EXECUTE')
     or has_function_privilege('anon', 'public.create_admin_invite()', 'EXECUTE') then
    raise exception 'anon can execute admin functions'; end if;
end $$;

