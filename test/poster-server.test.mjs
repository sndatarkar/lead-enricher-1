// Poster through the real server: who may do what, and what a bad request changes.
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import { startApp } from './helpers/server.mjs';
import { initOutreach } from '../outreach/db.mjs';
import { initPoster } from '../poster/db.mjs';
import { addDraft } from '../poster/posts.mjs';

let app, owner, eng;
before(async () => { app = await startApp(); owner = await app.owner(); eng = await app.engineer(owner); });
after(() => app?.stop());
let n = 0;
const draft = (o = {}) => app.open((db) => { const O = initOutreach(db); initPoster(O); const r = addDraft(O, { voice: 'founder', lane: 'planned', kind: 'joke', text: `sample line ${++n}`, ...o }, { now: Date.now() }); assert.equal(r.error, undefined); return r.id; });
const ask = async (as, method, p, body) => { const r = await app.req('/api/poster' + p, { as, method, body }); return [r.status, await r.json()]; };
const status = async (as, id) => (await ask(as, 'GET', '/today'))[1].ready.some(p => p.id === id);

const BOTH = [['GET', '/today'], ['GET', '/week'], ['GET', '/posted'], ['POST', '/ideas'], ['POST', '/ideas/1/remove'], ['POST', '/posts/1/save'], ['POST', '/posts/1/posted'], ['POST', '/posts/1/results']];
const OWNER_ONLY = [['POST', '/posts/1/approve'], ['POST', '/posts/1/skip'], ['POST', '/posts/1/back'], ['POST', '/posts/1/day'], ['POST', '/approve-many'], ['POST', '/extra'], ['GET', '/settings'], ['POST', '/settings']];

test('nothing opens before signing in, and other websites are refused', async () => {
  for (const [m, p] of [...BOTH, ...OWNER_ONLY]) {
    assert.equal((await app.req('/api/poster' + p, { method: m, body: m === 'POST' ? {} : undefined })).status, 401, p);
    if (m === 'POST') assert.equal((await app.req('/api/poster' + p, { as: owner, method: m, body: {}, headers: { Origin: 'https://evil.example' } })).status, 403, p);
  }
});
test('a GTM Engineer can add, edit, post and enter results, but not approve or open settings', async () => {
  for (const [m, p] of OWNER_ONLY) assert.equal((await ask(eng, m, p, m === 'POST' ? {} : undefined))[0], 403, p);
  for (const p of ['/today', '/week', '/posted']) assert.equal((await ask(eng, 'GET', p))[0], 200, p);
  const [code, { id: note }] = await ask(eng, 'POST', '/ideas', { text: 'A client said hello' }); assert.equal(code, 200); const seen = (await ask(owner, 'GET', '/today'))[1]; assert.deepEqual([seen.notes[0].text, seen.notes[0].id, seen.notesThisWeek], ['A client said hello', note, 1]);
  const id = draft(); assert.deepEqual(await ask(eng, 'POST', `/posts/${id}/save`, { text: 'better words' }), [200, { ok: true, warnings: [] }]); assert.equal((await ask(owner, 'POST', `/posts/${id}/approve`, { seen: 'old' }))[0], 400); const { version } = (await ask(owner, 'GET', '/week'))[1].spares.find(p => p.id === id); assert.equal((await ask(owner, 'POST', `/posts/${id}/approve`, { seen: version }))[0], 200); assert.ok(await status(eng, id));
  assert.equal((await ask(eng, 'POST', `/posts/${id}/posted`, { url: 'https://x.com/a/status/1' }))[0], 200); assert.equal((await ask(eng, 'POST', `/posts/${id}/results`, { views: '120' }))[0], 200); assert.equal((await ask(eng, 'GET', '/posted'))[1].posts[0].views, 120);
});
test('the owner approves, moves, skips and approves several', async () => {
  const a = draft(), b = draft({ confirm: ['True?'] }), c = draft();
  assert.equal((await ask(owner, 'POST', `/posts/${b}/approve`, {}))[0], 400); assert.deepEqual((await ask(owner, 'POST', '/approve-many', { posts: (await ask(owner, 'GET', '/week'))[1].spares.filter(p => [a, b].includes(p.id)).map(p => ({ id: p.id, seen: p.version })) }))[1], { approved: 1, left: 1 }); assert.equal((await ask(owner, 'POST', `/posts/${b}/approve`, { confirmed: [0] }))[0], 200);
  assert.equal((await ask(owner, 'POST', `/posts/${a}/back`, {}))[0], 200); assert.equal((await ask(owner, 'POST', `/posts/${a}/day`, { day: '2099-01-01' }))[0], 200); assert.ok((await ask(owner, 'GET', '/week'))[1].days.some(d => d.day === '2099-01-01' && d.posts[0].id === a));
  assert.equal((await ask(owner, 'POST', `/posts/${c}/skip`, { reason: 'not us' }))[0], 200); assert.equal((await ask(owner, 'POST', `/posts/${c}/skip`, { reason: 'x' }))[0], 400); assert.equal((await ask(owner, 'POST', '/posts/999/approve', {}))[0], 400);
  assert.equal((await ask(owner, 'POST', '/extra', { kind: 'round' }))[0], 200); assert.equal((await ask(owner, 'POST', '/extra', { kind: 'x' }))[0], 400); assert.equal((await app.req('/api/poster/nope', { as: owner, method: 'POST', body: {} })).status, 404);
});
test('a note can be taken back by the person who added it, or by the owner', async () => {
  const add = async (as) => (await ask(as, 'POST', '/ideas', { text: 'oops' }))[1].id, mine = await add(owner), hers = await add(eng), hers2 = await add(eng);
  const mayRemove = async (as) => (await ask(as, 'GET', '/today'))[1].notes.filter(i => i.canRemove).map(i => i.id); assert.ok(!(await mayRemove(eng)).includes(mine)); assert.ok((await mayRemove(eng)).includes(hers)); assert.ok((await mayRemove(owner)).includes(hers2));
  assert.equal((await ask(eng, 'POST', `/ideas/${mine}/remove`, {}))[0], 400); for (const [as, id] of [[eng, hers], [owner, hers2], [owner, mine]]) assert.equal((await ask(as, 'POST', `/ideas/${id}/remove`, {}))[0], 200); assert.ok(!(await ask(owner, 'GET', '/today'))[1].notes.some(i => i.text === 'oops'));
});
test('bad settings are refused and change nothing', async () => {
  const [, s] = await ask(owner, 'GET', '/settings'), save = (o) => ask(owner, 'POST', '/settings', { ...s, ...o });
  const time = (time, lane = 'planned') => ({ times: { ...s.times, brand: [{ time, lane }] } });
  for (const bad of [{ accounts: { founder: '@ok', brand: 'https://x.com/a' } }, { accounts: null }, time('25:00'), time('9'), time('9:30', 'x'), { times: { founder: [], brand: [] } }, { times: { ...s.times, brand: [{ time: '9:30', lane: 'pr' }, { time: '09:30', lane: 'any' }] } }, { searches: s.searches.slice(1) }, { searches: [...s.searches.slice(1), ' '] }, { limits: { founder: 0, brand: 5 } }, { facts: 'x'.repeat(8001) }, { brandRules: '' }]) assert.equal((await save(bad))[0], 400, JSON.stringify(bad).slice(0, 80));
  assert.deepEqual((await ask(owner, 'GET', '/settings'))[1], s);
  assert.equal((await save({ dates: '1 January: new year', times: { ...s.times, brand: [{ time: '18:00', lane: 'any' }, { time: '09:05', lane: 'pr' }] } }))[0], 200);
  const [, t] = await ask(owner, 'GET', '/settings'); assert.equal(t.dates, '1 January: new year'); assert.deepEqual(t.times.brand, [{ time: '9:05', lane: 'pr' }, { time: '18:00', lane: 'any' }]);
  assert.equal((await app.req('/api/poster/settings', { as: owner, method: 'POST', headers: { 'Content-Type': 'application/json' } })).status, 400, 'an empty request');
});
