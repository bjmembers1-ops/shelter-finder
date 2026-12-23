# Shelter Finder — Seoul and Jeju

For a one-click English execution report on Windows, double-click `run-report.cmd`. It runs isolated checks and opens `reports/result-report.html`. It does not add verification fixtures to your application database.

An English-language shelter directory for **Seoul and Jeju, South Korea**, with persistent shelter registration, regional browsing, maps, visitor reviews, saved listings, and administrator moderation.

The project includes a **Node.js + SQLite backend** that runs without a cloud account, and an optional **Supabase backend** for shared data on static hosting. It starts with an empty directory: real shelter records must be submitted; no example shelters or fabricated reviews are inserted into the application's database.

## Quick start on Windows

1. Use **Node.js 24 or newer**. Check with `node --version`.
2. Double-click `start.cmd`, or run this command from the project folder:

   ```powershell
   node server.mjs
   ```

3. Open the local URL printed in the terminal. Do not open `outputs/index.html` directly.
4. On the first run, open the administrator setup URL printed in the terminal and create your own administrator account with a password of at least 12 characters.
5. Choose **Add your shelter**, select **Seoul** or **Jeju**, and submit the shelter's information. Use **Browse shelters** to verify the saved result.

No `npm install` step is required. Keep the server window open while using the app. The Windows launcher also checks for the Node runtime bundled with Codex when Node is not on PATH. The default local server is for browsers on the same computer; shared internet access requires a configured hosting environment or the Supabase deployment described below.

## Seoul and Jeju workflow

- Select a region during registration and use the region filter when browsing.
- Supply an address and a South Korean contact number, using a format such as `+82 2 ...` for a Seoul landline, `+82 64 ...` for a Jeju landline, or `+82 10 ...` for a mobile number. Use the shelter's real number.
- Optional latitude and longitude place the listing on the map. Regional map views help browse Seoul and Jeju; a map's initial centre is not a shelter location.
- Coordinates are not automatically fabricated from an address. Enter the shelter's actual coordinates if you want a marker.
- Existing records with no region remain in the database. Assign the correct region when reviewing legacy records rather than replacing or inventing shelter information.

## Data features

- Shelter registration → server-side validation and duplicate checks → database storage → directory and map display.
- Reviews → server validation and submission limits → shared storage and display.
- Administrator sign-in → edit shelter information, change publication status, remove shelters and reviews, and export data.
- Deleting a shelter also deletes its associated reviews.
- Shelter and review records survive page refreshes and server restarts.
- Blank priority scores remain distinct from a score of zero.
- Saved listings remain in that browser's local storage; they are not synchronized user accounts.

**Auto-approved** means a submission passed format and required-field checks. It is not a verification of the shelter's identity, operational status, government registration, or licensing.

## Run checks and generate an execution report

From the project folder:

```powershell
node scripts/check.mjs
node --test tests/*.test.mjs supabase/functions/_shared/*.test.mjs
node scripts/run-result-report.mjs
```

Equivalent package commands are `npm run check`, `npm test`, and `npm run report` when npm is available.

The report generator actually runs checks and API scenarios against an **isolated temporary SQLite database**. It writes `reports/result-report.html` and `reports/result-report.json`. Open the HTML file to read the results. Its synthetic Seoul and Jeju fixtures are test records, not verified shelters, and do not populate the normal application database. Reference coordinates around city centres are for testing map behaviour only.

The execution report documents the checks performed and any failures. It does not establish real-world shelter accuracy, field validation, production load capacity, or successful live Supabase deployment.

## Storage and backups

The default local database is `data/shelter-finder.sqlite`. Do not publish the data folder, private environment files, passwords, or session records as static website assets.

- In the administrator screen, use **Export data**, or open `/api/admin/export` while signed in. The JSON download contains shelters and reviews, not administrator passwords or sessions.
- For a full local backup, stop the server cleanly and copy the entire `data/` folder. Do not copy only one live SQLite file while the server is writing to it.
- JSON export is an inspection and backup format; an automatic JSON restore workflow is not included.

See [Local operation and API](docs/local-backend.md) for details.

## Placement helper (care-first recommender)

`outputs/recommend.html` ("Find a placement" in the page header) recommends a shelter for one stray dog: it checks the required care answers first (Yes / No / Unknown) and only then compares distance. It runs entirely in the browser, so it works on GitHub Pages without a server. Candidate shelters can be picked from the directory or added by hand. Its **Rule check** button re-runs all 81 and 729 answer combinations and compares them with the study's counts.

A Python reference implementation and exhaustive audit live in `recommender/`; see [recommender/README.md](recommender/README.md).

## Supabase and static hosting

The existing GitHub Pages workflow publishes `outputs/`. **GitHub Pages cannot run the Node server, the SQLite database or Python.** The directory, map, reviews and placement helper are static pages; shared shelter and review data on github.io come from Supabase. First apply the Supabase schema, deploy the submission functions, and configure the frontend.

To deploy on github.io: push this project to a GitHub repository's `main` branch, then in the repository's **Settings → Pages** set the source to **GitHub Actions**. The workflow in `.github/workflows/pages.yml` publishes `outputs/`.

To preview the site exactly as GitHub Pages serves it, without Node.js:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/serve-static.ps1
```

Then open `http://127.0.0.1:8090/`. This preview serves only static files (and `/reports/` for the execution report) and uses the Supabase settings in `outputs/config.js`.

Follow [Supabase deployment](docs/supabase-setup.md). The included cloud source is not evidence that any live project was migrated or deployed. Keep service-role keys and administrator passwords out of frontend files.

## Project layout

| Path | Purpose |
| --- | --- |
| `outputs/` | Public directory, administrator screen, setup page, and data adapter |
| `server.mjs`, `server/` | Local HTTP API, SQLite persistence, validation, and authentication |
| `data/` | Runtime database files, excluded from source control |
| `supabase/`, `supabase-schema.sql` | Cloud database schema and submission functions |
| `tests/` | API, persistence, moderation, and regional validation tests |
| `recommender/` | Python care-first placement rule, exhaustive audit, and tests |
| `scripts/serve-static.ps1` | Static preview that mirrors GitHub Pages |
| `scripts/run-result-report.mjs` | Executes checks and produces HTML/JSON results |
| `docs/` | Local operation and cloud deployment instructions |

Public-data scraping and automatic imports of real shelter directories are not included. The directory is populated through shelter submissions.
