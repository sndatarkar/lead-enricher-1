import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { shortName, starter, checkText } from '../outreach/compose.mjs';
import { openDraft, saveDraft, skipDraft, neverContact, listEmails, readEmail } from '../outreach/drafts.mjs';
import { approve } from '../outreach/queue.mjs';
import { addDnc, isDnc } from '../outreach/dnc.mjs';

const OWNER = { id: 1, role: 'owner' };
const LEAD = { name: 'Smile Dental', locality: 'Sadar', rating: 4.6, review_count: 38, website: 'https://instagram.com/smile', phone: '98765 43210' };
const WHO = { legalName: 'Sample Media' };
const world = () => { const w = makeWorld(); w.O.setSetting('identity', { senderName: 'Asha', legalName: 'Sample Media', address: '1 Sample Road' }); return w; };
const msg = (w, id) => w.db.prepare('SELECT * FROM messages WHERE id=?').get(id);

test('long map names are shortened to what a person would say', () => {
  for (const [a, b] of [['Smile Dental | Best Dentist in Nagpur', 'Smile Dental'], ['Dr. Rao Clinic - Sadar', 'Dr. Rao Clinic'], ['Shree Jewels (Main Road)', 'Shree Jewels'], ['Anti-Gravity Gym', 'Anti-Gravity Gym'], ['| x', '| x']]) assert.equal(shortName(a), b);
});
test('the starter only says what is stored about the business', () => {
  const s = starter(LEAD, WHO); assert.match(s.subject, /Smile Dental/); assert.match(s.body, /Sadar/); assert.match(s.body, /4\.6 rating from 38 reviews/); assert.match(s.body, /Instagram/); assert.match(s.body, /Sample Media, based in Nagpur/);
  assert.deepEqual(checkText(s, LEAD), { missing: null, warnings: [] });
  assert.doesNotMatch(starter({ ...LEAD, rating: 2.1 }, WHO).body, /rating/); // never bring up a poor rating
  assert.doesNotMatch(starter({ ...LEAD, rating: null, review_count: 0 }, WHO).body, /rating|null/);
});
test('a business with its own website gets a gap a person must fill in', () => {
  for (const gaps of ['["dead_site","no_ssl"]', '[]', null, 'broken']) { // both are often wrong: a site can block us, or move http to https
    const lead = { ...LEAD, website: 'https://smile.in', tw_gap_json: gaps }, s = starter(lead, WHO);
    assert.match(s.body, /\[[^\]]+\]/); assert.doesNotMatch(s.body, /not (open|work)|secure/); assert.ok(checkText(s, lead).missing);
  }
  assert.match(starter({ ...LEAD, website: 'https://smile.in', tw_gap_json: '["not_mobile"]' }, WHO).body, /phone/);
});
test('numbers, prices and links we do not know about are pointed out', () => {
  const w = (body, lead = LEAD) => checkText({ subject: 'Hi', body }, lead).warnings;
  assert.deepEqual(w('You have 38 reviews and a 4.6 rating.'), []);
  assert.equal(w('You have 40 reviews.').length, 1); assert.match(w('Only ₹4,999 this week')[0], /4,999/); assert.match(w('See www.other.com/offer')[0], /other\.com/); assert.equal(w('See WWW.OTHER.COM').length, 1); assert.deepEqual(w('I came across Dr.Garg today'), []);
  assert.deepEqual(w('I looked at smile.in today', { ...LEAD, website: 'https://www.smile.in/home' }), []);
  assert.deepEqual(w('I read the listing for 24 Carat Gold', { ...LEAD, name: '24 Carat Gold' }), []);
  assert.equal(checkText({ subject: '9 ideas', body: 'Hi' }, LEAD).warnings.length, 1);
});

test('businesses to write to: usable address, never contacted, best score first', () => {
  const w = world(), key = (o) => seedLead(w, o);
  const low = key({ tw_score: 10 }), top = key({ tw_score: 90 });
  key({ email: null }); key({ email: 'logo@2x.png' }); key({ outreach_status: 'contacted' }); key({ outreach_status: 'lost' });
  addDnc(w.O, { email: w.q.getLead.get(key({ email: 'no@clinic.in' })).email }); key({ phone: '9876543210' }); addDnc(w.O, { phone: '+91 98765 43210' });
  w.q.logSend.run({ key: 'old', email: 'OLD@clinic.in', subject: '', status: 'sent', error: '', ts: 1 }); key({ email: 'old@clinic.in' });
  assert.deepEqual(listEmails(w.O, 'write').rows.map(r => r.key), [top, low]);
  const { id } = openDraft(w.O, top, OWNER); assert.deepEqual(listEmails(w.O, 'write').rows.map(r => r.key), [top, low]); // only looked at
  saveDraft(w.O, id, { to: 'a@clinic.in', subject: 'Hi', body: 'Mine' }, OWNER); assert.deepEqual(listEmails(w.O, 'write').rows.map(r => r.key), [low]); // now a draft
  assert.equal(listEmails(w.O, 'draft').rows[0].lead_key, top); assert.deepEqual(listEmails(w.O, 'draft').counts, { draft: 1, queue: 0, sent: 0, problem: 0, follow: 0 });
});
test('two businesses sharing an address are offered once', () => { const w = world(); seedLead(w, { email: 'a@web.in' }); seedLead(w, { email: 'A@Web.in' }); assert.equal(listEmails(w.O, 'write').rows.length, 1); });
test('businesses can be found by name or area', () => {
  const w = world(); const a = seedLead(w, { name: 'Shree Jewels', locality: 'Sadar' }); seedLead(w, { name: '100% Gym', locality: 'Dhantoli' });
  assert.deepEqual(listEmails(w.O, 'write', 'jewel').rows.map(r => r.key), [a]); assert.deepEqual(listEmails(w.O, 'write', 'SADAR').rows.map(r => r.key), [a]); assert.equal(listEmails(w.O, 'write', '%').rows.length, 1);
});
test('opening the same business twice keeps one draft and the words already written', () => {
  const w = world(), key = seedLead(w), { id } = openDraft(w.O, key, OWNER);
  assert.equal(saveDraft(w.O, id, { to: ' New@Clinic.in ', subject: 'Hello\nthere', body: 'My words' }, OWNER).error, undefined);
  assert.equal(openDraft(w.O, key, OWNER).id, id); const m = msg(w, id); assert.deepEqual([m.to_email, m.subject, m.body, m.edited], ['New@Clinic.in', 'Hello there', 'My words', 1]);
  assert.equal(readEmail(w.O, id).lead.key, key); assert.equal(readEmail(w.O, 99), null);
});
test('a draft cannot be opened for someone we must not or already did contact', () => {
  const w = world(); assert.ok(openDraft(w.O, 'nobody', OWNER).error); assert.ok(openDraft(w.O, seedLead(w, { email: '' }), OWNER).error); assert.ok(openDraft(w.O, seedLead(w, { outreach_status: 'contacted' }), OWNER).error);
  const k = seedLead(w, { email: 'x@clinic.in' }); addDnc(w.O, { email: 'x@clinic.in' }); assert.ok(openDraft(w.O, k, OWNER).error);
  const s = seedLead(w), { id } = openDraft(w.O, s, OWNER); w.db.prepare(`UPDATE messages SET status='sent', test=1, sent_at=1 WHERE id=?`).run(id); w.db.prepare(`UPDATE messages SET body='Tested words' WHERE id=?`).run(id);
  const again = openDraft(w.O, s, OWNER).id; assert.notEqual(again, id); assert.equal(msg(w, again).body, 'Tested words'); // only a test went out, so its words can go to the business later
});
test('approving stops at an unfilled gap, and asks for a check of anything unknown', () => {
  const w = world(), { id } = openDraft(w.O, seedLead(w), OWNER);
  saveDraft(w.O, id, { to: 'a@clinic.in', subject: 'Hi', body: 'I saw [one thing].' }, OWNER); assert.match(approve(w.O, id, OWNER, { warningsAck: true }).error, /\[/);
  saveDraft(w.O, id, { to: 'a@clinic.in', subject: 'Hi', body: 'Just ₹999' }, OWNER); const r = approve(w.O, id, OWNER); assert.ok(r.error); assert.equal(r.warnings.length, 1); assert.equal(msg(w, id).status, 'draft');
  assert.equal(approve(w.O, id, OWNER, { warningsAck: true }).error, undefined); assert.equal(msg(w, id).warnings_ack, 1);
  assert.ok(saveDraft(w.O, id, { to: 'a@clinic.in', subject: 'Hi', body: 'changed' }, OWNER).error); assert.equal(msg(w, id).body, 'Just ₹999'); // what was approved is what goes out
  assert.equal(listEmails(w.O, 'queue').rows.length, 1); assert.match(listEmails(w.O, 'queue').rows[0].waiting, /checked/);
});
test('skipping hides the business; never contact also blocks its email and phone', () => {
  const w = world(), a = seedLead(w), b = seedLead(w, { phone: '98765 43211' }), one = openDraft(w.O, a, OWNER).id, two = openDraft(w.O, b, OWNER).id;
  assert.equal(skipDraft(w.O, one, 'not a fit', OWNER).error, undefined); assert.deepEqual([msg(w, one).status, msg(w, one).skip_reason], ['skipped', 'not a fit']); assert.equal(isDnc(w.O, { email: w.q.getLead.get(a).email }), false);
  assert.equal(neverContact(w.O, two, OWNER).error, undefined); assert.equal(msg(w, two).status, 'skipped'); assert.ok(isDnc(w.O, { phone: '+919876543211' })); assert.ok(isDnc(w.O, { email: w.q.getLead.get(b).email }));
  assert.equal(listEmails(w.O, 'write').rows.length, 0); assert.ok(skipDraft(w.O, one, 'x', OWNER).error); assert.ok(neverContact(w.O, 99, OWNER).error);
});
test('too much text is refused', () => { const w = world(), { id } = openDraft(w.O, seedLead(w), OWNER); assert.ok(saveDraft(w.O, id, { to: 'a@b.in', subject: 'x'.repeat(301), body: 'x' }, OWNER).error); assert.ok(saveDraft(w.O, id, { to: 'a@b.in', subject: 'x', body: 'x'.repeat(10001) }, OWNER).error); });
