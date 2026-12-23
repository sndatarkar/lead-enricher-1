// Boots the real server on a spare port with a throwaway database.
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { initGmaps } from '../gmaps/db.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leader-ui-'));
const PORT = 20000 + (process.pid % 20000);
const base = `http://localhost:${PORT}`;
let child;

function seed(file) {
  const db = new DatabaseSync(file); initGmaps(db);
  const add = db.prepare(`INSERT INTO gmaps_leads (key,name,email,rating,review_count,tw_score) VALUES (?,?,?,?,?,?)`);
  add.run('a', 'Beta', 'b@clinic.in', 4.1, 10, 50);
  add.run('b', 'alpha', '', 4.9, 5, 90);
  add.run('c', 'Gamma', null, 4.5, 99, 70);
  db.close();
}
before(async () => {
  const file = path.join(dir, 'leads.db'); seed(file);
  child = spawn(process.execPath, ['server.mjs'], { cwd: root, stdio: 'ignore', env: { ...process.env, PORT: String(PORT), DB_FILE: file, APP_PASSWORD: 'secret' } });
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/login'); return; } catch { await new Promise(r => setTimeout(r, 50)); } }
  throw new Error('server did not start');
});
after(() => { child?.kill(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

async function login() {
  const r = await fetch(base + '/api/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'password=secret' });
  return { cookie: r.headers.get('set-cookie').split(';')[0] };
}
const names = async (qs, headers) => (await (await fetch(`${base}/api/gmaps/tw-leads?${qs}`, { headers })).json()).rows.map(r => r.name);

test('fonts load before login; nothing else in the folder does', async () => {
  for (const f of ['anek-latin', 'anek-latin-ext', 'anek-devanagari']) {
    const r = await fetch(`${base}/fonts/${f}.woff2`);
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'font/woff2');
  }
  for (const p of ['/fonts/LICENSE.txt', '/fonts/..%2findex.html', '/fonts/other.woff2']) assert.equal((await fetch(base + p)).status, 401);
});
test('leads can be limited to those with an email', async () => {
  assert.deepEqual(await names('email=1', await login()), ['Beta']);
});
test('leads sort by the chosen order, and unknown orders fall back to best match', async () => {
  const h = await login();
  assert.deepEqual(await names('', h), ['alpha', 'Gamma', 'Beta']);
  assert.deepEqual(await names('sort=reviews', h), ['Gamma', 'Beta', 'alpha']);
  assert.deepEqual(await names('sort=rating', h), ['alpha', 'Gamma', 'Beta']);
  assert.deepEqual(await names('sort=name', h), ['alpha', 'Beta', 'Gamma']);
  assert.deepEqual(await names('sort=toString', h), ['alpha', 'Gamma', 'Beta']);
  assert.deepEqual(await names('sort=' + encodeURIComponent('name; DROP TABLE gmaps_leads'), h), ['alpha', 'Gamma', 'Beta']);
});
test('export follows the email filter and sort', async () => {
  const csv = await (await fetch(`${base}/api/gmaps/tw-export.csv?email=1&sort=name`, { headers: await login() })).text();
  assert.equal(csv.trim().split('\n').length, 2); assert.match(csv, /Beta/);
});
