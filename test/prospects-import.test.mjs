// Importing Semrush exports into Prospects. Every website and person here is invented.
import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld } from './helpers/outreach.mjs';
import { initProspects } from '../prospects/db.mjs';
import { importRows, previewRows } from '../prospects/import.mjs';
import { isBookingPage, websiteOf } from '../prospects/website.mjs';
import { initOutreach } from '../outreach/db.mjs';
import { addDnc, isDnc, removeDnc } from '../outreach/dnc.mjs';

const USER = { id: 1, role: 'owner' }, FILE = { file: 'export.csv' };
const world = () => { const w = makeWorld(); initProspects(w.O); return { ...w, add: (rows) => importRows(w.O, rows, USER, { ...FILE, now: w.clock.t }), sites: () => w.db.prepare('SELECT website FROM prospects ORDER BY id').all().map(r => r.website) }; };
const back = (source_url, target_url = 'https://calendly.com/asha-sample', more = {}) => ({ source_url, target_url, ...more });

test('a personal Calendly page counts as a booking page', () => {
  for (const u of ['https://calendly.com/asha-sample', 'http://www.calendly.com/Asha_Sample/30min?month=2026-12', 'calendly.com/asha-sample/', 'https://calendly.com/d/abc-123/intro-call']) assert.equal(isBookingPage(u), true, u);
});
test("Calendly's own pages and other links do not count", () => {
  for (const u of ['https://calendly.com', 'https://calendly.com/', 'https://calendly.com/pricing', 'https://calendly.com/blog/some-post', 'https://calendly.com/Integrations/zoom', 'https://calendly.com/legal/privacy-notice', 'https://calendly.com/es/pricing', 'https://calendly.com/de', 'https://calendly.com/d',
    'https://help.calendly.com/hc/en-us', 'https://assets.calendly.com/assets/external/widget.js', 'https://calendly.com/sitemap.xml', 'https://notcalendly.com/asha', 'https://calendly.com.evil.example/asha', 'https://topmate.io/asha', 'nonsense link', 'https://calendly.com/%E0%A4%A'])
    assert.equal(isBookingPage(u), false, u);
});
test('one website is one host, whatever page or spelling the row has', () => {
  for (const u of ['https://www.Asha-Coach.example/about?x=1', 'asha-coach.example', 'http://asha-coach.example:80/']) assert.deepEqual(websiteOf(u), { website: 'asha-coach.example', url: 'https://asha-coach.example/' }, u);
});
test('on a shared host each person has a website of their own', () => {
  assert.equal(websiteOf('https://linktr.ee/Asha?x=1').website, 'linktr.ee/asha');
  assert.equal(websiteOf('https://sites.google.com/view/asha/home').website, 'sites.google.com/view/asha');
  assert.equal(websiteOf('https://asha.substack.com/p/hello').website, 'asha.substack.com');
});
test('social networks, shared platforms and addresses that lead nowhere are not websites', () => {
  for (const u of ['https://in.linkedin.com/in/asha', 'instagram.com', 'https://m.facebook.com/asha', 'https://www.google.com/search?q=x', 'https://www.google.co.in/', 'https://calendly.com/asha', 'https://linktr.ee/', 'https://sites.google.com/view', 'medium.com', 'substack.com']) assert.equal(websiteOf(u).skip, 'platform', u);
  for (const u of ['', null, 'not a website', 'localhost', 'http://127.0.0.1/', 'http://[::1]/', 'http://192.168.1.4/x', 'ftp://asha.example', 'javascript:alert(1)', 'https://user:pw@', 'asha@coach.example']) assert.equal(websiteOf(u).skip, 'invalid', String(u));
});

test('a Backlinks export is saved with its details, once per website', () => {
  const w = world();
  const r = w.add([back('https://www.asha.example/services', undefined, { anchor: 'Book a call' }), back('https://asha.example/contact'), back('https://ravi.example/', 'https://calendly.com/pricing'), back('https://ravi.example/book', 'https://calendly.com/ravi-sample')]);
  assert.deepEqual(r, { rows: 4, added: 2, skipped: { invalid: 0, notBooking: 1, platform: 0, dnc: 0, already: 0, repeated: 1 } });
  const p = w.db.prepare(`SELECT * FROM prospects WHERE website='asha.example'`).get();
  assert.deepEqual([p.url, p.source_url, p.target_url, p.anchor, p.check_status, p.imported_by, p.imported_at], ['https://asha.example/', 'https://www.asha.example/services', 'https://calendly.com/asha-sample', 'Book a call', 'waiting', 1, w.clock.t]);
  assert.deepEqual(w.sites(), ['asha.example', 'ravi.example']);
});
test('a Referring Domains export needs no target, and its dates become plain days', () => {
  const w = world();
  const r = w.add([{ domain: 'asha.example', country: 'IN', last_seen: '2026-12-01 10:00:00' }, { domain: 'ravi.example', country: 'India', last_seen: 46357 }, { domain: 'uma.example', last_seen: 'soon' }]);
  assert.equal(r.added, 3);
  assert.deepEqual(w.db.prepare('SELECT country, last_seen FROM prospects ORDER BY id').all().map(p => [p.country, p.last_seen]), [['IN', '2026-12-01'], ['India', '2026-12-01'], [null, null]]);
});
test('importing the same websites again adds nothing and changes nothing', () => {
  const w = world(); w.add([back('https://asha.example/')]); const before = w.db.prepare('SELECT * FROM prospects').all();
  w.clock.add(1000); const r = w.add([back('https://www.asha.example/new', 'https://calendly.com/other-name'), { domain: 'ASHA.example' }]);
  assert.equal(r.added, 0); assert.equal(r.skipped.already, 2); assert.deepEqual(w.db.prepare('SELECT * FROM prospects').all(), before);
});
test('a preview counts the same as the import and saves nothing', () => {
  const w = world(), rows = [back('https://asha.example/'), back('https://asha.example/2'), back('bad'), back('https://linkedin.com/in/x'), back('https://ravi.example', 'https://calendly.com/blog')];
  const p = previewRows(w.O, rows); assert.deepEqual(w.sites(), []);
  const { examples, ...counts } = p; assert.deepEqual(examples.added, ['asha.example']); assert.deepEqual(examples.platform, ['https://linkedin.com/in/x']);
  assert.deepEqual(counts, w.add(rows)); assert.equal(counts.added + Object.values(counts.skipped).reduce((a, b) => a + b), rows.length);
});
test('emails and phone numbers in the link text are not saved', () => {
  const w = world(); w.add([back('https://asha.example/', undefined, { anchor: 'Mail asha@asha.example or call +91 98765 43210' })]);
  const { anchor } = w.db.prepare('SELECT anchor FROM prospects').get(); assert.doesNotMatch(anchor, /@|98765/); assert.match(anchor, /^Mail/);
});
test('odd or very long values cannot break an import', () => {
  const w = world();
  assert.equal(w.add([back('https://asha.example/', undefined, { anchor: 'x'.repeat(9000), country: { a: 1 }, last_seen: [] }), null, 7, 'text', [], {}]).added, 1);
  assert.ok(w.db.prepare('SELECT length(anchor) n FROM prospects').get().n <= 300);
  for (const bad of [undefined, null, {}, 'rows', []]) assert.match(w.add(bad).error, /no rows/i);
  assert.match(w.add(Array.from({ length: 100_001 }, () => ({}))).error, /100,000/);
});
test('an import is logged with its counts, not its websites', () => {
  const w = world(); w.add([back('https://asha.example/')]);
  const l = w.db.prepare(`SELECT * FROM activity WHERE action='prospects imported'`).get(); assert.equal(l.user_id, 1); assert.deepEqual(JSON.parse(l.detail_json), { file: 'export.csv', rows: 1, added: 1 });
});

// ---------- do not contact ----------
test('websites on the do-not-contact list are skipped, with their subdomains and parent', () => {
  const w = world(); addDnc(w.O, { domain: 'www.Asha.example', reason: 'said no' }); addDnc(w.O, { domain: 'blog.ravi.example' });
  const r = w.add(['asha.example', 'book.asha.example', 'ravi.example', 'notasha.example', 'uma.example'].map(h => back(`https://${h}/`)));
  assert.equal(r.skipped.dnc, 3); assert.deepEqual(w.sites(), ['notasha.example', 'uma.example']);
});
test("a blocked email address blocks the website it belongs to, but not everyone who uses the same mail service", () => {
  const w = world(); addDnc(w.O, { email: 'hello@asha.example' }); addDnc(w.O, { email: 'someone@letterbox.example' });
  assert.equal(isDnc(w.O, { domain: 'asha.example' }), true); assert.equal(isDnc(w.O, { domain: 'ravi.example' }), false);
  assert.equal(isDnc(w.O, { email: 'other@asha.example' }), false, 'Mailer works as before');
});
test('one person on a shared host can be blocked without blocking the others', () => {
  const w = world(); addDnc(w.O, { domain: 'linktr.ee/asha' });
  const r = w.add([back('https://linktr.ee/asha'), back('https://linktr.ee/ravi')]); assert.equal(r.skipped.dnc, 1); assert.deepEqual(w.sites(), ['linktr.ee/ravi']);
});
test('the database itself refuses a blocked website, and nobody can lift the block', () => {
  const w = world(), id = addDnc(w.O, { domain: 'asha.example' });
  const put = (site) => w.db.prepare(`INSERT INTO prospects (website,url,imported_at) VALUES (?,'https://x.example/',1)`).run(site);
  for (const site of ['asha.example', 'book.asha.example']) assert.throws(() => put(site), /do-not-contact/);
  assert.match(removeDnc(w.O, id, USER).error, /can't be removed/); assert.equal(isDnc(w.O, { domain: 'asha.example' }), true);
  assert.throws(() => w.db.exec('DELETE FROM dnc'), /do-not-contact/); assert.throws(() => w.db.exec(`UPDATE dnc SET domain='x.example'`), /do-not-contact/);
  const mail = addDnc(w.O, { email: 'a@b.example' }); assert.deepEqual(removeDnc(w.O, mail, USER), { ok: true });
});
test('blocking the same website twice keeps one entry; an entry needs something in it', () => {
  const w = world(); assert.equal(addDnc(w.O, { domain: 'asha.example' }), addDnc(w.O, { domain: 'https://www.asha.example/contact' })); assert.throws(() => addDnc(w.O, { domain: 'nonsense' }), /Enter/);
});
test('an older database gets the new columns and keeps its entries', () => {
  const w = makeWorld(); w.db.exec(`DROP TABLE dnc; CREATE TABLE dnc (id INTEGER PRIMARY KEY, email TEXT COLLATE NOCASE, phone TEXT, reason TEXT, added_by INTEGER, ts INTEGER); INSERT INTO dnc (email) VALUES ('stop@clinic.example')`);
  initOutreach(w.db); initOutreach(w.db); initProspects(w.O); assert.equal(isDnc(w.O, { email: 'stop@clinic.example' }), true); addDnc(w.O, { domain: 'asha.example' }); assert.equal(isDnc(w.O, { domain: 'asha.example' }), true);
});

// ---------- a list someone already went through ----------
test('decisions, reasons and groups in a hand-made list are kept, without contact details', () => {
  const w = world(), get = (s) => w.db.prepare('SELECT decision, grp, note, reviewer, decided_at FROM prospects WHERE website=?').get(s);
  const r = w.add([{ domain: 'asha.example', status: 'Maybe', note: 'Solo coach. Mail asha@asha.example or 98765 43210', group: 'c' }, { domain: 'ravi.example', status: 'Not a fit', note: 'Lives abroad' }, { domain: 'uma.example', status: 'To check', group: 'Z' }, { domain: 'om.example', status: 'Fits' }, { domain: 'no.example', status: 'Do not contact' }]);
  assert.deepEqual([r.added, r.skipped.dnc, r.decided], [4, 1, { maybe: 2, no: 1 }]);
  assert.deepEqual({ ...get('asha.example') }, { decision: 'maybe', grp: 'C', note: 'Solo coach. Mail [email] or [phone]', reviewer: 1, decided_at: w.clock.t }); assert.equal(get('ravi.example').decision, 'no'); assert.deepEqual({ ...get('uma.example') }, { decision: 'new', grp: null, note: null, reviewer: null, decided_at: null });
  assert.equal(get('om.example').decision, 'maybe', 'only a person looking at the website can say Fits'); assert.match(get('om.example').note, /Fits/); assert.equal(isDnc(w.O, { domain: 'no.example' }), true);
});
test('a website marked Do not contact in a later list is blocked, also when it was already imported', () => {
  const w = world(); w.add([{ domain: 'asha.example' }]); const r = w.add([{ domain: 'asha.example', status: 'do not contact' }, { domain: 'ravi.example' }, { domain: 'ravi.example', status: 'Do not contact' }]); assert.deepEqual([r.added, r.skipped.dnc, r.rows], [0, 3, 3]); assert.equal(w.db.prepare('SELECT decision FROM prospects').get().decision, 'blocked');
});
test('a preview does not block anyone', () => { const w = world(); assert.equal(previewRows(w.O, [{ domain: 'no.example', status: 'Do not contact' }]).skipped.dnc, 1); assert.equal(isDnc(w.O, { domain: 'no.example' }), false); });
test('a Do not contact mark also stops the parent and subdomains in the same file, and the rest is imported', () => {
  for (const [no, other] of [['asha.example', 'shop.asha.example'], ['blog.asha.example', 'asha.example']]) { const w = world(), rows = [{ domain: other }, { domain: 'ravi.example' }, { domain: no, status: 'Do not contact' }], p = previewRows(w.O, rows), r = w.add(rows); assert.deepEqual([r.added, r.skipped.dnc, r.blocking], [1, 2, 1], no); assert.equal(p.added, 1); assert.deepEqual(w.sites(), ['ravi.example']); }
});
test('a Do not contact mark counts whatever page the row links to, also in a list with nothing new', () => {
  const w = world(), rows = [{ domain: 'asha.example', target_url: 'https://calendly.com/pricing', status: 'Do not contact' }]; assert.equal(previewRows(w.O, rows).blocking, 1); assert.equal(w.add(rows).added, 0); assert.equal(isDnc(w.O, { domain: 'asha.example' }), true); assert.equal(previewRows(w.O, rows).blocking, undefined, 'already blocked');
});
test('links with an email address or phone number in them are not saved', () => { const w = world(); w.add([back('https://asha.example/', 'https://calendly.com/9876543210'), back('https://ravi.example/x/ravi@letterbox.example', 'https://calendly.com/ravi/ravi@letterbox.example')]); assert.doesNotMatch(JSON.stringify(w.db.prepare('SELECT * FROM prospects').all()), /9876543210|@/); });
test('a blocked website also blocks the email addresses at it, for Mailer too', () => {
  const w = world(); addDnc(w.O, { domain: 'asha.example' }); addDnc(w.O, { email: 'x@letterbox.example' }); for (const [e, no] of [['hello@asha.example', true], ['a@mail.asha.example', true], ['y@letterbox.example', false], ['a@notasha.example', false]]) assert.equal(isDnc(w.O, { email: e }), no, e);
});
