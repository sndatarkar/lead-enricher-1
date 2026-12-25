import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { makeWorld } from './helpers/outreach.mjs';
import { addNote, gather, offered } from '../poster/sources.mjs';

const file = (n) => fs.readFileSync(new URL(`./fixtures/poster/${n}`, import.meta.url), 'utf8');
const PRS = JSON.parse(file('prs.json')), RELEASES = JSON.parse(file('releases.json')), DAY = 86_400_000;
const NAMES = ['Merged PRs', 'Product updates', 'RBI', 'Business news'];
// answers like the real sites do; `over` replaces one of them
function world(over = {}) {
  const w = makeWorld({ now: Date.parse('2026-12-25T06:30:00Z') }), calls = [];
  const get = async (u, o) => {
    calls.push(u); const which = u.includes('api.github.com') ? (u.includes('base=main') ? 'releases' : 'prs') : u.includes('rbi.org.in') ? 'rbi' : u.includes('meeticulous.com') ? 'changelog' : 'news';
    if (over[which]) return over[which](u, o);
    if (which === 'prs') return Response.json(u.endsWith('page=1') ? PRS : []);
    return which === 'releases' ? Response.json(RELEASES) : new Response(file(which + '.xml'));
  };
  const all = () => w.db.prepare('SELECT * FROM poster_ideas').all();
  return { ...w, over, calls, all, get, run: (o) => gather(w.O, { get, now: w.clock.now, ...o }), state: (ref) => all().find(i => i.ref === ref)?.state, offered: () => offered(w.O, w.clock.now()) };
}

test('only released, switched-on, public changes are offered', async () => {
  const w = world(); assert.deepEqual(await w.run(), { failed: [] });
  assert.equal(w.state('pr:893'), 'new'); assert.equal(w.state('pr:967'), 'waiting', 'merged, but no release names it yet');
  for (const n of [926, 941]) assert.equal(w.state(`pr:${n}`), 'passed', 'the release says these ship switched off');
  assert.ok(!w.offered().some(i => i.ref === 'pr:967'));
  const card = w.offered().find(i => i.ref === 'pr:893'); assert.match(card.body, /^Members-only posts now show/); assert.equal(card.link, 'https://github.com/sndatarkar/meeticulous/pull/893');
});
test('a PR that says SKIP is never offered', async () => { const w = world(); await w.run(); for (const n of [912, 916, 964]) assert.equal(w.state(`pr:${n}`), 'passed'); });
test('internal kinds of work are never offered', async () => {
  const titles = ['docs: rules', 'chore(deps): bump', 'fix(security): close a hole', 'feat(auth): new sign-in', 'fix(admin): table', 'refactor(x): tidy', 'feat(x): thing (off)', 'fix(login): button'];
  const w = world({ prs: () => Response.json(titles.map((title, i) => ({ ...PRS[6], number: 2000 + i, title }))), releases: () => Response.json([{ ...RELEASES[0], body: titles.map((_, i) => `- #${2000 + i}`).join('\n') }]) });
  await w.run(); assert.deepEqual(w.offered().filter(i => i.source === 'pr'), []);
});
test('a waiting change is offered once a release names it', async () => {
  const w = world(); await w.run();
  w.over.releases = () => Response.json([{ ...RELEASES[0], number: 999, merged_at: '2026-12-25T10:00:00Z', body: '- #967 badges' }, ...RELEASES]);
  w.clock.add(5 * 3_600_000); await w.run(); assert.equal(w.state('pr:967'), 'new'); assert.equal(w.offered()[0].ref, 'pr:967', 'newest with a note comes first');
});
test('a release that shipped before the merge does not count', async () => {
  const w = world({ releases: () => Response.json([{ ...RELEASES[1], body: '- #967 planned next' }]) }); await w.run(); assert.equal(w.state('pr:967'), 'waiting');
});
test('changelog lines become ideas, without Security, once', async () => {
  const w = world(); await w.run(); const n = w.all().length; await w.run(); assert.equal(w.all().length, n);
  const log = w.all().filter(i => i.source === 'changelog'); assert.equal(log.length, 12, 'two versions, three lists, two lines each');
  assert.ok(log.some(i => /member passes in folders/.test(i.title) && i.body === 'New in v1.4.0' && i.link === 'https://meeticulous.com/changelog/1.4.0'));
  assert.deepEqual([...new Set(log.map(i => i.body.split(' ')[0]))].sort(), ['Fixed', 'Improved', 'New']);
  assert.doesNotMatch(JSON.stringify(log), /proves its email|checked against the paid order|load only after/);
});
test('old changes do not flood the first round', async () => {
  const w = world(); await w.run(); const product = () => w.offered().filter(i => !['rbi', 'news'].includes(i.source));
  assert.equal(product().length, 10); assert.ok(product().every(i => i.happened_at >= w.clock.now() - 14 * DAY));
  w.clock.add(20 * DAY); assert.equal(product().length, 0); assert.equal(w.offered().length, 0);
});
test('PRs and changelog lines share the ten places', async () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ ...PRS[6], number: 4000 + i }));
  const w = world({ prs: () => Response.json(many), releases: () => Response.json([{ ...RELEASES[0], body: many.map(p => '- #' + p.number).join('\n') }]) }); await w.run();
  const n = (s) => w.offered().filter(i => i.source === s).length; assert.equal(n('pr'), 5); assert.equal(n('changelog'), 5);
});
test('RBI items are read in India time, without the daily market notices', async () => {
  const w = world(); await w.run(); const rbi = w.all().filter(i => i.source === 'rbi');
  assert.equal(rbi.length, 3); assert.ok(!rbi.some(i => /Auction/.test(i.title)));
  const pay = rbi.find(i => /Customer Protection/.test(i.title)); assert.equal(pay.happened_at, Date.parse('2026-12-24T16:50:00+05:30')); assert.equal(pay.link, 'https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13807&Mode=0'); assert.doesNotMatch(pay.body, /<|&nbsp;/);
});
test('business news keeps recent headlines on our subjects, once', async () => {
  const w = world(); await w.run(); await w.run(); const news = w.offered().filter(i => i.source === 'news');
  assert.deepEqual(news.map(i => i.title), ['WhatsApp Business users report disruptions as SIM binding rolls out', 'UPI payments above ₹2,000: Govt gives no date for merchant fee rollout']);
  assert.equal(news[1].link, 'https://www.business-standard.com/finance/upi-fee-1.html'); assert.equal(news[1].happened_at, Date.parse('2026-12-24T09:44:45+05:30')); assert.doesNotMatch(news[1].body, /<|&nbsp;/);
  w.clock.add(8 * DAY); assert.ok(!w.offered().some(i => i.source === 'news'));
});
test('one news site failing keeps the headlines of the other', async () => {
  const w = world({ news: (u) => u.includes('medianama') ? new Response('', { status: 403 }) : new Response(file('news.xml')) });
  assert.deepEqual(await w.run(), { failed: ['Business news'] }); assert.ok(w.offered().some(i => i.source === 'news'));
});
test('one source failing leaves the others', async () => {
  const page = () => new Response('<html>Sorry</html>'), hang = (u, o) => new Promise((_, no) => { const t = setTimeout(() => {}, 5000); o.signal.addEventListener('abort', () => { clearTimeout(t); no(o.signal.reason); }); });
  for (const [over, name, source] of [[{ prs: () => new Response('{"message":"rate limit"}', { status: 403 }) }, NAMES[0], 'pr'], [{ releases: () => Response.json({ message: 'odd' }) }, NAMES[0], 'pr'], [{ changelog: hang }, NAMES[1], 'changelog'], [{ rbi: page }, NAMES[2], 'rbi'], [{ rbi: () => { throw new Error('offline'); } }, NAMES[2], 'rbi'], [{ news: page }, NAMES[3], 'news']]) {
    const w = world(over); assert.deepEqual(await w.run({ limit: 80 }), { failed: [name] }, name);
    const saved = new Set(w.all().map(i => i.source)); assert.ok(!saved.has(source)); assert.equal(saved.size, 3);
  }
});
test('a huge answer is cut off', async () => { const w = world({ changelog: () => new Response('<item>' + 'x'.repeat(4_000_000)) }); assert.deepEqual((await w.run()).failed, ['Product updates']); });
test('the next read stops where the last good one ended', async () => {
  const full = (u) => Response.json(Array.from({ length: 100 }, (_, i) => ({ ...PRS[0], number: 3000 + i, updated_at: '2026-12-25T06:00:00Z' })));
  const w = world({ prs: full }); await w.run(); const pages = () => w.calls.filter(u => u.includes('direction=desc')).length; assert.equal(pages(), 5);
  w.clock.add(2 * 3_600_000); await w.run(); assert.equal(pages(), 6, 'nothing new since, so one page');
});
test('a note is kept as typed and offered first', async () => {
  const w = world(), me = { id: 1 }; await w.run();
  const { id } = addNote(w.O, '  A client felt ₹5,000.\nFor a week.  ', me, w.clock.now()); assert.equal(w.offered()[0].id, id); assert.equal(w.offered()[0].title, 'A client felt ₹5,000.\nFor a week.');
  for (const bad of ['', '  ', null, 'x'.repeat(1001)]) assert.ok(addNote(w.O, bad, me, w.clock.now()).error); assert.ok(addNote(w.O, 'x'.repeat(1000), me, w.clock.now()).id);
});
test('a change about security, sign-in or inside work is not offered, wherever the title says so', async () => {
  const titles = ['fix: close an XSS security hole in comments', 'fix(payments): stop anyone reading another guest invoice (security)', 'feat: sign in with a passkey', 'feat(host): two-factor login for hosts', 'fix(host-admin): table sort', 'internal: move jobs', 'tests: more', 'fix: reset password email', 'feat: hosts can pin a review', 'fix: design of the author card'];
  const prs = titles.map((title, i) => ({ ...PRS[0], number: 5000 + i, title, body: '', merged_at: '2026-12-24T06:00:00Z', updated_at: '2026-12-24T06:00:00Z', base: { ref: 'release/2026-12' } }));
  const w = world({ prs: () => Response.json(prs) }); await w.run(); assert.deepEqual(titles.filter((_, i) => w.state(`pr:${5000 + i}`) !== 'passed'), titles.slice(-2));
});
