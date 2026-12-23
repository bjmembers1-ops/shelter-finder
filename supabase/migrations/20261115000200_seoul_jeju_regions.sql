-- Add Seoul/Jeju classifications while preserving legacy shelters and coordinates.
begin;
-- Seoul/Jeju region migration. Never invent coordinates for legacy addresses.
alter table public.shelters add column if not exists region text;
create index if not exists shelters_region_published_idx on public.shelters (region, published, created_at desc);
create or replace function public.infer_shelter_region(p_location text)
returns text language sql immutable strict security invoker set search_path = ''
as $$
  select case
    when (p_location ~* '(^|[^a-z])seoul([^a-z]|$)' or p_location ~ '서울')
      and not (p_location ~* '(^|[^a-z])(jeju|seogwipo)([^a-z]|$)' or p_location ~ '제주|서귀포') then 'seoul'
    when (p_location ~* '(^|[^a-z])(jeju|seogwipo)([^a-z]|$)' or p_location ~ '제주|서귀포')
      and not (p_location ~* '(^|[^a-z])seoul([^a-z]|$)' or p_location ~ '서울') then 'jeju'
    else null end;
$$;
drop trigger if exists shelters_auto_verify_before_insert on public.shelters;
drop trigger if exists shelters_validate_before_write on public.shelters;
update public.shelters set region = public.infer_shelter_region(location)
where region is null and public.infer_shelter_region(location) is not null;


do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.shelters'::regclass and conname = 'shelters_region_v3_chk') then
    alter table public.shelters add constraint shelters_region_v3_chk check (region is null or region in ('seoul','jeju')) not valid;
  end if;
end; $$;

create or replace function public.auto_verify_shelter()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare digits text;
begin
  new.name := btrim(new.name);
  new.contact_name := btrim(new.contact_name);
  new.email := lower(btrim(new.email));
  new.phone := btrim(new.phone);
  new.location := btrim(new.location);
  if new.region is null then
    if tg_op = 'UPDATE' and old.region is not null then raise exception 'Region must be Seoul or Jeju'; end if;
    new.region := public.infer_shelter_region(new.location);
    if new.region is null and tg_op = 'INSERT' then raise exception 'Choose Seoul or Jeju'; end if;
  elsif new.region not in ('seoul','jeju') then
    raise exception 'Region must be Seoul or Jeju';
  end if;
  new.website := nullif(btrim(coalesce(new.website, '')), '');
  new.photo := nullif(new.photo, '');
  if char_length(new.name) not between 2 and 120 then raise exception 'Invalid shelter name'; end if;
  if char_length(new.contact_name) not between 2 and 120 then raise exception 'Invalid contact name'; end if;
  if char_length(new.email) > 254 or new.email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Invalid email address'; end if;
  digits := regexp_replace(new.phone, '[^0-9]', '', 'g');
  if char_length(digits) not between 7 and 20 or char_length(new.phone) > 40 then raise exception 'Invalid phone number'; end if;
  if char_length(new.location) not between 4 and 300 then raise exception 'Invalid location'; end if;
  if new.website is not null and (char_length(new.website) > 500 or new.website !~* '^https?://[^[:space:]@/]+([/?#]|$)') then raise exception 'Invalid website'; end if;
  if cardinality(new.animal_types) not between 1 and 5
    or array_position(new.animal_types, null) is not null
    or not new.animal_types <@ array['dogs','cats','rabbits','birds','other']::text[]
    or not new.main_type = any(new.animal_types) then raise exception 'Invalid animal types'; end if;
  new.scored := new.animals is not null or new.workers is not null or new.food is not null or new.space is not null;
  if tg_op = 'INSERT' then
    new.verification_status := 'auto-approved';
    new.verification_method := 'server-validated-submission';
    new.verified_at := now();
    new.published := true;
  end if;
  return new;
end;
$$;

drop trigger if exists shelters_auto_verify_before_insert on public.shelters;
drop trigger if exists shelters_validate_before_write on public.shelters;
create trigger shelters_validate_before_write before insert or update on public.shelters
for each row execute function public.auto_verify_shelter();
revoke all on function public.auto_verify_shelter() from public, anon, authenticated;


create or replace function public.submit_shelter_with_limit(p_shelter jsonb, p_ip_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  saved public.shelters%rowtype;
  attempts bigint;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('error', 'Invalid submission metadata.', 'status', 400);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('shelter:' || p_ip_hash, 0));
  select count(*) into attempts from public.submission_attempts
    where ip_hash = p_ip_hash and created_at > now() - interval '1 hour';
  if attempts >= 5 then
    return jsonb_build_object('error', 'Too many submissions from this network. Please try again later.', 'status', 429);
  end if;
  insert into public.submission_attempts (ip_hash) values (p_ip_hash);
  delete from public.submission_attempts where ip_hash = p_ip_hash and created_at < now() - interval '1 day';
  begin
    if p_shelter is null or jsonb_typeof(p_shelter) <> 'object' or jsonb_typeof(p_shelter->'animal_types') <> 'array' then
      return jsonb_build_object('error', 'Invalid shelter data.', 'status', 400);
    end if;
    if p_shelter ? 'region' and p_shelter->'region' = 'null'::jsonb then
      return jsonb_build_object('error', 'Region must be Seoul or Jeju.', 'status', 400);
    end if;
    insert into public.shelters (
      name, contact_name, email, website, phone, location, photo, region,
      main_type, animal_types, animals, workers, food, space, latitude, longitude
    ) values (
      p_shelter->>'name', p_shelter->>'contact_name', p_shelter->>'email', p_shelter->>'website',
      p_shelter->>'phone', p_shelter->>'location', p_shelter->>'photo', p_shelter->>'region', p_shelter->>'main_type',
      array(select jsonb_array_elements_text(p_shelter->'animal_types')),
      (p_shelter->>'animals')::smallint, (p_shelter->>'workers')::smallint,
      (p_shelter->>'food')::smallint, (p_shelter->>'space')::smallint,
      (p_shelter->>'latitude')::double precision, (p_shelter->>'longitude')::double precision
    ) returning * into saved;
    return jsonb_build_object('shelter', to_jsonb(saved));
  exception
    when unique_violation then return jsonb_build_object('error', 'That shelter and location are already listed.', 'status', 409);
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or raise_exception then
      return jsonb_build_object('error', 'Invalid shelter data. Please check the fields and try again.', 'status', 400);
  end;
end;
$$;


revoke all on function public.submit_shelter_with_limit(jsonb, text) from public, anon, authenticated;
grant execute on function public.submit_shelter_with_limit(jsonb, text) to service_role;
notify pgrst, 'reload schema';
commit;
