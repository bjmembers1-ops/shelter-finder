# Supabase deployment

Use this backend when visitors on different devices need the same shelter and review records from a statically hosted site. Local operation does not require Supabase: run `node server.mjs` instead.

## 1. Apply the database schema

Select or create a Supabase project. In its SQL Editor, run the root-level `supabase-schema.sql`. Review changes and back up an existing database before applying a migration.

If the project uses CLI migrations, apply the corresponding files in `supabase/migrations/` using `supabase db push`. Use the SQL Editor workflow or your migration workflow consistently. Refer to [the cloud backend guide](../supabase/README.md) for migration-specific details.

The schema stores shelters, reviews, administrator membership, and private submission-limit metadata. Public clients can read published shelters and their reviews. Public submissions go through Edge Functions; direct anonymous table writes are blocked.

The regional configuration uses `seoul` and `jeju`. For an existing database managed with migrations, apply `20261115000200_seoul_jeju_regions.sql` after the initial backend migration and before publishing frontend changes that submit the new field. The root-level canonical schema includes both stages. Existing records are retained: unambiguous location names can backfill the region, while records whose region cannot be established remain unassigned for administrator review.

## 2. Deploy the submission functions

Sign in and link the Supabase CLI to the intended project:

```powershell
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy submit-shelter
supabase functions deploy submit-review
```

The included `supabase/config.toml` configures these public form endpoints with `verify_jwt = false`. Their validation and submission limits remain server-side.

Check the Edge Functions environment variables and secrets in the Supabase dashboard:

| Name | Purpose |
| --- | --- |
| `SUPABASE_URL` | Project URL provided by Supabase to its functions |
| `SUPABASE_SERVICE_ROLE_KEY` | Function-internal service-role key provided by Supabase |
| `ALLOWED_ORIGINS` | Comma-separated allowed frontend origins, such as `https://YOUR_ACCOUNT.github.io,https://shelters.example.org` |
| `IP_HASH_SALT` | Optional dedicated random secret for hashing connection addresses; recommended |

An origin does not include a path such as `/shelter-finder/`. If `ALLOWED_ORIGINS` is absent, the source defaults to the existing GitHub Pages origin and `http://localhost:3000`, `http://127.0.0.1:3000`. Configure another deployment origin explicitly. A reverse proxy must provide a trusted appended connection address for the cloud rate limiter; do not treat a client-supplied forwarding header as authenticated identity.

**Never place a service-role key, setup token, or administrator password in `outputs/config.js`, HTML, or source control.**

## 3. Connect the static frontend

Set the intended project URL and frontend publishable key in `outputs/config.js`, using the supported `window.SHELTER_SUPABASE` object. The publishable key is intended for frontend use; database Row Level Security and server functions enforce access restrictions.

When changing projects, update the HTML Content Security Policy to allow the new Supabase domain. The local Node server provides its own local configuration, so use a static serving environment for `outputs/` when checking the Supabase mode.

## 4. Authorize an administrator

1. Create the administrator account in Supabase Authentication.
2. Copy the user's UUID.
3. Replace the placeholder with the real UUID and run this SQL:

   ```sql
   insert into public.admin_users (user_id)
   values ('USER_UUID_HERE')
   on conflict (user_id) do nothing;
   ```

4. Sign in to the deployed `admin.html` using that account's email and password.

A local SQLite administrator does not automatically become a Supabase administrator.

## 5. Verify before publishing

Check Seoul and Jeju registration, region filters, coordinate persistence, page refreshes, reviews, and administrator edits/unpublishing/deletion. Keep any test rows distinct from real submissions. Confirm that anonymous users cannot read administrator metadata or modify protected records.

You can run the cloud input-validation tests without connecting to a live project:

```powershell
node --test supabase/functions/_shared/*.test.mjs
```

The existing GitHub Pages workflow publishes `outputs/`. Cloud source files do not automatically migrate Supabase, deploy its functions, or update the existing website. Actual deployment requires authorized access to the hosting and Supabase accounts.
