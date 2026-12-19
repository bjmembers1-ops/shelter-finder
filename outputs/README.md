# Supabase deployment

The Node/SQLite server runs without these cloud services. Use this directory when
deploying the static frontend to GitHub Pages or another static host with a shared
Supabase backend. No sample shelters or reviews are seeded.

1. Apply **either** `../supabase-schema.sql` in the Supabase SQL editor **or** the
   migration with `supabase link --project-ref PROJECT_REF` followed by
   `supabase db push`. The CLI applies the base migration followed by the
   Seoul/Jeju region migration. Existing rows are kept.
2. Configure `outputs/config.js` with the project's URL and **publishable** key.
   Never put a service-role key or admin password in a frontend file.
3. Configure Edge Function secrets with your actual deployment origin:

   ```text
   supabase secrets set ALLOWED_ORIGINS=https://YOUR_SITE_ORIGIN --project-ref PROJECT_REF
   ```

   Use a comma-separated list for multiple origins. Supply the scheme and host,
   without a URL path. Defaults allow `https://bjmembers1-ops.github.io`,
   `http://localhost:3000`, and `http://127.0.0.1:3000`.
   Set an optional, long random `IP_HASH_SALT` in the dashboard's Edge Function
   secrets. If omitted, the service-role secret is used as the HMAC key.
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase.
4. Deploy both public submission handlers:

   ```text
   supabase functions deploy submit-shelter --project-ref PROJECT_REF
   supabase functions deploy submit-review --project-ref PROJECT_REF
   ```

   `verify_jwt = false` is intentional: visitors can submit without signing in.
   The handlers validate the body and call database RPCs available only to
   `service_role`. They never return service credentials. Calls from the browser
   still include the public `apikey` header.
5. Create an administrator through Supabase Authentication, then grant membership
   in the SQL editor:

   ```sql
   insert into public.admin_users (user_id) values ('THE_AUTH_USER_UUID')
   on conflict (user_id) do nothing;
   ```

   Anonymous users cannot grant themselves membership. Use that account to sign
   in at `admin.html`.

## Behavior

- Valid shelter submissions are auto-published after contact/field checks. This
  checks form validity; it is not certification of the organization.
- A case-insensitive shelter-name/location match is rejected with HTTP 409.
- Reviews may reference only an existing, published shelter.
- Limits are five shelter attempts and ten review attempts per network per
  rolling hour. Same-network requests are serialized by a PostgreSQL advisory
  lock. Caught duplicate/invalid database writes still count as attempts.
- Only HMAC-hashed network identifiers are stored. The functions use the last
  address in `X-Forwarded-For`: deploy behind a gateway that appends or overwrites
  the connecting peer address. If adding another reverse proxy, preserve this
  trust boundary; do not forward an unmodified caller-supplied value. Missing
  addresses use one shared bucket.
- Public reads expose only published shelters and their reviews. Approved admin
  accounts can moderate all records. Other signed-in users retain public reads.
- New coordinate writes require both latitude and longitude. Photos are limited
  to 750 KB PNG/JPEG/WebP data URLs, including image signature checks on the Edge.
- Removing a shelter also removes its reviews through a foreign key cascade.
- New shelters must use region `seoul` or `jeju`. When the field is omitted,
  unambiguous Seoul/서울, Jeju/제주, or Seogwipo/서귀포 text in the location can
  identify the region. Explicit invalid or null regions are rejected.
- The region migration classifies existing addresses only when the match is
  unambiguous. Other existing rows retain a null region and can still be
  moderated. It never assigns map coordinates from a region or city name.

## Verification

From the project root, run:

```text
node --test supabase/functions/_shared/validation.test.mjs supabase/functions/_shared/handler.test.mjs
```

These tests cover validation, error responses, CORS, HMAC identifiers, and the
service-RPC request contract without a cloud account. A live deployment still
requires applying the migration and deploying the handlers to your own project.
The schema is re-runnable. Additional constraints marked `NOT VALID` preserve
legacy rows while enforcing new writes; review legacy data before validating
those constraints across historical rows.

Official references:
[function auth](https://supabase.com/docs/guides/functions/auth),
[secrets](https://supabase.com/docs/guides/functions/secrets), and
[database functions](https://supabase.com/docs/guides/database/functions).
