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
test('starting on an older database first saves a copy without the new tables', () => {
  const f = fs.readdirSync(path.join(dir, 'backups')).find(n => n.endsWith('-before-upgrade.db'));
  const db = new DatabaseSync(path.join(dir, 'backups', f), { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM gmaps_leads').get().n, 3);
  assert.equal(db.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE name='messages'`).get().n, 0);
  db.close();
});
test('backup settings need a login and refuse other websites', async () => {
  assert.equal((await fetch(base + '/api/backup')).status, 401);
  const h = await login();
  const r = await fetch(base + '/api/backup/folder', { method: 'POST', headers: { ...h, Origin: 'https://evil.example' }, body: '{"folder":"/tmp"}' });
  assert.equal(r.status, 403);
});
test('choosing a second folder saves a copy there', async () => {
  const h = await login(), drive = path.join(dir, 'drive'); fs.mkdirSync(drive);
  const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', headers: h, body: JSON.stringify(b || {}) }); return [r.status, await r.json()]; };
  const [code, st] = await post('/api/backup/folder', { folder: drive });
  assert.equal(code, 200); assert.equal(st.second.ok, true); assert.equal(st.count, 1);
  assert.equal(fs.readdirSync(path.join(drive, 'Leader-One backups')).length, 1);
  assert.equal((await post('/api/backup/folder', { folder: 'nope' }))[0], 400);
  assert.equal((await post('/api/backup/now'))[1].first.ok, true);
  assert.equal((await (await fetch(base + '/api/backup', { headers: h })).json()).folder, drive);
});
