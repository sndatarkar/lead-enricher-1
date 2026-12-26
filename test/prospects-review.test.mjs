// Decisions, contact details and deletion. Every website and person here is invented.
import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld } from './helpers/outreach.mjs';
import { initProspects } from '../prospects/db.mjs';
import { importRows } from '../prospects/import.mjs';
import { decide, detail, forget, list } from '../prospects/review.mjs';
import { expire, makeFinder, saveDetails } from '../prospects/contacts.mjs';
import { Stop } from '../prospects/reader.mjs';
import { addDnc, isDnc, removeDnc } from '../outreach/dnc.mjs';
import { createTemplate, copyEmail, approveEmail, draftEmail, markSent, reply } from '../prospects/emails.mjs';
import { change } from '../prospects/db.mjs';

const ASHA = { id: 1, role: 'owner' }, GITA = { id: 2, role: 'gtm_engineer' }, DAY = 86400_000;
const HOME = '<body><p>Old address home@asha.example</p><a href="/contact">Contact</a><a href="/about">About</a><footer>hello@asha.example, call 98765 43210</footer></body>';
function world(web = { 'https://asha.example/': HOME, 'https://asha.example/contact': '<p>Write to Asha@Asha.example</p><a href="mailto:book@asha.example?subject=x">Mail</a>', 'https://asha.example/about': '<p>About me</p>' }) {
  const w = makeWorld(); initProspects(w.O); w.db.exec(`INSERT INTO users (id,username,name,pass_hash,role,prospects) VALUES (1,'asha','Olive','x','owner',1),(2,'gita','Gita','x','gtm_engineer',1)`);
  const opened = [], reader = { async open(url) { opened.push(url); const r = web[url]; if (r instanceof Error) throw r; if (r === undefined) throw new Stop('down', 'The page did not open (404).'); return { url, html: r }; } };
  const finder = makeFinder({ O: w.O, reader, now: w.clock.now }), id = (s) => w.db.prepare('SELECT id FROM prospects WHERE website=?').get(s)?.id;
  importRows(w.O, ['asha.example', 'ravi.example', 'uma.example'].map(domain => ({ domain })), ASHA, { now: w.clock.t });
  const find = (kind, value, s = 'asha.example') => w.db.prepare('INSERT INTO prospect_findings (prospect_id,kind,value,page_url,quote) VALUES (?,?,?,?,?)').run(id(s), kind, value, `https://${s}/`, 'a quote');
  const go = (s, decision, more = {}, user = GITA) => decide(w.O, id(s), { decision, ...more }, user, w.clock.t);
  const ready = async (s = 'asha.example') => { go(s, 'fits', { group: 'A' }); await finder.find(id(s), GITA); return finder.confirm(id(s), 'asha@asha.example', GITA); };
  return { ...w, web, opened, finder, id, find, go, ready, see: (s, u = GITA) => detail(w.O, id(s), u, w.clock.t), logs: () => w.db.prepare('SELECT user_id, action, lead_key, detail_json FROM activity ORDER BY id').all() };
}
const contacts = (w) => w.db.prepare('SELECT COUNT(*) n FROM prospect_contacts').get().n;

// ---------- decisions ----------
test('a person decides, and the reviewer, group, city and note are kept', () => {
  const w = world(); assert.deepEqual(w.go('asha.example', 'maybe', { group: 'B', city: ' Pune ', note: 'Nice work. 98765 43210' }), { ok: true });
  const p = w.see('asha.example'); assert.deepEqual([p.decision, p.group, p.city, p.note, p.reviewer], ['maybe', 'B', 'Pune', 'Nice work. [phone]', 'Gita']);
  for (const bad of [{ decision: 'yes' }, { decision: 'maybe', group: 'E' }, {}]) assert.ok(decide(w.O, w.id('asha.example'), bad, GITA).error); assert.ok(decide(w.O, 999, { decision: 'maybe' }, GITA).error);
});
test('Fits is only suggested, and only when all three signs were found', () => {
  const w = world(); w.find('calendly', 'Link'); w.find('price', '₹500'); assert.equal(w.see('asha.example').suggested, false); w.find('india', 'Pune'); w.find('payment', 'UPI'); const p = w.see('asha.example'); assert.equal(p.suggested, true); assert.equal(p.suggestedGroup, 'A'); assert.equal(p.decision, 'new');
  assert.deepEqual(p.findings.people, [], 'nothing found stays empty, and the screen says Unknown'); assert.equal(w.see('ravi.example').suggestedGroup, null);
});
test('the list filters by status, group, city, reviewer and check', () => {
  const w = world(); w.go('asha.example', 'fits', { group: 'A', city: 'Pune' }); w.go('ravi.example', 'maybe', { group: 'C', city: 'Nagpur' }, ASHA); const names = (q) => list(w.O, q).rows.map(r => r.website).sort();
  assert.equal(names({}).length, 3); assert.deepEqual(names({ decision: 'fits' }), ['asha.example']); assert.deepEqual(names({ group: 'C' }), ['ravi.example']); assert.deepEqual(names({ city: 'pune' }), ['asha.example']); assert.deepEqual(names({ reviewer: '1' }), ['ravi.example']); assert.deepEqual(names({ check: 'done' }), []); assert.deepEqual(names({ q: 'uma' }), ['uma.example']); assert.deepEqual(names({ q: '%' }), []);
  const l = list(w.O, {}); assert.deepEqual(l.cities, ['Nagpur', 'Pune']); assert.deepEqual(l.reviewers.map(r => r.name), ['Gita', 'Olive']); assert.deepEqual([l.counts.fits, l.counts.new, l.total], [1, 1, 3]);
});
test('websites that look like a fit come first', () => { const w = world(); for (const k of ['calendly', 'price', 'india']) w.find(k, 'x', 'uma.example'); w.find('price', 'x', 'ravi.example'); assert.deepEqual(list(w.O, {}).rows.map(r => r.website), ['uma.example', 'ravi.example', 'asha.example']); });

// ---------- contact details ----------
test('no email is looked for or saved before a person chose Fits', async () => {
  const w = world(), id = w.id('asha.example');
  for (const d of [null, 'maybe', 'no']) { if (d) w.go('asha.example', d); assert.match((await w.finder.find(id, GITA)).error, /Fits/); assert.match(w.finder.confirm(id, 'asha@asha.example', GITA).error, /Fits/); }
  assert.equal(w.opened.length, 0); assert.throws(() => w.db.prepare(`INSERT INTO prospect_contacts (prospect_id,email,source_url,found_at,confirmed_by) VALUES (?,'a@b.example','x',1,1)`).run(id), /Fits/, 'the database refuses it too'); assert.equal(contacts(w), 0);
});
test('published emails are shown with where they were found; nothing is saved until a person confirms one', async () => {
  const w = world(); w.go('asha.example', 'fits'); const id = w.id('asha.example'), r = await w.finder.find(id, GITA);
  assert.deepEqual(r.found, [{ email: 'asha@asha.example', page_url: 'https://asha.example/contact', where: 'Contact page' }, { email: 'book@asha.example', page_url: 'https://asha.example/contact', where: 'Contact page' }, { email: 'hello@asha.example', page_url: 'https://asha.example/', where: 'Footer' }], 'the homepage itself is not searched, only its footer');
  assert.equal(contacts(w), 0); assert.doesNotMatch(JSON.stringify(w.logs()), /asha@|hello@/); assert.deepEqual(w.opened, ['https://asha.example/', 'https://asha.example/about', 'https://asha.example/contact']);
  assert.match(w.finder.confirm(id, 'info@asha.example', GITA).error, /not found/i, 'a guessed address is refused'); w.clock.add(1000); assert.deepEqual(w.finder.confirm(id, 'asha@asha.example', GITA), { ok: true });
  assert.deepEqual({ ...w.db.prepare('SELECT email, source_url, found_at, confirmed_by FROM prospect_contacts').get() }, { email: 'asha@asha.example', source_url: 'https://asha.example/contact', found_at: w.clock.t - 1000, confirmed_by: 2 });
});
test('when no email is published, or the website hides it, the app says so', async () => {
  const w = world({ 'https://asha.example/': '<p>Hi me@asha.example</p>', 'https://ravi.example/': '<footer><a data-cfemail="543931">[email&#160;protected]</a></footer>', 'https://uma.example/': new Stop('forbidden', 'The website refused us (403).') });
  for (const s of ['asha.example', 'ravi.example', 'uma.example']) w.go(s, 'fits'); const ask = (s) => w.finder.find(w.id(s), GITA);
  assert.deepEqual(await ask('asha.example'), { found: [], hidden: false }); assert.deepEqual(await ask('ravi.example'), { found: [], hidden: true }); assert.match((await ask('uma.example')).error, /403/);
});
test('someone on the do-not-contact list can never be saved, whichever way they were blocked', async () => {
  const w = world(); w.go('asha.example', 'fits'); const id = w.id('asha.example'); await w.finder.find(id, GITA);
  addDnc(w.O, { email: 'asha@asha.example', hide: true }); assert.match(w.finder.confirm(id, 'ASHA@asha.example', GITA).error, /do-not-contact/); assert.equal(contacts(w), 0); assert.deepEqual((await w.finder.find(id, GITA)).found.map(f => f.email), ['book@asha.example', 'hello@asha.example'], 'and is not offered');
  addDnc(w.O, { domain: 'ravi.example' }); assert.match(w.go('ravi.example', 'fits').error, /do-not-contact/); assert.equal((await w.finder.find(w.id('ravi.example'), GITA)).error !== undefined, true);
  assert.throws(() => { addDnc(w.O, { domain: 'asha.example' }); w.db.prepare(`INSERT INTO prospect_contacts (prospect_id,email,source_url,found_at,confirmed_by) VALUES (?,'x@y.example','x',1,1)`).run(id); }, /do-not-contact/);
});
test('one address belongs to one website', async () => { const w = world(); await w.ready(); w.web['https://ravi.example/'] = '<footer>asha@asha.example</footer>'; w.go('ravi.example', 'fits'); await w.finder.find(w.id('ravi.example'), GITA); assert.match(w.finder.confirm(w.id('ravi.example'), 'asha@asha.example', GITA).error, /already/); });
test('details can be filled in only once an email is saved', async () => {
  const w = world(), id = w.id('asha.example'), d = { first_name: ' Asha ', service: 'career coaching', price: '₹1,500', payment_step: 'they pay by UPI\nand send a screenshot' }; w.go('asha.example', 'fits'); assert.ok(saveDetails(w.O, id, d, GITA).error); await w.ready(); assert.deepEqual(saveDetails(w.O, id, d, GITA), { ok: true });
  const { contact } = w.see('asha.example'); assert.deepEqual([contact.first_name, contact.payment_step, contact.confirmed_by], ['Asha', 'they pay by UPI and send a screenshot', 'Gita']); assert.ok(saveDetails(w.O, id, { ...d, service: 'x'.repeat(500) }, GITA).error);
});
test('every view, edit and deletion of contact details is logged, without the details', async () => {
  const w = world(); w.see('asha.example'); assert.ok(!w.logs().some(l => /viewed/.test(l.action)), 'nothing to see yet'); await w.ready(); w.see('asha.example', ASHA); saveDetails(w.O, w.id('asha.example'), { first_name: 'Asha' }, GITA); forget(w.O, w.id('asha.example'), ASHA, w.clock.t);
  const l = w.logs(), who = (re) => l.filter(x => re.test(x.action)).map(x => x.user_id); assert.deepEqual([who(/details viewed/), who(/email saved/), who(/details edited/), who(/person deleted/)], [[1], [2], [2], [1]]); assert.doesNotMatch(JSON.stringify(l), /asha@|Asha"/); assert.doesNotMatch(JSON.stringify(list(w.O, {})), /asha@/);
});

// ---------- no more contact ----------
test('deleting a person keeps only a hashed email and the domain, and they can never come back', async () => {
  const w = world(); await w.ready(); w.go('asha.example', 'fits', { note: 'Asha Sample' }); const id = w.id('asha.example'); assert.deepEqual(forget(w.O, id, ASHA, w.clock.t), { ok: true });
  for (const t of ['prospects', 'prospect_contacts', 'prospect_findings', 'prospect_emails']) assert.doesNotMatch(JSON.stringify(w.db.prepare(`SELECT * FROM ${t}`).all()), /asha/i, t);
  const row = w.db.prepare('SELECT * FROM dnc').get(); assert.deepEqual([row.email, row.domain], [null, 'asha.example']); assert.match(row.email_hash, /^[0-9a-f]{64}$/); assert.doesNotMatch(JSON.stringify(w.db.prepare('SELECT * FROM dnc').all()), /@/);
  assert.equal(isDnc(w.O, { email: 'Asha@asha.example' }), true, 'Mailer is stopped as well'); assert.equal(importRows(w.O, [{ domain: 'asha.example' }], ASHA).skipped.dnc, 1); assert.throws(() => w.db.exec('DELETE FROM dnc'), /do-not-contact/);
});
test('Do not contact removes the details at once and keeps the website blocked', async () => {
  const w = world(); await w.ready(); assert.ok(w.go('asha.example', 'blocked').ok); const p = w.see('asha.example'); assert.deepEqual([p.decision, p.contact, p.note], ['blocked', null, null]); assert.equal(isDnc(w.O, { email: 'asha@asha.example' }), true); assert.match(w.go('asha.example', 'fits').error, /do-not-contact/); assert.match(w.go('asha.example', 'maybe').error, /do-not-contact/);
});
test('leaving Fits asks first, then deletes the contact details', async () => {
  const w = world(); await w.ready(); const r = w.go('asha.example', 'maybe'); assert.equal(r.confirm, true); assert.equal(contacts(w), 1); assert.deepEqual(w.go('asha.example', 'maybe', { removeDetails: true }), { ok: true }); assert.equal(contacts(w), 0); assert.equal(isDnc(w.O, { domain: 'asha.example' }), false);
});
test('contact details are deleted after six months without a reply', async () => {
  const w = world(); await w.ready(); const id = w.id('asha.example'); change(w.O, { senderName: 'Olive' }); createTemplate(w.O, { name: 'a', number: 1, subject: 's', body: 'b' }, ASHA); const { id: mail } = draftEmail(w.O, id, w.db.prepare(`SELECT id FROM prospect_templates WHERE name='a'`).get().id, GITA, w.clock.t);
  w.clock.add(100 * DAY); approveEmail(w.O, mail, GITA, w.clock.t); assert.ok(copyEmail(w.O, mail, GITA, w.clock.t).html); markSent(w.O, mail, GITA, w.clock.t);
  w.clock.add(100 * DAY); assert.equal(expire(w.O, w.clock.t), 0, 'counted from the last email'); w.clock.add(90 * DAY); assert.equal(expire(w.O, w.clock.t), 1); assert.equal(contacts(w), 0); assert.doesNotMatch(JSON.stringify(w.db.prepare('SELECT * FROM prospect_emails').all()), /asha/i); assert.equal(w.see('asha.example').sequence.state, 'expired');
  const v = world(); await v.ready(); v.db.prepare(`UPDATE prospects SET ended='replied' WHERE website='asha.example'`).run(); v.clock.add(400 * DAY); assert.equal(expire(v.O, v.clock.t), 0, 'someone who replied is kept');
});
test('an address at a blocked website is not offered or saved for another website', async () => {
  const w = world({ 'https://ravi.example/': '<footer>hello@asha.example</footer>' }); addDnc(w.O, { domain: 'asha.example' }); w.go('ravi.example', 'fits'); assert.deepEqual((await w.finder.find(w.id('ravi.example'), GITA)).found, []);
});
test('blocking leaves an entry nobody can remove, also when an email there was blocked before', () => {
  const w = world(), mail = addDnc(w.O, { email: 'x@asha.example' }); w.go('asha.example', 'blocked'); removeDnc(w.O, mail, ASHA); assert.equal(isDnc(w.O, { domain: 'asha.example' }), true);
  const v = world(), m = addDnc(v.O, { email: 'x@asha.example' }); forget(v.O, v.id('asha.example'), ASHA, v.clock.t); removeDnc(v.O, m, ASHA); assert.equal(isDnc(v.O, { domain: 'asha.example' }), true);
});
test('a deleted website never lends its number to the next one', () => { const w = world(), last = w.id('uma.example'); forget(w.O, last, ASHA, w.clock.t); importRows(w.O, [{ domain: 'new.example' }], ASHA, { now: w.clock.t }); assert.notEqual(w.id('new.example'), last); });
test('once an email was copied, the address stays, and leaving Fits does not start the person again', async () => {
  const w = world(); await w.ready(); const id = w.id('asha.example'); change(w.O, { senderName: 'Olive' }); const t = createTemplate(w.O, { name: 'a', number: 1, subject: 's', body: 'b' }, ASHA).id, m = draftEmail(w.O, id, t, GITA, w.clock.t).id; approveEmail(w.O, m, GITA, w.clock.t); copyEmail(w.O, m, GITA, w.clock.t);
  await w.finder.find(id, GITA); assert.match(w.finder.confirm(id, 'book@asha.example', GITA).error, /already/); w.go('asha.example', 'maybe', { removeDetails: true }); w.go('asha.example', 'fits'); const s = w.see('asha.example').sequence; assert.deepEqual([s.sent, s.number], [1, 2]);
  await w.finder.find(id, GITA); assert.deepEqual(w.finder.confirm(id, 'asha@asha.example', GITA), { ok: true }, 'the address can be saved again for the next email'); assert.equal(w.see('asha.example').sequence.state, 'wait');
});
