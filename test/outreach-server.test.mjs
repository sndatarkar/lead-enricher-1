import { test, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startApp } from './helpers/server.mjs';

let app, owner, eng;
before(async () => {
  app = await startApp({ seed: (db) => db.prepare(`INSERT INTO gmaps_leads (key,name) VALUES ('k1','Alpha')`).run() });
  fs.writeFileSync(path.join(app.dir, '.env'), 'SMTP_USER=me@x.in\nSMTP_PASS=topsecretpass\n');
});
after(() => app?.stop());

test('before setup every page leads to setup and the API stays shut', async () => {
  assert.match(await (await app.req('/')).text(), /set-up code/i);
  for (const p of ['/api/gmaps/stats', '/api/gmaps/tw-leads', '/api/rows', '/api/progress', '/api/backup', '/api/me', '/api/outreach/users', '/admin/lists', '/api/nope'])
    assert.equal((await app.req(p)).status, 401, p);
  assert.equal((await app.req('/api/setup', { method: 'POST', form: { code: 'WRONG', name: 'x', username: 'xxxx', password: 'long enough' } })).status, 400);
});
test('setup signs the owner in with a safe cookie, then closes', async () => {
  const code = app.output().match(/set-up code: (\S+)/i)[1];
  const r = await app.req('/api/setup', { method: 'POST', form: { code, name: 'Olive Owner', username: 'owner', password: 'owner password' } });
  const c = r.headers.get('set-cookie'); assert.equal(r.status, 303); assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Strict/); assert.match(c, /Path=\//);
  owner = c.split(';')[0]; eng = await app.engineer(owner);
  assert.match(await (await app.req('/')).text(), /Sign in/);
  assert.equal((await app.req('/api/setup', { method: 'POST', form: { code, name: 'x', username: 'evil', password: 'long enough' } })).status, 400);
});
test('a wrong password shows a message and does not echo what was typed', async () => {
  const r = await app.req('/api/login', { method: 'POST', form: { username: '<b>x', password: 'zzzzzz' } }), html = await r.text();
  assert.equal(r.status, 401); assert.equal(r.headers.get('set-cookie'), null); assert.match(html, /role=alert/); assert.ok(!html.includes('<b>x') && !html.includes('zzzzzz'));
});
test('each person is told who they are', async () => {
  assert.deepEqual(await (await app.req('/api/me', { as: eng })).json(), { name: 'Gita Sample', username: 'gita', role: 'gtm_engineer', prospects: false });
});
test('GTM Engineer gets 403 on owner routes and can do daily work', async () => {
  for (const [m, p] of [['GET', '/api/gmaps/tw-export.csv'], ['GET', '/api/gmaps/export.csv'], ['POST', '/api/gmaps/tw-regrade-all'], ['GET', '/admin/lists'], ['GET', '/api/rows'], ['POST', '/api/reset'], ['GET', '/api/backup'], ['GET', '/api/outreach/users'], ['GET', '/api/outreach/settings'], ['GET', '/api/gmaps/%74w-export.csv']])
    assert.equal((await app.req(p, { as: eng, method: m })).status, 403, p);
  assert.equal((await (await app.req('/api/gmaps/tw-leads', { as: eng })).json()).total, 1);
  assert.equal((await app.req('/api/gmaps/leads/k1/status', { as: eng, method: 'POST', body: { status: 'contacted' } })).status, 200);
});
test('a status change records who made it', () => {
  const r = app.open(db => db.prepare(`SELECT u.username, a.lead_key, a.detail_json FROM activity a JOIN users u ON u.id=a.user_id WHERE a.action='status'`).get());
  assert.equal(r.username, 'gita'); assert.equal(r.lead_key, 'k1'); assert.match(r.detail_json, /contacted/);
});
test('settings show only connected or not, never the secret', async () => {
  const text = await (await app.req('/api/outreach/settings', { as: owner })).text();
  assert.deepEqual(JSON.parse(text).connections, { email: true, ai: false }); assert.ok(!text.includes('topsecret') && !text.includes('me@x.in'));
});
test('the owner can disable a person, which signs them out', async () => {
  const people = (await (await app.req('/api/outreach/users', { as: owner })).json()).users; assert.ok(!JSON.stringify(people).includes('scrypt'));
  const id = people.find(u => u.username === 'gita').id;
  assert.equal((await app.req(`/api/outreach/users/${id}`, { as: owner, method: 'POST', body: { active: false } })).status, 200);
  assert.equal((await app.req('/api/me', { as: eng })).status, 401);
  await app.req(`/api/outreach/users/${id}`, { as: owner, method: 'POST', body: { active: true } }); eng = await app.signIn('gita', 'engineer pass');
  assert.equal((await app.req('/api/outreach/users', { as: owner, method: 'POST', body: { name: 'x', username: 'gita', password: 'long enough', role: 'gtm_engineer' } })).status, 400);
});
test('other websites and other host names are refused', async () => {
  assert.equal((await app.req('/api/gmaps/leads/k1/status', { as: owner, method: 'POST', body: {}, headers: { Origin: 'https://evil.example' } })).status, 403);
  const code = await new Promise((ok, no) => http.get({ host: '127.0.0.1', port: app.port, path: '/', headers: { Host: 'evil.example' } }, r => { r.resume(); ok(r.statusCode); }).on('error', no));
  assert.equal(code, 403);
});
test('other computers cannot connect', async (t) => {
  const ip = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address;
  if (!ip) return t.skip('no network');
  await assert.rejects(fetch(`http://${ip}:${app.port}/`));
});
test('live progress hides backlink contacts from the GTM Engineer', async () => {
  const listen = async (as) => { const c = new AbortController(), r = await fetch(app.base + '/api/progress', { headers: { cookie: as }, signal: c.signal }); let text = ''; (async () => { try { for await (const x of r.body) text += Buffer.from(x); } catch { /* closed */ } })(); return { get text() { return text; }, stop: () => c.abort() }; };
  const a = await listen(owner), b = await listen(eng);
  await app.req('/api/start', { as: owner, method: 'POST' });
  await app.until(() => a.text.includes('"done"'), 'the owner to hear it'); await new Promise(r => setTimeout(r, 100));
  assert.ok(!b.text.includes('"type"')); a.stop(); b.stop();
});
test('signing out works', async () => {
  const c = await app.signIn('owner', 'owner password'); assert.equal((await app.req('/api/logout', { as: c, method: 'POST' })).status, 200);
  assert.equal((await app.req('/api/me', { as: c })).status, 401); assert.equal((await app.req('/api/me', { as: owner })).status, 200);
});

const RUNNING = (db) => { db.prepare(`INSERT INTO jobs (id,city,params_json,status,total_cells,done_cells) VALUES (1,'Nagpur','{"cap":5}','running',1,0)`).run(); db.prepare(`INSERT INTO searches (job_id,area,query,status) VALUES (1,'Sadar','Dentist','pending')`).run(); };
const job = (a) => a.open(db => ({ ...db.prepare('SELECT status FROM jobs').get(), cell: db.prepare('SELECT status FROM searches').get().status }));
test('an interrupted search waits while Docker is not ready, instead of failing every step', async (t) => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'nodocker-')); const a = await startApp({ seed: RUNNING, env: { PATH: empty, Path: empty } });
  t.after(async () => { await a.stop(); fs.rmSync(empty, { recursive: true, force: true }); });
  await a.until(() => /Waiting for Docker/.test(a.output()), 'the waiting message');
  assert.deepEqual(job(a), { status: 'queued', cell: 'pending' });
});
test('an interrupted search carries on by itself once Docker is ready', { skip: process.platform === 'win32' }, async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'docker-')); fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\n[ "$1" = info ] && exit 0\nexit 1\n', { mode: 0o755 });
  const a = await startApp({ seed: RUNNING, env: { PATH: bin + path.delimiter + process.env.PATH } });
  t.after(async () => { await a.stop(); fs.rmSync(bin, { recursive: true, force: true }); });
  await a.until(() => job(a).status === 'done', 'the search to finish');
});
test('opening the app twice leaves the first one and its searches alone', async (t) => {
  const { spawnSync } = await import('node:child_process'); const a = await startApp(); t.after(() => a.stop());
  a.open(RUNNING);
  const r = spawnSync(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(a.port), DB_FILE: a.file }, encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 3); assert.match(r.stderr, /already running/);
  assert.deepEqual(job(a), { status: 'running', cell: 'pending' });
});
test('stopping the app leaves everything in leads.db alone', { skip: process.platform === 'win32' }, async (t) => {
  const a = await startApp(); t.after(() => a.stop()); await a.owner(); // recent change
  const exited = a.exited(); a.interrupt(); await exited;
  assert.deepEqual(fs.readdirSync(a.dir).filter(f => f.startsWith('leads.db')), ['leads.db']);
  assert.equal(a.open(db => db.prepare('SELECT COUNT(*) n FROM users').get().n), 1);
});
test('the GTM Engineer can approve, undo, pause and add do-not-contact, but not resume or remove', async () => {
  const id = app.open(db => { db.prepare(`INSERT INTO gmaps_leads (key,name,email) VALUES ('k9','Nine','nine@clinic.in')`).run(); return Number(db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status) VALUES ('k9','first','nine@clinic.in','Hi','Body','draft')`).run().lastInsertRowid); });
  const post = async (p, as, body = {}) => (await app.req('/api/outreach' + p, { as, method: 'POST', body })).status;
  const at = () => app.open(db => db.prepare('SELECT status, approved_by FROM messages WHERE id=?').get(id));
  assert.equal(await post(`/messages/${id}/approve`, eng), 200); assert.equal(at().status, 'approved'); assert.ok(at().approved_by);
  assert.equal(await post(`/messages/${id}/undo`, eng), 200); assert.equal(at().status, 'draft'); assert.equal(await post('/messages/99999/approve', eng), 400);
  assert.equal(await post('/pause', eng), 200); assert.equal((await (await app.req('/api/outreach/sending', { as: eng })).json()).paused, true); assert.equal(await post('/resume', eng), 403); assert.equal(await post('/resume', owner), 200);
  assert.equal(await post('/dnc', eng, { email: 'stop@clinic.in', reason: 'asked' }), 200); assert.equal(await post('/dnc', eng, {}), 400); assert.equal((await app.req('/api/outreach/dnc', { as: eng })).status, 403);
  const { list } = await (await app.req('/api/outreach/dnc', { as: owner })).json(); assert.equal(list[0].email, 'stop@clinic.in');
  assert.equal((await app.req('/api/outreach/dnc/' + list[0].id, { as: eng, method: 'DELETE' })).status, 403); assert.equal((await app.req('/api/outreach/dnc/' + list[0].id, { as: owner, method: 'DELETE' })).status, 200);
});
test('the owner saves sender details; the GTM Engineer cannot see or change email settings', async () => {
  const post = (p, as, body = {}) => app.req('/api/outreach' + p, { as, method: 'POST', body });
  for (const p of ['/settings', '/check-mail', '/test-email']) assert.equal((await post(p, eng)).status, 403, p);
  const early = await post('/test-email', owner); assert.equal(early.status, 400); assert.match((await early.json()).error, /sender/i);
  const good = { senderName: 'Asha\r\nBcc: x@y.in', legalName: 'Rajmudra Media', address: '1 Sample Road\nNagpur', signature: ' Dhanyavaad,\r\nAsha ', services: ' Websites\r\nSEO ', voice: 'Hi there', proof: 'Work', booking: ' calls.example.in/asha ', testAddress: 'owner@me.in' };
  for (const bad of [{ ...good, senderName: ' ' }, { ...good, address: '' }, { ...good, testAddress: 'nope' }, { ...good, legalName: 'x'.repeat(500) }, { ...good, signature: 'x'.repeat(500) }, { ...good, booking: 'my page' }, { ...good, booking: 'javascript:alert(1)' }, { ...good, booking: 'http://x.in' }]) assert.equal((await post('/settings', owner, bad)).status, 400);
  assert.equal((await post('/settings', owner, { ...good, live: true })).status, 200);
  const s = await (await app.req('/api/outreach/settings', { as: owner })).json(); assert.deepEqual(s.identity, { senderName: 'Asha Bcc: x@y.in', legalName: 'Rajmudra Media', address: '1 Sample Road\nNagpur', signature: 'Dhanyavaad,\nAsha' }); assert.equal(s.testAddress, 'owner@me.in'); assert.deepEqual([s.services, s.voice, s.proof, s.booking], ['Websites\nSEO', 'Hi there', 'Work', 'https://calls.example.in/asha']); assert.equal(s.live, false);
});
test('the GTM Engineer can write, preview and approve an email', async () => {
  app.open(db => db.prepare(`INSERT INTO gmaps_leads (key,name,email,website) VALUES ('ChIJ/x+1','Ten','ten@clinic.in','https://instagram.com/ten')`).run());
  const ask = async (p, body) => { const r = await app.req('/api/outreach' + p, { as: eng, ...(body && { method: 'POST', body }) }); return { code: r.status, ...(await r.json()) }; };
  assert.ok((await ask('/emails?tab=write&q=ten')).rows.some(r => r.key === 'ChIJ/x+1'));
  const { id } = await ask('/drafts', { leadKey: 'ChIJ/x+1' }), m = await ask('/messages/' + id); assert.equal(m.email.to_email, 'ten@clinic.in'); assert.equal(m.lead.name, 'Ten');
  const p = await ask('/preview', { body: 'Hello <b>there</b>' }); assert.match(p.html, /Hello &lt;b&gt;/); assert.match(p.html, /src="data:image\/png;base64,/); assert.doesNotMatch(p.html, /cid:/); assert.ok(p.html.indexOf('fonts.googleapis') > p.html.indexOf('Hello')); // a slow font must not hold up the text
  assert.equal((await ask(`/messages/${id}/save`, { to: 'ten@clinic.in', subject: 'Hi', body: 'Only 5 left' })).code, 200);
  const no = await ask(`/messages/${id}/approve`, {}); assert.equal(no.code, 400); assert.equal(no.warnings.length, 1); assert.equal((await ask(`/messages/${id}/approve`, { warningsAck: true })).code, 200);
  assert.equal((await ask('/emails?tab=queue')).rows[0].id, id); assert.equal((await ask('/emails?tab=nope')).code, 400); assert.equal((await ask('/messages/99999')).code, 404);
  const n = (await ask('/drafts', { leadKey: 'k9' })).id; assert.equal((await ask(`/messages/${n}/skip`, { reason: 'other' })).code, 200);
});
test('the GTM Engineer can read, mark and answer a reply', async () => {
  app.open(db => { db.prepare(`INSERT INTO gmaps_leads (key,name,email) VALUES ('r1','Eleven','eleven@clinic.in')`).run(); db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status,test,message_id,sent_at) VALUES ('r1','first','eleven@clinic.in','Hi','Body','sent',1,'<o@x>',1)`).run(); db.prepare(`INSERT INTO replies (lead_key,message_id,from_email,subject,body,received_at,label,test) VALUES ('r1','<i@y>','owner@me.in','Re: Hi','Yes',2,'unsure',1)`).run(); });
  const ask = async (p, body) => { const r = await app.req('/api/outreach' + p, { as: eng, ...(body && { method: 'POST', body }) }); return { code: r.status, ...(await r.json()) }; };
  assert.equal((await ask('/sending')).replies, 1); const { id } = (await ask('/replies')).rows[0]; assert.equal((await ask('/replies/' + id)).items.length, 2);
  assert.equal((await ask(`/replies/${id}/label`, { label: 'interested' })).code, 200); assert.equal((await ask(`/replies/${id}/send`, { body: ' ' })).code, 400); assert.equal((await ask(`/replies/${id}/send`, { body: 'Here you go' })).code, 200);
  assert.equal((await ask('/replies?tab=done')).rows.length, 1); assert.equal((await ask('/results')).tests, 1); assert.equal((await ask('/replies?tab=x')).code, 400); assert.equal((await ask('/replies/999')).code, 404);
});
test('only the owner can turn on real sending, and not before the mailbox works', async () => {
  const post = (p, as, body = {}) => app.req('/api/outreach' + p, { as, method: 'POST', body }); for (const p of ['/go-live', '/go-live/check', '/test-mode']) assert.equal((await post(p, eng)).status, 403, p);
  const { items } = await (await post('/go-live/check', owner)).json(); assert.equal(items.length, 7); assert.equal(items[0].ok, false);
  const r = await post('/go-live', owner, { understood: true, rules: true }); assert.equal(r.status, 400); assert.equal((await r.json()).items.length, 7); assert.equal((await (await app.req('/api/outreach/sending', { as: owner })).json()).live, false);
});
