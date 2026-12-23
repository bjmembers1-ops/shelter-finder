# Local operation and API

## Start the application

Use Node.js 24 or newer and run this command from the project root:

```powershell
node server.mjs
```

Open the local address printed in the terminal. Keep the process running while using the site. Stop it with `Ctrl+C`; the next run uses the same database.

You can choose another port or database location:

```powershell
node server.mjs --port 8787 --db "C:\ShelterData\shelter-finder.sqlite"
```

The database folder must be writable. If a port is already in use, select another one. The default server listens on the local computer; it does not automatically publish the app to other internet users.

## Create the first administrator

Initial setup is available only while the database has no administrator account. The server prints a setup URL containing a random one-time setup token. Keep that link private.

Create an account with your email address and a password of at least 12 characters. The application does not create a shared default account or password. Passwords are stored as hashes, and authenticated sessions use HttpOnly cookies. After setup, use the site's Admin link to sign in.

Local SQLite administrators and Supabase Auth users are separate accounts.

## Register shelters in Seoul and Jeju

Choose **Seoul** or **Jeju** and provide a shelter name, registration contact, email, phone number, address, and main animal type. Region values in the API are `seoul` and `jeju`. New submissions must resolve to a supported region; an unambiguous location may be used to infer a missing region. Legacy records without a region are preserved for administrator review.

Use the shelter's real contact details. International South Korean phone formatting is recommended, for example `+82 2 ...`, `+82 64 ...`, or `+82 10 ...`. Registration format checks do not verify that a phone number belongs to a real shelter.

Names and locations are trimmed and compared case-insensitively to prevent duplicate registrations. Website addresses must use HTTP or HTTPS.

Optional latitude and longitude must be supplied together or left blank together. Use the actual shelter location. The server validates numeric world-coordinate bounds; it does not prove that a point is inside a Seoul or Jeju boundary or that it belongs to a real shelter. Regional map centres are navigation aids, not automatically assigned shelter coordinates. A listing without coordinates can still appear in the directory but has no map marker. Map tiles require an internet connection; a tile-loading failure does not erase stored listings.

Photos must be PNG, JPEG, or WebP and no larger than 750 KiB. The server checks both file size and image signatures. Blank priority scores remain empty rather than becoming zero.

## Browse, reviews, and moderation

Use the region filter to browse Seoul, Jeju, or the available combined directory. Other search and animal filters continue to apply to the selected region.

Valid shelter submissions are automatically published. Administrators can edit records, assign a region, unpublish, reapprove, or delete a listing. Unpublished shelters and their reviews are hidden from public results. Deleting a shelter also removes its reviews.

Visitors can submit an integer rating from 1 to 5 with a name and comment, and only for a published shelter. Visitors cannot directly edit or delete other records.

Default submission limits are five shelters per hour and ten reviews per hour from the same connection address. Administrator sign-in is also limited. Invalid or repeated attempts may be counted, so automated tests should use isolated databases.

## Backups and execution reports

Use **Export data** in the administrator screen, or visit `/api/admin/export` while signed in, to download shelters and reviews as JSON. Passwords and sessions are excluded. To back up the complete local database, stop the server and copy the entire `data/` directory.

Run an isolated execution report with:

```powershell
node scripts/run-result-report.mjs
```

The generator writes HTML and JSON results to `reports/`. Test fixtures are synthetic and use an isolated temporary database; they do not add Seoul or Jeju shelters to the normal directory. The report is a record of software checks, not an audit of real shelters or a production load test.

## API summary

The frontend uses this same-origin API. Cross-origin write requests are rejected. Administrator endpoints require the login session cookie.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Server/database status and setup requirement |
| GET | `/api/shelters` | Published shelter records |
| POST | `/api/shelters` | Validate and register a shelter |
| GET | `/api/reviews` | Reviews associated with published shelters |
| POST | `/api/reviews` | Validate and submit a review |
| POST | `/api/setup/admin` | Create the initial administrator with the setup token |
| GET | `/api/admin/session` | Current administrator session |
| POST | `/api/admin/login` | Sign in |
| POST | `/api/admin/logout` | Revoke the current session |
| GET | `/api/admin/shelters` | All shelter records, including unpublished listings |
| PATCH | `/api/admin/shelters/:id` | Edit shelter information, region, and publication state |
| DELETE | `/api/admin/shelters/:id` | Delete the shelter and its reviews |
| GET | `/api/admin/reviews` | Administrator review listing |
| DELETE | `/api/admin/reviews/:id` | Delete a review |
| GET | `/api/admin/export` | Download shelter and review records as JSON |

For server-side regional filtering, use `/api/shelters?region=seoul` or `/api/shelters?region=jeju`. Omitting the region returns the combined published directory, including legacy records that have not yet been assigned a region.

Public registration accepts camelCase fields such as `contactName`, `mainType`, `animalTypes`, and `mapDot: { lat, lng }`, plus `region: "seoul"` or `"jeju"`. Database rows returned by the API use snake_case fields such as `contact_name`, `main_type`, `animal_types`, `latitude`, and `longitude`. The frontend adapter handles this mapping.

## Hosting

Internet hosting of the local server requires HTTPS, persistent storage, backups, and an appropriate operating environment. Review forwarded connection addresses and submission limits when configuring a reverse proxy.

GitHub Pages publishes static files only. Uploading SQLite files or server source to Pages does not create a functioning API. Use the [Supabase deployment](supabase-setup.md) instructions when a static frontend needs shared public data.
