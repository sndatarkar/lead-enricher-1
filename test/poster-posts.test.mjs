import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld } from './helpers/outreach.mjs';
import { addNote, offered } from '../poster/sources.mjs';
import { addDraft, approve, approveMany, backToDraft, editPost, lessons, markPosted, posted, saveResults, setDay, skip, today, week } from '../poster/posts.mjs';

const OWNER = { id: 1, name: 'Olive', role: 'owner' }, GITA = { id: 2, name: 'Gita', role: 'gtm_engineer' }, HOUR = 3_600_000, DAY = 24 * HOUR;
let n = 0;
function world(at = '2026-12-25T04:00:00Z') { // 9:30 in India
  const w = makeWorld({ now: Date.parse(at) }), now = w.clock.now;
  const add = (o = {}) => addDraft(w.O, { voice: 'founder', lane: 'planned', kind: 'joke', text: `line number ${++n} is short`, ...o }, { roundId: 1, now: now() });
  const ok = (o) => { const r = add(o); assert.equal(r.error, undefined, r.error); return r.id; };
  const ready = (o) => { const id = ok(o); assert.equal(approve(w.O, id, { confirmed: (o?.confirm || []).map((_, i) => i) }, OWNER, now()).error, undefined); return id; };
  const idea = (source, title, state = 'new', body = '') => Number(w.db.prepare('INSERT INTO poster_ideas (source,title,body,happened_at,state,created_at) VALUES (?,?,?,?,?,?)').run(source, title, body, now(), state, now()).lastInsertRowid);
  const places = (voice) => today(w.O, now()).places[voice].map(p => p.post?.id ?? null);
  return { ...w, now, add, ok, ready, idea, places, row: (id) => w.db.prepare('SELECT * FROM poster_posts WHERE id=?').get(id), note: (t) => addNote(w.O, t, OWNER, now()).id };
}
const NEWS = { lane: 'search', kind: 'news', source_name: 'Sample Times', source_url: 'https://a.in/b', source_date: '2026-12-24' };

test('a draft that breaks a rule is refused with the reason', () => {
  const w = world();
  for (const [o, why] of [[{ text: 'hi #tag' }, /hashtag/], [{ text: ' ' }, /text/i], [{ voice: 'x' }, /voice/i], [{ lane: 'any' }, /lane/i], [{ kind: 'rant' }, /kind/i], [{ day: 'Sunday' }, /day/i], [{ ...NEWS, source_date: '2026-12-01' }, /date/], [{ first_reply: 'see #this' }, /first reply.*hashtag/i],
    [{ kind: 'product' }, /changelog or a released PR/i], [{ lane: 'pr' }, /changelog or a released PR/i], [{ idea_ids: [99] }, /idea/i], [{ idea_ids: [w.idea('pr', 'later', 'waiting')], kind: 'product' }, /not released/i]]) assert.match(w.add(o).error ?? '', why, JSON.stringify(o));
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM poster_posts').get().n, 0);
});
test('money, privacy, mistakes and old facts need a Confirm line', () => {
  const w = world(), product = (title, o) => w.add({ voice: 'brand', lane: 'pr', kind: 'product', idea_ids: [w.idea('pr', title)], ...o });
  for (const t of ['feat(x): refunds arrive sooner', 'feat(x): new privacy page', 'feat(booking): no fee twice', 'fix(card): wrong name']) { assert.match(product(t).error, /Confirm/, t); assert.ok(product(t, { confirm: ['It is live'] }).id, t); }
  assert.ok(product('feat(feed): feedback cards feel lighter').id, 'feed and feel are not fees');
  assert.match(w.add({ voice: 'brand', kind: 'product', idea_ids: [w.idea('changelog', 'A button works again', 'new', 'Fixed in v1.4.0')] }).error, /Confirm/);
  const old = { lane: 'search', kind: 'research', source_url: 'https://a.in' }; for (const d of ['undated', '2025-12-24']) assert.match(w.add({ ...old, source_date: d }).error, /Confirm/, d); assert.ok(w.add({ ...old, source_date: '2025-12-26' }).id);
});
test('unticked facts, long text, wrong commission wording and expired news cannot be approved', () => {
  const w = world(), id = w.ok({ confirm: ['He paid ₹5,000', 'It took a week'] }), go = (i, c = []) => approve(w.O, i, { confirmed: c }, OWNER, w.now());
  for (const c of [[], [0], [0, 0], [0, 7], 'all', undefined]) assert.match(go(id, c).error, /tick/i); assert.equal(w.row(id).status, 'draft'); assert.equal(go(id, [1, 0]).error, undefined); assert.equal(w.row(id).status, 'approved');
  for (const [text, why] of [['a'.repeat(281), /281/], ['0% commission for all', /commission/]]) { const x = w.ok(); editPost(w.O, x, { text }, OWNER, w.now()); assert.match(go(x).error, why); }
  const news = w.ok(NEWS); w.clock.add(3 * DAY + 1); assert.match(go(news).error, /expired/i); assert.equal(w.row(news).status, 'expired');
});
test('editing keeps the words, clears the ticks and shows warnings', () => {
  const w = world(), id = w.ok({ confirm: ['It is true'] }), before = w.row(id).text;
  const r = editPost(w.O, id, { text: '  My words\r\n#mine ', firstReply: 'https://a.in' }, GITA, w.now()); assert.deepEqual([r.ok, r.warnings.map(x => x.code)], [true, ['hashtag']]);
  const p = w.row(id); assert.deepEqual([p.text, p.original, p.edited, p.first_reply], ['My words\n#mine', before, 1, 'https://a.in']);
  assert.match(approve(w.O, id, {}, OWNER, w.now()).error, /tick/i); assert.ok(editPost(w.O, id, { text: '  ' }, GITA, w.now()).error); assert.equal(w.row(id).text, 'My words\n#mine');
  assert.equal(approve(w.O, id, { confirmed: [0] }, OWNER, w.now()).error, undefined, 'a hashtag is only a warning'); assert.ok(editPost(w.O, id, { text: 'late' }, GITA, w.now()).error, 'approved words stay as approved');
});
test('nobody approves or overwrites words they have not seen', () => {
  const w = world(), id = w.ok(), version = () => [...week(w.O, w.now()).spares].find(p => p.id === id).version, seen = version(); editPost(w.O, id, { text: 'Gita was here', seen }, GITA, w.now());
  assert.match(approve(w.O, id, { seen }, OWNER, w.now()).error, /changed/i); assert.match(editPost(w.O, id, { text: 'mine', seen }, OWNER, w.now()).error, /changed/i); assert.equal(w.row(id).text, 'Gita was here');
  const two = version(); editPost(w.O, id, { text: 'Gita was here', firstReply: 'https://a.in/new', seen: two }, GITA, w.now());
  assert.match(approve(w.O, id, { seen: two }, OWNER, w.now()).error, /changed/i, 'a new first reply counts'); assert.match(editPost(w.O, id, { text: 'mine', firstReply: 'https://a.in/old', seen: two }, OWNER, w.now()).error, /changed/i); assert.equal(w.row(id).first_reply, 'https://a.in/new');
  assert.equal(approve(w.O, id, { seen: version() }, OWNER, w.now()).error, undefined);
});
test('approving twice is harmless, and going back or skipping works from the right place only', () => {
  const w = world(), id = w.ok(), other = { ...OWNER, id: 9 }; assert.equal(approve(w.O, id, {}, OWNER, w.now()).ok, true); assert.equal(approve(w.O, id, {}, other, w.now()).ok, true); assert.equal(w.row(id).approved_by, 1);
  assert.ok(skip(w.O, id, 'not us', OWNER).error); assert.equal(backToDraft(w.O, id, OWNER).ok, true); assert.deepEqual([w.row(id).status, w.row(id).approved_by], ['draft', null]);
  assert.ok(skip(w.O, id, 'boring', OWNER).error); assert.equal(skip(w.O, id, 'not funny', OWNER).ok, true); assert.ok(approve(w.O, id, {}, OWNER, w.now()).error); assert.ok(approve(w.O, 999, {}, OWNER, w.now()).error); assert.ok(backToDraft(w.O, id, OWNER).error);
});
test('news expires three days after drafting, even when approved; other posts stay', () => {
  const w = world(), a = w.ready(NEWS), b = w.ok({ ...NEWS }), c = w.ready(); w.clock.add(3 * DAY); today(w.O, w.now()); assert.equal(w.row(a).status, 'approved'); w.clock.add(1); today(w.O, w.now());
  assert.deepEqual([a, b, c].map(i => w.row(i).status), ['expired', 'expired', 'approved']);
});
test('the same sentence or idea is refused, a box note works twice', () => {
  const w = world(), pr = w.idea('pr', 'feat(x): cards'), note = w.note('He felt ₹5,000');
  w.ok({ text: 'Nobody sends just the payment. Ever.' }); assert.match(w.add({ voice: 'brand', text: 'so true: x\nnobody sends just the payment!' }).error, /nobody sends just the payment/); assert.ok(w.add({ text: 'Something new here. Ever.' }).id, 'short sentences may repeat');
  const use = (voice, i) => w.add({ voice, kind: 'product', idea_ids: [i] }); assert.ok(use('brand', pr).id); assert.match(use('brand', pr).error, /already/); assert.ok(use('founder', pr).id);
  const tell = () => w.add({ kind: 'story', idea_ids: [note] }), first = tell(); assert.ok(first.id); assert.ok(offered(w.O, w.now()).some(i => i.id === note), 'a true thing may be told once more'); assert.ok(tell().id); assert.match(tell().error, /already/);
  assert.ok(!offered(w.O, w.now()).some(i => i.id === note || i.id === pr)); skip(w.O, first.id, 'not funny', OWNER); assert.ok(tell().id, 'a skipped post gives the story back');
});
test('a planned spare fills an empty search place, and nothing fills it when there is no spare', () => {
  const w = world(), a = w.ready({ day: '2026-12-25' }); assert.deepEqual(w.places('founder'), [a, null, null, null, null]);
  w.ready({ day: '2026-12-26' }); w.ok(); assert.deepEqual(w.places('founder'), [a, null, null, null, null], 'tomorrow and drafts are not used');
  const news = w.ready(NEWS), b = w.ready(), c = w.ready(), d = w.ready(); assert.deepEqual(w.places('founder'), [a, news, b, c, d]);
});
test('a post marked as posted keeps its place', () => {
  const w = world(), a = w.ready(), b = w.ready(); assert.deepEqual(w.places('founder').slice(0, 3), [a, null, b]);
  assert.equal(markPosted(w.O, b, { place: '9:30' }, GITA, w.now()).ok, true); assert.deepEqual(w.places('founder').slice(0, 3), [b, null, a]);
});
test('founder and brand never share a subject on one day', () => {
  const w = world(), pr = w.idea('pr', 'feat(x): cards'), f = w.ready({ kind: 'story', idea_ids: [pr] }), b = w.ready({ voice: 'brand', lane: 'pr', kind: 'product', idea_ids: [pr] });
  assert.equal(w.places('brand')[0], b); assert.ok(!w.places('founder').includes(f)); assert.equal(today(w.O, w.now()).ready.find(p => p.id === f).place, null);
  markPosted(w.O, b, {}, OWNER, w.now()); assert.ok(!w.places('founder').includes(f)); w.clock.add(DAY); assert.ok(w.places('founder').includes(f));
  const x = w.ready({ ...NEWS }), y = w.ready({ ...NEWS, voice: 'brand' }); assert.ok(w.places('brand').includes(y)); assert.ok(!w.places('founder').includes(x), 'the same story counts as the same subject');
});
test('the day changes at midnight in India', () => {
  const w = world('2026-12-25T18:29:00Z'), a = w.ready(); markPosted(w.O, a, {}, OWNER, w.now()); let t = today(w.O, w.now()); assert.deepEqual([t.day, t.counts.founder.posted], ['2026-12-25', 1]);
  w.clock.add(2 * 60_000); t = today(w.O, w.now()); assert.deepEqual([t.day, t.counts.founder.posted, t.counts.founder.limit], ['2026-12-26', 0, 5]);
});
test('a sixth post is saved with a warning, and links are checked', () => {
  const w = world(), ids = Array.from({ length: 6 }, () => w.ready()), url = 'https://x.com/sndatarkar/status/123';
  for (const bad of ['https://evil.example/x.com/a/status/1', 'javascript:1', 'https://x.com/home']) assert.ok(markPosted(w.O, ids[0], { url: bad }, GITA, w.now()).error, bad);
  for (const id of ids.slice(0, 5)) assert.deepEqual(markPosted(w.O, id, { url }, GITA, w.now()), { ok: true }); assert.match(markPosted(w.O, ids[5], {}, GITA, w.now()).warning, /more than 5 today/);
  assert.equal(w.row(ids[5]).status, 'posted'); assert.equal(w.row(ids[0]).post_url, url); assert.equal(markPosted(w.O, ids[5], { url }, GITA, w.now()).ok, true); assert.equal(w.row(ids[5]).post_url, url, 'the link can be added later'); assert.ok(markPosted(w.O, w.ok(), {}, GITA, w.now()).error, 'a draft cannot be posted');
  const shown = today(w.O, w.now()).places.founder; assert.equal(shown.filter(p => p.post).length, 6);
});
test('approveMany leaves posts with facts to check', () => {
  const w = world(), a = w.ok(), b = w.ok(), c = w.ok({ confirm: ['True?'] }), d = w.ok(), shown = week(w.O, w.now()).spares.map(p => ({ id: p.id, seen: p.version })); editPost(w.O, d, { text: 'changed since' }, GITA, w.now());
  assert.deepEqual(approveMany(w.O, [...shown, { id: a }, 'x', null], OWNER, w.now()), { approved: 2, left: 5 }); assert.deepEqual([a, b, d].map(i => w.row(i).status), ['approved', 'approved', 'draft']); assert.equal(w.row(c).status, 'draft');
});
test('the week shows planned posts by day, and a post can move', () => {
  const w = world(), a = w.ok({ day: '2026-12-26' }), b = w.ready(), old = w.ok({ day: '2026-12-24' }); w.ok(NEWS); let k = week(w.O, w.now());
  assert.equal(k.days[0].day, '2026-12-25'); assert.equal(k.days.length, 8); assert.deepEqual(k.days[1].posts.map(p => p.id), [a]); assert.deepEqual(k.spares.map(p => p.id).sort(), [b, old].sort());
  assert.equal(setDay(w.O, b, '2026-12-27', OWNER).ok, true); assert.equal(setDay(w.O, a, '', OWNER).ok, true); assert.ok(setDay(w.O, a, 'soon', OWNER).error); k = week(w.O, w.now()); assert.deepEqual(k.days[2].posts.map(p => p.id), [b]); assert.ok(k.spares.some(p => p.id === a));
});
test('a kind is compared only after five results', () => {
  const w = world(), done = (views) => { const id = w.ready(); markPosted(w.O, id, {}, OWNER, w.now()); const r = saveResults(w.O, id, { views, likes: 3, replies: '', saves: null }, GITA, w.now()); assert.equal(r.error, undefined, r.error); return id; };
  const ids = [10, 900, 30, 20].map(done); assert.deepEqual(posted(w.O, w.now()).summary, []); done('1,000'); assert.deepEqual(posted(w.O, w.now()).summary, [{ voice: 'founder', kind: 'joke', count: 5, views: 30 }]);
  for (const bad of [{ views: -1 }, { views: 'many' }, { likes: 1.5 }, {}]) assert.ok(saveResults(w.O, ids[0], bad, GITA, w.now()).error, JSON.stringify(bad)); assert.ok(saveResults(w.O, w.ok(), { views: 1 }, GITA, w.now()).error); assert.deepEqual([w.row(ids[0]).views, w.row(ids[0]).likes, w.row(ids[0]).replies], [10, 3, null]);
});
test('results are asked for after two days', () => {
  const w = world(), id = w.ready(); markPosted(w.O, id, {}, OWNER, w.now()); w.clock.add(2 * DAY - 1); assert.equal(posted(w.O, w.now()).posts[0].due, false); w.clock.add(1); assert.equal(posted(w.O, w.now()).posts[0].due, true);
  saveResults(w.O, id, { views: 5 }, OWNER, w.now()); assert.equal(posted(w.O, w.now()).posts[0].due, false);
});
test('lessons hold results, edits by a person and skips', () => {
  const w = world(), a = w.ok(), before = w.row(a).text; editPost(w.O, a, { text: 'shorter' }, OWNER, w.now()); approve(w.O, a, {}, OWNER, w.now()); markPosted(w.O, a, {}, OWNER, w.now()); saveResults(w.O, a, { views: 50, likes: 2 }, OWNER, w.now());
  const b = w.ok(); skip(w.O, b, 'not funny', OWNER); const l = lessons(w.O);
  assert.deepEqual(l.results.map(r => [r.text, r.views, r.likes]), [['shorter', 50, 2]]); assert.deepEqual(l.person_changed, [{ voice: 'founder', you_wrote: before, person_changed_it_to: 'shorter' }]); assert.deepEqual(l.skipped.map(s => [s.text, s.reason]), [[w.row(b).text, 'not funny']]);
});
test('a regular feature may carry its name every week', () => {
  const w = world(); for (const name of ['What we broke this week:', 'India asks Google']) { w.ok({ text: `${name}\n\nthe first thing` }); w.ok({ text: `${name}\n\nthe second thing` }); assert.match(w.add({ text: `${name}\n\nand once more the same long line` }).error ?? 'ok', /ok/); assert.match(w.add({ text: `${name}\n\nand once more the same long line` }).error, /already says/); w.db.exec('DELETE FROM poster_posts'); }
});
test('a change the brand has used is still offered to the founder', () => {
  const w = world(), a = w.idea('changelog', 'Reminders go out sooner'), b = w.idea('pr', 'feat: a calendar'), used = () => Object.fromEntries(offered(w.O, w.now()).map(i => [i.id, i.used_by]));
  const post = w.ok({ voice: 'brand', kind: 'product', idea_ids: [a] }); assert.deepEqual(used(), { [a]: 'brand', [b]: null });
  w.ok({ kind: 'story', idea_ids: [a] }); assert.deepEqual(used(), { [b]: null });
  const c = w.idea('changelog', 'Another change'); const joke = w.ok({ voice: 'brand', kind: 'product', idea_ids: [c] }); skip(w.O, joke, 'not funny', OWNER); assert.equal(used()[c], null, 'a better version may be tried');
  const again = w.ok({ voice: 'brand', kind: 'product', idea_ids: [c] }); skip(w.O, again, 'not us', OWNER); assert.equal(used()[c], 'brand');
  for (let i = 0; i < 12; i++) w.idea('changelog', 'New line ' + i); assert.equal(used()[c], 'brand', 'new lines do not push it out'); assert.ok(post);
});
test('editing a post that is gone says so', () => { const w = world(), a = w.ok(), b = w.ready(); skip(w.O, a, 'not us', OWNER); assert.match(editPost(w.O, a, { text: 'x' }, GITA, w.now()).error, /no longer a draft/); assert.match(editPost(w.O, b, { text: 'x' }, GITA, w.now()).error, /back to draft/); });
test('Week also says which account to post from', () => { const w = world(); assert.deepEqual(week(w.O, w.now()).accounts, today(w.O, w.now()).accounts); });
