-- 002: بصمة الشبكة في الحجوزات بقت HMAC بمفتاح سري محفوظ على الخادم بس (بدل sha256 من غير مفتاح)
-- آمن لإعادة التشغيل، ومفيهوش أي أوامر حذف.
-- المفتاح بيتولد جوه قاعدة البيانات ومش بيطلع برّه، ومش موجود في أي ملف على GitHub.
begin;

create table if not exists private.app_secrets (
  name text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
revoke all on table private.app_secrets from public;
revoke all on table private.app_secrets from anon;
revoke all on table private.app_secrets from authenticated;

insert into private.app_secrets(name, value)
values ('client_hash_key', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (name) do nothing;

create or replace function public.create_booking(
  p_client text, p_name text, p_phone text, p_specialty_id bigint default null, p_doctor_id bigint default null,
  p_date date default null, p_time text default '', p_notes text default '')
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  new_id bigint; ph text; nm text; doc_spec bigint;
  client text := encode(extensions.hmac(coalesce(nullif(p_client, ''), 'unknown'),
                  (select k.value from private.app_secrets k where k.name = 'client_hash_key'), 'sha256'), 'hex');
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

-- create or replace بيحافظ على الصلاحيات، وبنأكدها تاني:
revoke execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) from public;
revoke execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) from anon;
revoke execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) from authenticated;
grant execute on function public.create_booking(text, text, text, bigint, bigint, date, text, text) to service_role;

do $$ begin
  if (select count(*) from private.app_secrets where name = 'client_hash_key' and char_length(value) = 64) <> 1 then
    raise exception 'client_hash_key missing';
  end if;
  if has_function_privilege('anon', 'public.create_booking(text,text,text,bigint,bigint,date,text,text)', 'execute') then
    raise exception 'anon can execute create_booking';
  end if;
end $$;

commit;
