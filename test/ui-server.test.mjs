// Leads list, fonts and backups through the real server.
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startApp } from './helpers/server.mjs';

let app, base, dir, cookie;
before(async () => {
  app = await startApp({ seed(db) {
    const add = db.prepare(`INSERT INTO gmaps_leads (key,name,email,rating,review_count,tw_score) VALUES (?,?,?,?,?,?)`);
    add.run('a', 'Beta', 'b@clinic.in', 4.1, 10, 50); add.run('b', 'alpha', '', 4.9, 5, 90); add.run('c', 'Gamma', null, 4.5, 99, 70);
  } });
  ({ base, dir } = app); cookie = await app.owner();
});
after(() => app?.stop());
const login = async () => ({ cookie });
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
test('every screen sits in one tool and can be opened from the rails', async () => {
  const page = await (await fetch(base + '/', { headers: await login() })).text();
  const list = (name) => new Function('return ' + page.match(new RegExp(`const ${name}=(.+?);`))[1])();
  const tools = list('TOOLS'), views = list('VIEWS'), ownerOnly = list('OWNER_VIEWS');
  assert.deepEqual(Object.keys(tools), ['leader', 'mailer', 'poster', 'prospects']);
  assert.deepEqual([...Object.values(tools).flat(), 'people'].sort(), [...views].sort());
  for (const t of Object.keys(tools)) assert.match(page, new RegExp(`<button[^>]+data-tool="${t}"`));
  for (const v of views) {
    assert.match(page, new RegExp(`<section class="view[^"]*" id="v-${v}"`));
    const menu = page.match(new RegExp(`<a href="#${v}"[^>]*>`))[0];
    assert.equal(menu.includes('owner-only'), ownerOnly.includes(v), v); assert.equal(menu.includes('named-only'), tools.prospects.includes(v), v);
  }
  assert.deepEqual(ownerOnly, ['backlinks', 'people', 'mail-settings', 'poster-settings']);
  assert.ok(page.indexOf('id="mlPanel"') > page.indexOf('id="v-mail-settings"'), 'email settings are in Mailer');
  assert.deepEqual(tools.poster, ['poster', 'poster-week', 'poster-posted', 'poster-settings']); assert.doesNotMatch(page, /Coming soon|isn't built yet/);
});
test('Semrush columns are matched by name, and only matched cells are sent', async () => {
  const page = await (await fetch(base + '/', { headers: await login() })).text(), src = page.replace(/\r/g, '').match(/\/\/ -+ prospects -+\n([\s\S]*?)\nconst prShow=/)[1];
  const { prGuess, prRows, prSheets } = new Function(src + ';return {prGuess,prRows,prSheets}')();
  const links = ['Page ascore', 'Source title', 'Source url', 'Target url', 'Anchor', 'Nofollow', 'First seen', 'Last seen'], none = { status: -1, note: -1, group: -1 }, domains = ['Domain ascore', 'Domain', 'Backlinks', 'IP Address', 'Country', 'First seen', 'Last seen'];
  assert.deepEqual(prGuess(links), { site: 2, target: 3, anchor: 4, country: -1, seen: 7, ...none }); assert.deepEqual(prGuess(domains), { site: 1, target: -1, anchor: -1, country: 4, seen: 6, ...none }); assert.equal(prGuess(['Name', 'Domain ascore']).site, -1);
  assert.deepEqual(prGuess(['Website', 'Status', 'What we found', 'Calendly link?', 'Likely group', 'Link last seen by Semrush', 'Why it was picked']), { site: 0, target: -1, anchor: -1, country: -1, seen: 5, status: 1, note: 2, group: 4 }, 'a list made by hand');
  assert.deepEqual(prSheets({ SheetNames: ['Shortlist', 'Not a fit', 'Options'], Workbook: { Sheets: [{ Hidden: 0 }, {}, { Hidden: 1 }] } }), ['Shortlist', 'Not a fit']); assert.deepEqual(prSheets({ SheetNames: ['Sheet1'] }), ['Sheet1']);
  assert.deepEqual(prRows([['9', 'Asha, private', 'https://asha.example/a', 'https://calendly.com/asha', 'Book', 'false', 'x', 46357]], prGuess(links)), [{ source_url: 'https://asha.example/a', target_url: 'https://calendly.com/asha', anchor: 'Book', last_seen: 46357 }]);
  assert.deepEqual(prRows([['9', 'asha.example', '3', '1.2.3.4', 'IN', 'x', '2026-12-01']], prGuess(domains)), [{ domain: 'asha.example', country: 'IN', last_seen: '2026-12-01' }]);
  assert.deepEqual(prRows([['https://asha.example', 'Abroad']], { ...prGuess(['Website', 'Why not']), status: 'Not a fit' }), [{ source_url: 'https://asha.example', note: 'Abroad', status: 'Not a fit' }], 'one decision for a whole sheet');
});
test('a post that changed loses its ticks', async () => {
  const page = await (await fetch(base + '/', { headers: await login() })).text(), src = page.replace(/\r/g, '').match(/\/\/ -+ poster -+\n([\s\S]*?)\nconst poList=/)[1];
  const { PO, poCard } = new Function('isOwner', 'esc', 'cap', 'copyable', 'link', 'location', src + ';return {PO,poCard}')(() => true, String, String, String, String, { hash: '#poster' });
  const post = { id: 1, voice: 'brand', kind: 'tip', status: 'draft', text: 'a', version: 'v1', confirm: ['True?'], warnings: [], length: 1 };
  poCard(post); PO.ticks[1].add(0); assert.match(poCard(post), /checked>/); assert.doesNotMatch(poCard({ ...post, text: 'b', version: 'v2' }), /checked>/); assert.match(poCard({ ...post, version: 'v2' }), /Approve once checked/);
});
