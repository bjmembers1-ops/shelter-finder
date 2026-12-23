import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative, sep, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { createApp } from '../server/app.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const escape = value => String(value ?? '').replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const round = value => Math.round(value * 100) / 100;

export const verificationFixtures = [
  { name: 'Seoul Verification Shelter A', region: 'seoul', location: 'Seoul, Jung-gu - synthetic verification address', phone: '02-0000-0001', mapDot: { lat: 37.5665, lng: 126.9780 }, mainType: 'dogs', animalTypes: ['dogs', 'cats'] },
  { name: 'Seoul Verification Shelter B', region: 'seoul', location: 'Seoul, Jongno-gu - synthetic verification address', phone: '+82 2 0000 0002', mapDot: { lat: 37.5700, lng: 126.9900 }, mainType: 'cats', animalTypes: ['cats'] },
  { name: 'Jeju Verification Shelter A', region: 'jeju', location: 'Jeju, Jeju-si - synthetic verification address', phone: '064-000-0001', mapDot: { lat: 33.4996, lng: 126.5312 }, mainType: 'dogs', animalTypes: ['dogs'] },
  { name: 'Jeju Verification Shelter B', region: 'jeju', location: 'Jeju, Seogwipo-si - synthetic verification address', phone: '+82 64 000 0002', mapDot: { lat: 33.2541, lng: 126.5601 }, mainType: 'rabbits', animalTypes: ['rabbits', 'cats'] }
].map((value, index) => ({ ...value, contactName: 'Verification Operator', email: `shelter-${index + 1}@example.invalid`, website: '', photo: '', animals: null, workers: null, food: null, space: null }));

export function renderReport(report) {
  const status = report.success ? 'PASS' : 'NEEDS ATTENTION';
  const images = (report.browserEvidence || []).map(item => {
    const crop = item.crop;
    const image = crop && item.sourceWidth
      ? `<div style="position:relative;overflow:hidden;aspect-ratio:${Number(crop.width)}/${Number(crop.height)}"><img src="${escape(item.path)}" alt="${escape(item.caption)}" style="position:absolute;max-width:none;width:${Number(item.sourceWidth) / Number(crop.width) * 100}%;left:${-Number(crop.x) / Number(crop.width) * 100}%;top:${-Number(crop.y) / Number(crop.height) * 100}%"></div>`
      : `<img src="${escape(item.path)}" alt="${escape(item.caption)}">`;
    return `<figure>${image}<figcaption>${escape(item.caption)} <a href="${escape(item.path)}">Open the full-resolution screenshot</a>.</figcaption></figure>`;
  }).join('');
  const checks = report.scenarios.map((item, index) => `<tr><td>${index + 1}</td><td>${escape(item.name)}</td><td class="${item.passed ? 'pass' : 'fail'}">${item.passed ? 'PASS' : 'FAIL'}</td><td>${item.durationMs.toFixed(2)} ms</td><td>${escape(item.detail)}</td></tr>`).join('');
  const fixtures = report.fixtureSnapshot.map(row => `<tr><td>${escape(row.name)}</td><td>${escape(row.region === 'seoul' ? 'Seoul' : 'Jeju')}</td><td>${escape(row.phone)}</td><td>${row.latitude}, ${row.longitude}</td></tr>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shelter Finder - Seoul &amp; Jeju Result Report</title>
<style>:root{--ink:#152e36;--muted:#52656c;--accent:#087d72;--line:#d9e6e5;--paper:#f2f7f7}*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--paper);font:15px/1.65 system-ui,Arial,sans-serif}main{max-width:1080px;margin:32px auto;background:white;padding:48px;border-radius:20px;box-shadow:0 15px 50px #153c3a0a}.eyebrow{font-size:12px;font-weight:750;letter-spacing:.14em;color:var(--accent);text-transform:uppercase}h1{font-size:40px;line-height:1.15;margin:12px 0 16px}h2{font-size:23px;margin:35px 0 12px}p{margin:10px 0}.subtitle{color:var(--muted);max-width:780px}.badge{display:inline-block;background:${report.success ? '#e4f5ed' : '#fff0e8'};color:${report.success ? '#14734c' : '#9b3920'};padding:7px 14px;border-radius:100px;font-weight:750}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:28px 0}.metric{background:#f2f8f7;padding:18px;border-radius:12px}.metric strong{display:block;font-size:29px;color:var(--accent)}.metric span{font-size:12px;color:var(--muted)}.notice{padding:17px 20px;border-left:4px solid #d0a33f;background:#fff9e9;border-radius:8px;margin:20px 0}table{width:100%;border-collapse:collapse;font-size:13px;margin:14px 0}th{text-align:left;background:#edf5f4;color:#315a61;font-size:11px;letter-spacing:.03em}td,th{padding:11px 9px;vertical-align:top;border-bottom:1px solid var(--line)}td:first-child{white-space:nowrap}.pass{color:#087d54;font-weight:750}.fail{color:#b7352c;font-weight:750}code{background:#eef3f4;padding:2px 6px;border-radius:4px;font-size:12px;overflow-wrap:anywhere}pre{padding:18px;background:#142d35;color:#edf9f7;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 monospace}figure{margin:20px 0;border:1px solid var(--line);border-radius:12px;overflow:hidden}img{display:block;width:100%;height:auto}figcaption{padding:12px 16px;color:var(--muted);font-size:12px}footer{margin-top:40px;padding-top:20px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}.hash{font:11px/1.6 monospace;overflow-wrap:anywhere}@media(max-width:700px){main{margin:0;padding:24px;border-radius:0}.metrics{grid-template-columns:repeat(2,1fr)}h1{font-size:30px}table{font-size:11px}}@media print{body{background:white}main{margin:0;padding:15px;max-width:none;box-shadow:none}h2{break-after:avoid}tr,figure,.notice,.metrics{break-inside:avoid}pre{color:#152e36;background:#f1f5f5}a{color:inherit}}
</style></head><body><main>
<div class="eyebrow">Execution verification / South Korea</div><h1>Shelter Finder<br>Seoul &amp; Jeju Result Report</h1><p class="subtitle">Direct shelter registration, persistent storage, region filtering, map coordinates, visitor reviews, and administrator moderation.</p><span class="badge">${status}</span>
<p class="subtitle">Executed: ${escape(report.executedAtKST)} (Asia/Seoul)<br>Environment: Node.js ${escape(report.environment.node)} / ${escape(report.environment.platform)} / ${escape(report.environment.arch)}</p>
<div class="metrics"><div class="metric"><strong>${report.automatedTests.passed}/${report.automatedTests.total}</strong><span>Automated tests passed</span></div><div class="metric"><strong>${report.scenarios.filter(item => item.passed).length}/${report.scenarios.length}</strong><span>Execution scenarios passed</span></div><div class="metric"><strong>${report.fixtureSnapshot.length}</strong><span>Synthetic shelter records</span></div><div class="metric"><strong>2</strong><span>Target regions: Seoul &amp; Jeju</span></div></div>
<div class="notice"><strong>Evidence boundary.</strong> All shelter names, contacts, addresses, and reviews used in this report are synthetic verification fixtures. Map coordinates are approximate city-area reference points, not verified shelter premises. This is a software execution report, not a survey of actual shelters or a load/performance benchmark.</div>
<h2>1. Outcome and implementation</h2><p>${report.success ? 'The local application passed the recorded checks for the Seoul and Jeju registration-to-database workflow.' : 'One or more recorded checks failed. Review the scenario table and logs before use.'} The interface and documentation are in English. Seoul and Jeju are stored as explicit region values, and the map uses South Korea regional views. Coordinates remain optional and are not automatically invented from a region name.</p>
<p>Local operation uses a Node.js HTTP server and a persistent SQLite database. Supabase schema and Edge Function source files are included for cloud deployment. No live Supabase project or public website was deployed or changed during this verification.</p>
<h2>2. Automated verification</h2><table><thead><tr><th>Check</th><th>Result</th><th>Details</th></tr></thead><tbody><tr><td>Source syntax</td><td class="${report.syntax.passed ? 'pass' : 'fail'}">${report.syntax.passed ? 'PASS' : 'FAIL'}</td><td>${escape(report.syntax.summary)}</td></tr><tr><td>Node test suites</td><td class="${report.automatedTests.failed === 0 && report.automatedTests.passed > 0 ? 'pass' : 'fail'}">${report.automatedTests.failed === 0 && report.automatedTests.passed > 0 ? 'PASS' : 'FAIL'}</td><td>${report.automatedTests.passed} passed; ${report.automatedTests.failed} failed; ${report.automatedTests.total} total.</td></tr></tbody></table><p>Complete output is stored in <code>syntax-check.txt</code> and <code>automated-tests.tap</code> next to this report. The checks use temporary data, not the application's production database.</p>
<h2>3. Recorded execution scenarios</h2><table><thead><tr><th>#</th><th>Scenario</th><th>Result</th><th>Observed time</th><th>Evidence</th></tr></thead><tbody>${checks}</tbody></table><p class="subtitle">Observed times are wall-clock durations from one local verification run. They include application and test overhead and must not be interpreted as throughput, capacity, or production latency estimates.</p>
<h2>4. Synthetic fixture snapshot</h2><table><thead><tr><th>Synthetic record</th><th>Region</th><th>Test phone</th><th>Map reference coordinate</th></tr></thead><tbody>${fixtures}</tbody></table><p>Snapshot: ${report.fixtureSnapshot.length} published fixtures; ${report.reviewCount} stored test reviews. The Seoul and Jeju filters each returned two records in the regional scenario. This fixture snapshot is included for reproducibility; it is not an actual shelter directory.</p>
${images ? `<h2>5. Browser evidence</h2><p>Captured during a separate local browser verification using the same synthetic fixture definitions. Region selection, map display, and filtered listings were checked visually.</p>${images}` : ''}
<h2>${images ? '6' : '5'}. Run and reproduce</h2><p>Use Node.js 24 or newer. No npm dependency installation is required.</p><pre>node server.mjs\nnode scripts/run-result-report.mjs</pre><p>For Windows, double-click <code>start.cmd</code>. Open the local address printed in the terminal. On first use, open the one-time administrator setup link printed there and create your own administrator credentials. Keep the server window open while using the application.</p><p>Default application database: <code>data/shelter-finder.sqlite</code>. The report command uses a separate temporary SQLite database and does not add its fixtures to the default database.</p>
<h2>${images ? '7' : '6'}. Limits and next steps</h2><ul><li>Real shelter identity, contact details, and premises require independent confirmation.</li><li>Map backgrounds and CDN-hosted libraries require internet access.</li><li>Multi-user public use requires an actual Supabase deployment or Node hosting with HTTPS and persistent storage.</li><li>Auto-approval validates form fields and format; it is not government or licensing certification.</li><li>JSON export supports inspection and backup; an automatic JSON restore workflow is not included.</li><li>Rate limiting and application permissions were checked functionally. No penetration test, field trial, or concurrent-load benchmark was performed.</li></ul>
<footer>Report generated from recorded checks. Source fingerprint (SHA-256):<div class="hash">${escape(report.sourceFingerprint)}</div>Raw evidence: <code>result-report.json</code>. All user-facing report content is in English.</footer>
</main></body></html>`;
}

async function testFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) paths.push(...await testFiles(path));
    else if (entry.name.endsWith('.test.mjs')) paths.push(path);
  }
  return paths;
}

async function fingerprint() {
  const digest = createHash('sha256');
  async function walk(directory) {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (['.git', 'data', 'reports', 'node_modules', 'coverage'].includes(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else { digest.update(relative(projectRoot, path).replaceAll('\\', '/')); digest.update(await readFile(path)); }
    }
  }
  await walk(projectRoot);
  return digest.digest('hex');
}

async function run() {
  const destination = resolve(projectRoot, 'reports');
  await mkdir(destination, { recursive: true });
  const startedAt = new Date();
  const syntaxResult = spawnSync(process.execPath, ['scripts/check.mjs'], { cwd: projectRoot, encoding: 'utf8' });
  const syntaxOutput = `${syntaxResult.stdout || ''}${syntaxResult.stderr || ''}`;
  await writeFile(join(destination, 'syntax-check.txt'), syntaxOutput);
  const files = [...await testFiles(join(projectRoot, 'tests')), ...await testFiles(join(projectRoot, 'supabase/functions/_shared'))];
  const testsResult = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: projectRoot, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const testOutput = `${testsResult.stdout || ''}${testsResult.stderr || ''}`;
  await writeFile(join(destination, 'automated-tests.tap'), testOutput);
  const total = Number(/^# tests (\d+)/mu.exec(testOutput)?.[1] || 0);
  const passed = Number(/^# pass (\d+)/mu.exec(testOutput)?.[1] || 0);
  const failed = Number(/^# fail (\d+)/mu.exec(testOutput)?.[1] || 0);
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'shelter-result-report-'));
  const databasePath = join(temporaryDirectory, 'verification.sqlite');
  const options = { databasePath, rateLimits: { shelters: { limit: 100, windowMs: 60_000 }, reviews: { limit: 100, windowMs: 60_000 } } };
  let app = null;
  let base = '';
  let cookie = '';
  const administrator = { email: 'verification-admin@example.invalid', password: 'Verification-only-2026!' };
  const scenarios = [];
  const fixtures = [];
  let snapshot = [];
  let reviewCount = 0;
  async function launch() {
    app = createApp(options);
    await new Promise((resolveListen, reject) => { app.server.once('error', reject); app.server.listen(0, '127.0.0.1', resolveListen); });
    base = `http://127.0.0.1:${app.server.address().port}`;
  }
  async function request(path, { method = 'GET', value, admin = false } = {}) {
    const response = await fetch(base + path, { method, headers: { ...(value !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(admin && cookie ? { Cookie: cookie } : {}) }, ...(value !== undefined ? { body: JSON.stringify(value) } : {}) });
    const data = await response.json();
    return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  async function scenario(name, action) {
    const start = performance.now();
    try {
      const detail = await action();
      scenarios.push({ name, passed: true, durationMs: round(performance.now() - start), detail: detail || 'Expected response verified.' });
    } catch (error) {
      scenarios.push({ name, passed: false, durationMs: round(performance.now() - start), detail: error.message });
    }
  }
  try {
    await launch();
    await scenario('Server starts with an empty isolated database', async () => {
      assert.equal((await request('/api/health')).data.ok, true);
      assert.equal((await request('/api/shelters')).data.shelters.length, 0);
      return 'HTTP 200; SQLite ready; zero initial shelters.';
    });
    await scenario('Register two Seoul and two Jeju shelters', async () => {
      for (const input of verificationFixtures) {
        const result = await request('/api/shelters', { method: 'POST', value: input });
        assert.equal(result.status, 201);
        assert.equal(result.data.shelter.region, input.region);
        assert.equal(result.data.shelter.latitude, input.mapDot.lat);
        assert.equal(result.data.shelter.longitude, input.mapDot.lng);
        assert.equal(result.data.shelter.animals, null);
        fixtures.push(result.data.shelter);
      }
      return 'Four HTTP 201 responses; regions and optional coordinates stored; blank scores remain null.';
    });
    await scenario('Filter stored records by Seoul and Jeju', async () => {
      const all = await request('/api/shelters');
      const seoul = await request('/api/shelters?region=seoul');
      const jeju = await request('/api/shelters?region=jeju');
      assert.equal(all.data.shelters.length, 4);
      assert.equal(seoul.data.shelters.length, 2);
      assert.equal(jeju.data.shelters.length, 2);
      assert.ok(seoul.data.shelters.every(row => row.region === 'seoul'));
      assert.ok(jeju.data.shelters.every(row => row.region === 'jeju'));
      return 'All: 4; Seoul: 2; Jeju: 2. Each filtered record matches its region.';
    });
    await scenario('Reject duplicate shelter registration', async () => {
      assert.equal((await request('/api/shelters', { method: 'POST', value: verificationFixtures[0] })).status, 409);
      return 'HTTP 409; existing record preserved.';
    });
    await scenario('Reject unsupported region values', async () => {
      assert.equal((await request('/api/shelters', { method: 'POST', value: { ...verificationFixtures[0], name: 'Unsupported region fixture', region: 'busan' } })).status, 400);
      assert.equal((await request('/api/shelters?region=busan')).status, 400);
      return 'HTTP 400 for an unsupported registration region and filter.';
    });
    await scenario('Reject incomplete map coordinate pairs', async () => {
      assert.equal((await request('/api/shelters', { method: 'POST', value: { ...verificationFixtures[0], name: 'Invalid coordinate fixture', mapDot: { lat: 37.5665 } } })).status, 400);
      return 'HTTP 400; no incomplete map marker stored.';
    });
    await scenario('Save and retrieve visitor reviews', async () => {
      for (const [index, shelter] of fixtures.slice(0, 2).entries()) {
        const result = await request('/api/reviews', { method: 'POST', value: { shelterId: shelter.id, name: `Verification Reviewer ${index + 1}`, rating: 4 + index, comment: 'Synthetic review for execution verification only.' } });
        assert.equal(result.status, 201);
      }
      assert.equal((await request('/api/reviews')).data.reviews.length, 2);
      return 'Two HTTP 201 responses; two stored test reviews retrieved.';
    });
    await scenario('Deny anonymous administrator access', async () => {
      assert.equal((await request('/api/admin/shelters')).status, 401);
      assert.equal((await request('/api/admin/export')).status, 401);
      return 'HTTP 401 for private listings and export.';
    });
    await scenario('Create the first administrator once', async () => {
      const result = await request('/api/setup/admin', { method: 'POST', value: { ...administrator, token: app.setupToken } });
      assert.equal(result.status, 201);
      assert.ok(result.cookie);
      cookie = result.cookie;
      assert.equal((await request('/api/setup/admin', { method: 'POST', value: { ...administrator, token: app.setupToken } })).status, 409);
      return 'HTTP 201 with a session cookie; repeated setup rejected with HTTP 409.';
    });
    await scenario('Edit a shelter as an administrator', async () => {
      const result = await request(`/api/admin/shelters/${fixtures[0].id}`, { method: 'PATCH', admin: true, value: { phone: '02-0000-0003', region: 'seoul' } });
      assert.equal(result.status, 200);
      assert.equal(result.data.shelter.phone, '02-0000-0003');
      return 'HTTP 200; updated Seoul contact information saved.';
    });
    await scenario('Hide a shelter and its reviews, then republish', async () => {
      const id = fixtures[1].id;
      assert.equal((await request(`/api/admin/shelters/${id}`, { method: 'PATCH', admin: true, value: { published: false, verification_status: 'rejected' } })).status, 200);
      assert.equal((await request('/api/shelters')).data.shelters.length, 3);
      assert.equal((await request('/api/reviews')).data.reviews.length, 1);
      assert.equal((await request(`/api/admin/shelters/${id}`, { method: 'PATCH', admin: true, value: { published: true, verification_status: 'admin-approved' } })).status, 200);
      assert.equal((await request('/api/shelters')).data.shelters.length, 4);
      assert.equal((await request('/api/reviews')).data.reviews.length, 2);
      return 'Public totals change 4/2 -> 3/1 -> 4/2 (shelters/reviews).';
    });
    await scenario('Export shelter and review data without credentials', async () => {
      const result = await request('/api/admin/export', { admin: true });
      assert.equal(result.status, 200);
      assert.equal(result.data.shelters.length, 4);
      assert.equal(result.data.reviews.length, 2);
      assert.ok(!JSON.stringify(result.data).includes('password_hash'));
      assert.ok(!Object.hasOwn(result.data, 'sessions'));
      return 'HTTP 200; four shelters and two reviews; no password hashes or sessions.';
    });
    await scenario('Cascade-delete a separate disposable fixture', async () => {
      const shelter = await request('/api/shelters', { method: 'POST', value: { ...verificationFixtures[2], name: 'Disposable Cascade Verification Fixture' } });
      assert.equal(shelter.status, 201);
      assert.equal((await request('/api/reviews', { method: 'POST', value: { shelterId: shelter.data.shelter.id, name: 'Verification Reviewer', rating: 3, comment: 'Disposable cascade test review.' } })).status, 201);
      assert.equal((await request(`/api/admin/shelters/${shelter.data.shelter.id}`, { method: 'DELETE', admin: true })).status, 200);
      assert.equal((await request('/api/shelters')).data.shelters.length, 4);
      assert.equal((await request('/api/reviews')).data.reviews.length, 2);
      return 'Disposable shelter and dependent review deleted; four main fixtures remain.';
    });
    await scenario('Log out and revoke the administrator session', async () => {
      assert.equal((await request('/api/admin/logout', { method: 'POST', admin: true })).status, 200);
      assert.equal((await request('/api/admin/shelters', { admin: true })).status, 401);
      return 'HTTP 200 logout; the previous cookie subsequently receives HTTP 401.';
    });
    await scenario('Restart the server and retain persisted records', async () => {
      await app.close();
      await launch();
      assert.equal(app.setupToken, null);
      snapshot = (await request('/api/shelters')).data.shelters;
      reviewCount = (await request('/api/reviews')).data.reviews.length;
      assert.equal(snapshot.length, 4);
      assert.equal(reviewCount, 2);
      assert.equal((await request('/api/shelters?region=seoul')).data.shelters.length, 2);
      assert.equal((await request('/api/shelters?region=jeju')).data.shelters.length, 2);
      return 'New server instance reads four shelters, two reviews, and both region values from disk.';
    });
    await scenario('Sign in with persisted administrator credentials', async () => {
      const result = await request('/api/admin/login', { method: 'POST', value: administrator });
      assert.equal(result.status, 200);
      assert.equal(result.data.isAdmin, true);
      return 'HTTP 200 after restart; administrator membership and password hash persisted.';
    });
  } finally {
    if (app) await app.close();
    const resolvedTemporaryDirectory = resolve(temporaryDirectory);
    if (!resolvedTemporaryDirectory.startsWith(resolve(tmpdir()) + sep) || !basename(resolvedTemporaryDirectory).startsWith('shelter-result-report-')) {
      throw new Error('Temporary cleanup path is outside the verification directory.');
    }
    await rm(resolvedTemporaryDirectory, { recursive: true, force: true });
  }
  const sourceFingerprint = await fingerprint();
  let browserEvidence = [];
  try {
    const manifest = JSON.parse(await readFile(join(destination, 'browser-evidence.json'), 'utf8'));
    if (manifest.sourceFingerprint === sourceFingerprint && Array.isArray(manifest.images)) {
      for (const image of manifest.images) {
        const path = resolve(destination, image.path);
        if (path.startsWith(resolve(destination, 'screenshots') + sep) && /\.(?:jpg|png)$/iu.test(path)) {
          await readFile(path);
          browserEvidence.push({ path: image.path, caption: image.caption, region: image.region, capturedAtUTC: image.capturedAtUTC, sourceWidth: image.sourceWidth, sourceHeight: image.sourceHeight, crop: image.crop });
        }
      }
    }
  } catch {
    // Browser screenshots are optional and are attached only to matching source.
  }
  const report = {
    title: 'Shelter Finder - Seoul and Jeju Result Report', version: 1,
    executedAtUTC: startedAt.toISOString(),
    executedAtKST: new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'long' }).format(startedAt),
    environment: { node: process.versions.node, platform: process.platform, arch: process.arch },
    syntax: { passed: syntaxResult.status === 0, summary: syntaxOutput.trim().split('\n').at(-1) || 'Syntax checker produced no summary.' },
    automatedTests: { total, passed, failed, exitCode: testsResult.status },
    scenarios, fixtureSnapshot: snapshot.map(({ id, name, region, phone, latitude, longitude, published }) => ({ id, name, region, phone, latitude, longitude, published })),
    reviewCount, browserEvidence, sourceFingerprint,
    success: syntaxResult.status === 0 && testsResult.status === 0 && total > 0 && failed === 0 && scenarios.every(item => item.passed),
    syntheticData: true, productionDatabaseModified: false, liveCloudDeployed: false
  };
  await writeFile(join(destination, 'result-report.json'), JSON.stringify(report, null, 2));
  await writeFile(join(destination, 'result-report.html'), renderReport(report));
  await writeFile(join(destination, 'verification-fixtures.json'), JSON.stringify(verificationFixtures, null, 2));
  console.log(`${report.success ? 'PASS' : 'FAIL'}: ${passed}/${total} automated tests; ${scenarios.filter(item => item.passed).length}/${scenarios.length} execution scenarios.`);
  console.log(`HTML report: ${join(destination, 'result-report.html')}`);
  console.log(`Raw evidence: ${join(destination, 'result-report.json')}`);
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(error => { console.error('Result report could not be completed:', error.message); process.exitCode = 1; });
}
