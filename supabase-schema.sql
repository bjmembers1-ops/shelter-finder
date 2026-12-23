-- Shelter Finder canonical Supabase schema. Run the whole file in SQL editor.
-- Safe to rerun: existing rows and administrator memberships are preserved.
begin;
create extension if not exists pgcrypto;

create table if not exists public.shelters (
  id uuid primary key default gen_random_uuid(),
  name text not null, contact_name text not null, email text not null,
  website text, phone text not null, location text not null, photo text,
  region text check (region is null or region in ('seoul','jeju')),
  scored boolean not null default false,
  main_type text not null check (main_type in ('dogs','cats','rabbits','birds','other')),
  animal_types text[] not null default array['other']::text[],
  animals smallint check (animals between 0 and 25),
  workers smallint check (workers between 0 and 25),
  food smallint check (food between 0 and 25),
  space smallint check (space between 0 and 25),
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  verification_status text not null default 'pending',
  verification_method text, verified_at timestamptz,
  published boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists shelters_unique_name_location
  on public.shelters (lower(name), lower(location));
create index if not exists shelters_published_created_idx
  on public.shelters (published, created_at desc);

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

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  shelter_id uuid not null references public.shelters(id) on delete cascade,
  reviewer_name text not null check (char_length(reviewer_name) between 2 and 40),
  rating smallint not null check (rating between 1 and 5),
  comment text not null check (char_length(comment) between 2 and 500),
  created_at timestamptz not null default now()
);
create index if not exists reviews_shelter_created_idx
  on public.reviews (shelter_id, created_at desc);

-- Edge Functions store HMAC-SHA256 values here, never raw IP addresses.
create table if not exists public.submission_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create table if not exists public.review_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists submission_attempts_ip_time_idx
  on public.submission_attempts (ip_hash, created_at desc);
create index if not exists review_attempts_ip_time_idx
  on public.review_attempts (ip_hash, created_at desc);

-- NOT VALID preserves legacy rows while checking all new inserts and updates.
do $$
declare item record;
begin
  for item in select * from (values
    ('shelters_name_length_chk', 'char_length(name) between 2 and 120'),
    ('shelters_contact_name_length_chk', 'char_length(contact_name) between 2 and 120'),
    ('shelters_email_length_chk', 'char_length(email) between 3 and 254'),
    ('shelters_phone_length_chk', 'char_length(phone) between 7 and 40'),
    ('shelters_location_length_chk', 'char_length(location) between 4 and 300'),
    ('shelters_website_length_chk', 'website is null or char_length(website) <= 500'),
    ('shelters_website_scheme_chk', $c$website is null or website ~* '^https?://'$c$),
    ('shelters_photo_safe_chk', $c$photo is null or (char_length(photo) <= 1024023 and photo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')$c$),
    ('shelters_animal_types_chk', $c$cardinality(animal_types) between 1 and 5 and animal_types <@ array['dogs','cats','rabbits','birds','other']::text[]$c$),
    ('shelters_main_in_types_v2_chk', 'main_type = any(animal_types) and array_position(animal_types, null) is null'),
    ('shelters_coordinate_pair_v2_chk', '(latitude is null) = (longitude is null)'),
    ('shelters_finite_coordinates_v2_chk', 'latitude is null or (latitude between -90 and 90 and longitude between -180 and 180)'),
    ('shelters_region_v3_chk', $c$region is null or region in ('seoul','jeju')$c$),
    ('shelters_status_v2_chk', $c$verification_status in ('pending','auto-approved','approved','admin-approved','rejected')$c$)
  ) as constraints(name, expression)
  loop
    if not exists (select 1 from pg_constraint where conrelid = 'public.shelters'::regclass and conname = item.name) then
      execute format('alter table public.shelters add constraint %I check (%s) not valid', item.name, item.expression);
    end if;
  end loop;
end;
$$;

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

alter table public.shelters enable row level security;
alter table public.reviews enable row level security;
alter table public.admin_users enable row level security;
alter table public.submission_attempts enable row level security;
alter table public.review_attempts enable row level security;

drop policy if exists "Public can submit shelters" on public.shelters;
drop policy if exists "Public can read published shelters" on public.shelters;
create policy "Public can read published shelters" on public.shelters
for select to anon, authenticated using (published = true);
drop policy if exists "Admins can read their membership" on public.admin_users;
create policy "Admins can read their membership" on public.admin_users
for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Admins can read all shelters" on public.shelters;
create policy "Admins can read all shelters" on public.shelters
for select to authenticated using (exists (
  select 1 from public.admin_users where user_id = (select auth.uid())
));
drop policy if exists "Admins can update shelters" on public.shelters;
create policy "Admins can update shelters" on public.shelters
for update to authenticated
using (exists (select 1 from public.admin_users where user_id = (select auth.uid())))
with check (exists (select 1 from public.admin_users where user_id = (select auth.uid())));
drop policy if exists "Admins can delete shelters" on public.shelters;
create policy "Admins can delete shelters" on public.shelters
for delete to authenticated using (exists (
  select 1 from public.admin_users where user_id = (select auth.uid())
));
drop policy if exists "Public can read published shelter reviews" on public.reviews;
create policy "Public can read published shelter reviews" on public.reviews
for select to anon, authenticated using (exists (
  select 1 from public.shelters where shelters.id = reviews.shelter_id and shelters.published
));
drop policy if exists "Admins can read all reviews" on public.reviews;
create policy "Admins can read all reviews" on public.reviews
for select to authenticated using (exists (
  select 1 from public.admin_users where user_id = (select auth.uid())
));
drop policy if exists "Admins can delete reviews" on public.reviews;
create policy "Admins can delete reviews" on public.reviews
for delete to authenticated using (exists (
  select 1 from public.admin_users where user_id = (select auth.uid())
));
grant usage on schema public to anon, authenticated, service_role;
revoke all on public.shelters, public.reviews, public.admin_users from public, anon, authenticated;
-- Explicitly clear any legacy column-level INSERT grants as well.
revoke insert (
  name, contact_name, email, website, phone, location, photo,
  scored, main_type, animal_types, animals, workers, food, space,
  latitude, longitude
) on public.shelters from public, anon, authenticated;
grant select on public.shelters, public.reviews to anon, authenticated;
grant update, delete on public.shelters to authenticated;
grant delete on public.reviews to authenticated;
grant select on public.admin_users to authenticated;
revoke all on public.submission_attempts, public.review_attempts from public, anon, authenticated;
grant all on public.shelters, public.reviews, public.admin_users, public.submission_attempts, public.review_attempts to service_role;
grant usage, select on sequence public.submission_attempts_id_seq, public.review_attempts_id_seq to service_role;

-- Advisory locks serialize a caller's check + attempt record + row insertion.
-- The entire RPC is atomic. Caught duplicate/invalid writes still count.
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

create or replace function public.submit_review_with_limit(p_review jsonb, p_ip_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  saved public.reviews%rowtype;
  shelter_uuid uuid;
  attempts bigint;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('error', 'Invalid submission metadata.', 'status', 400);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('review:' || p_ip_hash, 0));
  select count(*) into attempts from public.review_attempts
    where ip_hash = p_ip_hash and created_at > now() - interval '1 hour';
  if attempts >= 10 then
    return jsonb_build_object('error', 'Too many reviews from this network. Please try again later.', 'status', 429);
  end if;
  insert into public.review_attempts (ip_hash) values (p_ip_hash);
  delete from public.review_attempts where ip_hash = p_ip_hash and created_at < now() - interval '1 day';
  begin
    if p_review is null or jsonb_typeof(p_review) <> 'object' then
      return jsonb_build_object('error', 'Invalid review data.', 'status', 400);
    end if;
    shelter_uuid := (p_review->>'shelter_id')::uuid;
    -- Keep moderation from hiding/deleting the shelter before review insertion.
    perform 1 from public.shelters where id = shelter_uuid and published = true for share;
    if not found then return jsonb_build_object('error', 'This shelter is no longer available.', 'status', 404); end if;
    insert into public.reviews (shelter_id, reviewer_name, rating, comment) values (
      shelter_uuid, btrim(p_review->>'reviewer_name'), (p_review->>'rating')::smallint, btrim(p_review->>'comment')
    ) returning * into saved;
    return jsonb_build_object('review', to_jsonb(saved));
  exception
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      return jsonb_build_object('error', 'Invalid review data. Please check the fields and try again.', 'status', 400);
    when foreign_key_violation then return jsonb_build_object('error', 'This shelter is no longer available.', 'status', 404);
  end;
end;
$$;
revoke all on function public.submit_shelter_with_limit(jsonb, text) from public, anon, authenticated;
revoke all on function public.submit_review_with_limit(jsonb, text) from public, anon, authenticated;
grant execute on function public.submit_shelter_with_limit(jsonb, text) to service_role;
grant execute on function public.submit_review_with_limit(jsonb, text) to service_role;
notify pgrst, 'reload schema';
commit;

