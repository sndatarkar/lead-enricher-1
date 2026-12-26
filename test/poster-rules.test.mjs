import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld } from './helpers/outreach.mjs';
import { initPoster, settings } from '../poster/db.mjs';
import { brandTag, istDay, problems, sentences, smallLetter, xLength } from '../poster/rules.mjs';

const NOW = Date.parse('2026-12-25T06:30:00Z'); // 12:00 in India
const codes = (p) => problems({ kind: 'joke', ...p }, NOW).map(x => x.code);

test('characters are counted the way X counts them', () => {
  assert.equal(xLength('abc'), 3); assert.equal(xLength('₹5,000'), 7); assert.equal(xLength('फक्त'), 4);
  assert.equal(xLength('👍'), 2); assert.equal(xLength('👨‍👩‍👧'), 2); assert.equal(xLength('🇮🇳'), 2);
  assert.equal(xLength('see https://meeticulous.com/changelog/1.4.0 now'), 31);
  assert.equal(xLength('see https://a.in/b.'), 28, 'the full stop is not part of the link');
  assert.equal(xLength('meeticulous.com'), 23, 'X shortens a bare address too');
});
test('each rule catches its problem and nothing else', () => {
  assert.deepEqual(codes({ text: 'just 5 minutes' }), []); assert.deepEqual(codes({ text: 'we are #1' }), []);
  assert.deepEqual(codes({ text: 'a'.repeat(280) }), []); assert.deepEqual(codes({ text: 'a'.repeat(281) }), ['long']);
  assert.deepEqual(codes({ text: 'hi #startup' }), ['hashtag']); assert.deepEqual(codes({ text: 'हो #मराठी' }), ['hashtag']); assert.deepEqual(codes({ text: 'one — two' }), ['dash']);
  for (const t of ['Pro has 0% commission', 'zero commission on Pro', '0 percent commission']) assert.deepEqual(codes({ text: t }), ['commission'], t);
  assert.deepEqual(codes({ text: 'Pro takes 0% commission on appointments with Pro' }), []); assert.deepEqual(codes({ text: 'they take 10% commission' }), []);
  for (const p of problems({ kind: 'news', text: '#x — 0% commission' + 'a'.repeat(281) }, NOW)) assert.ok(p.message.length > 10);
});
test('news needs a fresh dated source, research needs a source', () => {
  const news = { kind: 'news', text: 'x', sourceUrl: 'https://a.in/b' };
  for (const d of ['2026-12-18', '2026-12-25']) assert.deepEqual(codes({ ...news, sourceDate: d }), [], d);
  for (const d of ['2026-12-17', '2026-12-26', '', 'soon', 'undated', '2026-12-32']) assert.deepEqual(codes({ ...news, sourceDate: d }), ['date'], d);
  assert.deepEqual(codes({ ...news, sourceUrl: '', sourceDate: '2026-12-25' }), ['source']);
  assert.deepEqual(codes({ kind: 'research', text: 'x', sourceUrl: 'https://a.in', sourceDate: 'undated' }), []);
  assert.deepEqual(codes({ kind: 'research', text: 'x', sourceUrl: 'javascript:1', sourceDate: '2020-01-01' }), ['source']);
  assert.deepEqual(codes({ kind: 'research', text: 'x', sourceUrl: 'https://a.in' }), ['date']);
});
test('sentences are compared by their words, and days follow India', () => {
  assert.deepEqual(sentences('He felt ₹5,000. "Really?"\nYes, he did!'), ['he felt 5 000', 'really', 'yes he did']);
  assert.deepEqual(sentences('किंमत विचारली. ठीक आहे।'), ['किंमत विचारली', 'ठीक आहे']);
  assert.equal(istDay(Date.parse('2026-12-25T18:29:59Z')), '2026-12-25'); assert.equal(istDay(Date.parse('2026-12-25T18:30:00Z')), '2026-12-26');
});
test('set-up can run twice and a changed setting survives', () => {
  const { O } = makeWorld(); O.setSetting('poster', { dates: '1 Jan' }); initPoster(O); initPoster(O);
  const s = settings(O); assert.equal(s.dates, '1 Jan'); assert.equal(s.searches.length, 21); assert.equal(new Set(s.searches).size, 21);
  assert.deepEqual(s.accounts, { founder: '@sndatarkar', brand: '@meeticulous' }); assert.deepEqual(s.limits, { founder: 5, brand: 5 });
  assert.deepEqual(s.times.founder.map(t => `${t.time} ${t.lane}`), ['9:30 planned', '12:30 search', '15:30 planned', '18:30 search', '21:30 any']);
  assert.deepEqual(s.times.brand.map(t => `${t.time} ${t.lane}`), ['10:30 pr', '13:30 search', '16:30 planned', '19:30 search', '20:30 any']);
  assert.match(s.brandRules, /Never attack a competitor/); assert.match(s.facts, /₹1,199/);
  assert.deepEqual(O.db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'poster_%' ORDER BY name`).all().map(r => r.name), ['poster_ideas', 'poster_posts', 'poster_rounds']);
});
test('a database from before business news keeps its ideas and can take news', () => {
  const { O } = makeWorld(), { db } = O, now = O.db.prepare(`SELECT sql FROM sqlite_master WHERE name='poster_ideas'`).get().sql;
  db.exec('DROP TABLE poster_ideas'); db.exec(now.replace(",'news'", '')); // the table as it was
  const add = (source, ref) => db.prepare(`INSERT INTO poster_ideas (id,source,ref,title,body,link,happened_at,state,note,added_by,created_at) VALUES (?,?,?,'t','b','l',1,'used',1,2,3)`).run(ref.length, source, ref);
  add('rbi', 'seven77'); assert.throws(() => add('news', 'x')); const before = db.prepare('SELECT * FROM poster_ideas').all();
  initPoster(O); initPoster(O); assert.deepEqual(db.prepare('SELECT * FROM poster_ideas').all(), before);
  add('news', 'x'); assert.throws(() => add('other', 'xy')); assert.throws(() => db.prepare(`INSERT INTO poster_ideas (source,ref,title,state,created_at) VALUES ('rbi','seven77','t','new',1)`).run(), /UNIQUE/);
});
test('small letters at the start are found, and only there', () => {
  for (const [t, word] of [['christmas morning', 'christmas'], ['One.\n\ntwo', 'two'], ['Fixed. to everyone', 'to'], ['"yes" they said', 'yes'], ['Now i know', 'i'], ["So i've paid", 'i']]) assert.equal(smallLetter(t), word, t);
  for (const t of ['Christmas morning, me: gets a robot', 'Things:\n- several clients', 'iPhone users pay', 'https://a.in/b', 'meeticulous.com is live', 'Tools, e.g. calendars', 'Wait... what', 'Mine is "whatever you feel".', '6 to 24 hours: half', 'नाताळच्या सकाळी tool', 'I am in', 'Costs Rs. five, i.e. nothing', '', undefined]) assert.equal(smallLetter(t), null, t);
});
test('the brand is tagged when the founder speaks of it', () => {
  const tag = (t) => brandTag(t, '@meeticulous');
  assert.match(tag('I run Meeticulous'), /instead of/); assert.match(tag("We've fixed it"), /once/); assert.match(tag('Not our best week'), /once/); assert.match(tag('@meeticulous is live'), /reply/); assert.match(tag('We like @meeticulousapp'), /once/);
  for (const t of ['We fixed it at @meeticulous.', 'I fixed it', 'A US client paid', 'Read meeticulous.com/pricing', 'A famous hour', '']) assert.equal(tag(t), null, t);
});
test('a hyphen does not hide a commission claim', () => { for (const t of ['We are a zero-commission platform', '0%-commission bookings', '0 % commission']) assert.ok(problems({ text: t, kind: 'tip' }, Date.now()).some(p => p.code === 'commission'), t); });
