// Prospects through the real server: who may open it, and what a bad request changes.
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import { startApp } from './helpers/server.mjs';

let app, owner, eng, ids;
before(async () => { app = await startApp(); owner = await app.owner(); eng = await app.engineer(owner); ids = app.open(db => Object.fromEntries(db.prepare('SELECT username, id FROM users').all().map(u => [u.username, u.id]))); });
after(() => app?.stop());
const ask = async (as, method, p, body) => { const r = await app.req(p, { as, method, body }); return [r.status, await r.json()]; };
const allow = (as, who, on) => ask(as, 'POST', `/api/outreach/users/${ids[who]}`, { prospects: on });
const rows = [{ source_url: 'https://asha.example/', target_url: 'https://calendly.com/asha-sample' }];
const ROUTES = [['GET', '/api/prospects'], ['POST', '/api/prospects/import/preview'], ['POST', '/api/prospects/import'], ['GET', '/api/prospects/anything'], ['GET', '/api/prospects/1'], ['GET', '/api/prospects/emails'], ['GET', '/api/prospects/settings'], ['GET', '/api/prospects/log'],
  ...['checks', 'settings', 'templates', 'templates/1/save', 'templates/1/delete', '1/decide', '1/recheck', '1/find-email', '1/email', '1/details', '1/draft', '1/reply', '1/delete', 'emails/1/save', 'emails/1/approve', 'emails/1/back', 'emails/1/copy', 'emails/1/sent', 'emails/1/preview'].map(p => ['POST', '/api/prospects/' + p])];

test('nobody gets in without being named, not even an owner', async () => {
  for (const [m, p] of ROUTES) {
    assert.equal((await app.req(p, { method: m, body: m === 'POST' ? { rows } : undefined })).status, 401, p);
    for (const as of [owner, eng]) { const [code, j] = await ask(as, m, p, m === 'POST' ? { rows } : undefined); assert.equal(code, 403, p); assert.match(j.error, /Prospects/); }
  }
  assert.equal((await ask(owner, 'GET', '/api/me'))[1].prospects, false); assert.equal(app.open(db => db.prepare('SELECT COUNT(*) n FROM prospects').get().n), 0);
});
test('only an owner can name people, and it is logged', async () => {
  assert.equal((await allow(eng, 'gita', true))[0], 403); assert.equal((await allow(owner, 'gita', 'yes'))[0], 400);
  assert.equal((await allow(owner, 'gita', true))[1].user.prospects, true); assert.equal((await ask(eng, 'GET', '/api/me'))[1].prospects, true); assert.equal((await ask(eng, 'GET', '/api/prospects'))[0], 200); assert.equal((await ask(owner, 'GET', '/api/prospects'))[0], 403);
  assert.equal((await ask(eng, 'GET', '/api/outreach/users'))[0], 403, 'no other owner page opens with it');
  assert.equal((await allow(owner, 'gita', false))[0], 200); assert.equal((await ask(eng, 'GET', '/api/prospects'))[0], 403, 'taken away at once');
  assert.deepEqual(app.open(db => db.prepare(`SELECT action FROM activity WHERE action LIKE 'prospects access%' ORDER BY id`).all().map(a => a.action)), ['prospects access given', 'prospects access taken away']);
});
test('a named person previews, imports and sees the websites', async () => {
  await allow(owner, 'owner', true);
  const [, p] = await ask(owner, 'POST', '/api/prospects/import/preview', { rows }); assert.equal(p.added, 1); assert.equal((await ask(owner, 'GET', '/api/prospects'))[1].total, 0);
  const [code, r] = await ask(owner, 'POST', '/api/prospects/import', { rows, file: 'a.csv' }); assert.equal(code, 200); assert.equal(r.added, 1);
  const [, l] = await ask(owner, 'GET', '/api/prospects'); assert.equal(l.total, 1); assert.equal(l.rows[0].website, 'asha.example'); assert.equal((await ask(owner, 'GET', '/api/prospects/' + l.rows[0].id))[1].target_url, 'https://calendly.com/asha-sample');
});
test('bad requests are refused, and other websites cannot import', async () => {
  assert.equal((await ask(owner, 'POST', '/api/prospects/import', {}))[0], 400); assert.equal((await app.req('/api/prospects/import', { as: owner, method: 'POST' })).status, 400); assert.equal((await app.req('/api/prospects/nope', { as: owner })).status, 404);
  assert.equal((await app.req('/api/prospects/import', { as: owner, method: 'POST', body: { rows }, headers: { Origin: 'https://evil.example' } })).status, 403);
});
test('one website goes from review to a sent email through the server, and out again', async () => {
  const get = async (p) => (await ask(owner, 'GET', '/api/prospects' + p))[1], post = async (p, b = {}) => { const [code, j] = await ask(owner, 'POST', '/api/prospects' + p, b); return { code, ...j }; };
  const { id } = (await get('?q=asha')).rows[0]; assert.deepEqual((await get('/' + id)).findings.price, []); assert.equal((await post(`/${id}/find-email`)).code, 400); assert.equal((await post(`/${id}/decide`, { decision: 'fits', group: 'A', city: 'Pune' })).code, 200); assert.equal((await post(`/${id}/email`, { email: 'x@asha.example' })).code, 400);
  app.open(db => db.prepare(`INSERT INTO prospect_contacts (prospect_id,email,source_url,found_at,confirmed_by) VALUES (?,'hi@asha.example','https://asha.example/contact',?,1)`).run(id, Date.now()));
  const { templates, sender } = await get('/settings'); assert.equal(templates.length, 3); assert.match(sender.business, /Meeticulous/); const no = await post(`/${id}/draft`, { template: templates[0].id }); assert.equal(no.code, 400); assert.match(no.error, /first name/);
  assert.equal((await post(`/${id}/details`, { first_name: 'Asha', service: 'coaching', price: '₹500', payment_step: 'they send a screenshot' })).code, 200); const m = (await post(`/${id}/draft`, { template: templates[0].id })).id; assert.equal((await post(`/emails/${m}/save`, { subject: 'Hi', body: 'Hello Asha' })).code, 200); assert.match((await post(`/emails/${m}/preview`, { body: 'Hello <b>' })).html, /Hello &lt;b&gt;/);
  assert.equal((await post(`/emails/${m}/approve`)).code, 200); assert.match((await post(`/emails/${m}/copy`)).error, /Settings/); assert.equal((await post('/settings', { senderName: '' })).code, 400); assert.equal((await post('/settings', { ...sender, senderName: 'Olive', signature: 'Thanks,\nOlive' })).code, 200); assert.equal((await post(`/emails/${m}/copy`)).to, 'hi@asha.example'); assert.equal((await post(`/emails/${m}/sent`)).code, 200);
  assert.equal((await get('/' + id)).contact.email, 'hi@asha.example'); assert.deepEqual((await get('/emails?tab=later')).rows.map(r => r.website), ['asha.example']); assert.equal((await ask(owner, 'GET', '/api/prospects/emails?tab=x'))[0], 400); assert.ok((await get('/log')).rows.some(r => r.action === 'prospect details viewed' && r.name === 'Olive Owner'));
  assert.equal((await post(`/${id}/reply`, { said: 'no' })).code, 200); assert.equal((await get('/' + id)).contact, null); assert.equal((await post(`/${id}/delete`, {})).code, 400, 'needs a clear yes'); assert.equal((await post(`/${id}/delete`, { sure: true })).code, 200); assert.equal((await ask(owner, 'GET', '/api/prospects/' + id))[0], 404); assert.equal((await post('/import', { rows })).skipped.dnc, 1);
  assert.equal((await post('/checks', { on: false })).code, 200); assert.equal((await get('')).checks.on, false); assert.equal((await post('/checks', {})).code, 400); assert.equal((await post('/templates', { name: 'x', number: 1, subject: 's', body: 'b' })).code, 200);
});
