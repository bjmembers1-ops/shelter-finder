import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server/app.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
function option(name, fallback) {
  const position = args.indexOf(name);
  if (position < 0) return fallback;
  if (!args[position + 1] || args[position + 1].startsWith('--')) throw new Error(`${name} requires a value.`);
  return args[position + 1];
}
const port = Number(option('--port', process.env.PORT || '4173'));
const host = option('--host', process.env.HOST || '127.0.0.1');
const databasePath = resolve(option('--db', process.env.SHELTER_DATABASE_PATH || resolve(root, 'data/shelter-finder.sqlite')));
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be between 0 and 65535.');
const app = createApp({ databasePath });
app.server.on('error', async error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Run: node server.mjs --port ${port + 1}` : error.message);
  await app.close();
  process.exitCode = 1;
});
app.server.listen(port, host, () => {
  const actualPort = app.server.address().port;
  const localHost = ['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host;
  const url = `http://${localHost.includes(':') ? `[${localHost}]` : localHost}:${actualPort}`;
  console.log(`Shelter Finder: ${url}`);
  console.log(`Database: ${databasePath}`);
  if (app.setupToken) console.log(`First administrator setup: ${url}/setup.html#token=${app.setupToken}`);
  else console.log(`Administrator: ${url}/admin.html`);
  console.log('Press Ctrl+C to stop. Registered data is kept on disk.');
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close(); process.exit(0); });
