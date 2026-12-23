import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ignored = new Set(['.git', 'node_modules', 'data', 'coverage']);
let checked = 0;
const failures = [];

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile()) await check(path);
  }
}

async function check(path) {
  const extension = extname(path);
  if (extension === '.mjs' || extension === '.js') {
    const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
    checked += 1;
    if (result.status !== 0) failures.push(`${relative(root, path)}\n${result.stderr || result.error}`);
  } else if (extension === '.html') {
    const html = await readFile(path, 'utf8');
    let index = 0;
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      index += 1;
      const [, attributes, source] = match;
      if (/\bsrc\s*=/i.test(attributes) || !source.trim()) continue;
      const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1] || '';
      if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) continue;
      checked += 1;
      try {
        if (type === 'module') {
          const result = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: source, encoding: 'utf8' });
          if (result.status !== 0) throw new Error(result.stderr || result.error);
        } else {
          new vm.Script(source, { filename: `${relative(root, path)}:inline-script-${index}` });
        }
      } catch (error) {
        failures.push(error.stack || String(error));
      }
    }
  }
}

await walk(root);
if (failures.length) {
  console.error(failures.join('\n\n'));
  process.exitCode = 1;
} else {
  console.log(`Syntax checks passed (${checked} JavaScript files and inline scripts).`);
}
