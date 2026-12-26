// Templates, drafts and the limits on them. Every website and person here is invented.
import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld } from './helpers/outreach.mjs';
import { change, initProspects } from '../prospects/db.mjs';
import { importRows } from '../prospects/import.mjs';
import { decide, detail, forget } from '../prospects/review.mjs';
import { addDnc, isDnc } from '../outreach/dnc.mjs';
import { approveEmail, backToDraft, copyEmail, createTemplate, deleteTemplate, draftEmail, emailList, markSent, reply, saveEmail, saveTemplate, templates } from '../prospects/emails.mjs';
import { htmlToText } from '../outreach/text.mjs';

const U = { id: 1, role: 'owner' }, DAY = 86400_000, DETAILS = { first_name: 'Asha', service: 'career coaching', price: '₹1,500', payment_step: 'they send a screenshot' };
function world() { // Wednesday 23 December 2026, 11:30 in India
  const w = makeWorld(); initProspects(w.O); change(w.O, { senderName: 'Olive', signature: 'Thanks,\nOlive Sample\nMeeticulous' }); w.db.exec('DELETE FROM prospect_templates'); let n = 0;
  const t = [1, 2, 3].map(number => createTemplate(w.O, { name: 'T' + number, number, subject: 'Your {{service}}', body: `Hello {{first_name}},\n\nNumber ${number}. You charge {{price}}, then {{payment_step}}.` }, U).id);
  const person = (group = 'A', details = {}) => { const site = `p${++n}.example`; importRows(w.O, [{ domain: site }], U); const id = w.db.prepare('SELECT id FROM prospects WHERE website=?').get(site).id; decide(w.O, id, { decision: 'fits', group }, U, w.clock.t);
    const d = { ...DETAILS, ...details }; w.db.prepare('INSERT INTO prospect_contacts (prospect_id,email,source_url,found_at,confirmed_by,first_name,service,price,payment_step) VALUES (?,?,?,?,1,?,?,?,?)').run(id, `me@${site}`, `https://${site}/`, w.clock.t, d.first_name, d.service, d.price, d.payment_step); return id; };
  const draft = (id, number = 1) => draftEmail(w.O, id, t[number - 1], U, w.clock.t), ok = (m) => approveEmail(w.O, m, U, w.clock.t), copy = (m) => copyEmail(w.O, m, U, w.clock.t), sent = (m) => markSent(w.O, m, U, w.clock.t);
  const whole = (id, number = 1) => { const { id: m, error } = draft(id, number); if (error) return { error }; for (const step of [ok, copy, sent]) { const r = step(m); if (r.error) return r; } return { ok: true }; };
  return { ...w, t, person, draft, ok, copy, sent, whole, mail: (m) => w.db.prepare('SELECT * FROM prospect_emails WHERE id=?').get(m), seq: (id) => detail(w.O, id, U, w.clock.t).sequence };
}

test('a draft fills every field of the template', () => { const w = world(), m = w.mail(w.draft(w.person()).id); assert.deepEqual([m.subject, m.body, m.status, m.number], ['Your career coaching', 'Hello Asha,\n\nNumber 1. You charge ₹1,500, then they send a screenshot.', 'draft', 1]); });
test('an empty field blocks the draft and is named', () => { const w = world(); assert.match(w.draft(w.person('A', { price: '', first_name: null })).error, /first name, price/); assert.equal(w.db.prepare('SELECT COUNT(*) n FROM prospect_emails').get().n, 0); });
test('a value that looks like a field is not filled a second time', () => { const w = world(); assert.match(w.mail(w.draft(w.person('A', { service: '{{price}}' })).id).subject, /\{\{price\}\}/); });
test('templates accept only known fields, and can be changed and deleted', () => {
  const w = world(); assert.match(createTemplate(w.O, { name: 'x', number: 1, subject: 'Hi {{phone}}', body: 'b' }, U).error, /phone/); for (const bad of [{ name: '' }, { number: 4 }, { subject: ' ' }, { body: '' }, { body: '{{ first_name' }]) assert.ok(createTemplate(w.O, { name: 'x', number: 1, subject: 's', body: 'b', ...bad }, U).error, JSON.stringify(bad));
  assert.ok(saveTemplate(w.O, w.t[0], { name: 'New', number: 2, subject: 's {{ price }}', body: 'b' }, U).ok); assert.equal(templates(w.O).find(x => x.id === w.t[0]).name, 'New'); assert.ok(deleteTemplate(w.O, w.t[0], U).ok); assert.equal(templates(w.O).length, 2); assert.ok(deleteTemplate(w.O, 999, U).error);
});
test('starter templates come with the app once, and stay deleted', () => { const w = makeWorld(); initProspects(w.O); const n = templates(w.O).length; assert.equal(n, 3); for (const t of templates(w.O)) deleteTemplate(w.O, t.id, U); initProspects(w.O); assert.equal(templates(w.O).length, 0); });
test('an email goes from draft to approved to copied to sent, in that order', () => {
  const w = world(), { id: m } = w.draft(w.person()); assert.ok(w.copy(m).error); assert.ok(w.sent(m).error); assert.ok(saveEmail(w.O, m, { subject: 'Hi', body: 'Hello Asha, [add one thing]' }, U).ok); assert.match(w.ok(m).error, /\[add one thing\]/); saveEmail(w.O, m, { subject: 'Hi', body: 'Hello Asha' }, U); w.ok(m); assert.deepEqual(backToDraft(w.O, m, U), { ok: true });
  assert.deepEqual(w.ok(m), { ok: true }); assert.ok(saveEmail(w.O, m, { subject: 'x', body: 'y' }, U).error, 'an approved email is not changed by accident'); assert.match(w.sent(m).error, /Copy/); assert.ok(w.copy(m).text); assert.deepEqual(w.sent(m), { ok: true }); assert.equal(w.mail(m).sent_by, 1); assert.ok(w.copy(m).error); assert.ok(backToDraft(w.O, m, U).error);
});
test('the copied email is plain and left aligned, and always has the sender, address and a way out', () => {
  const w = world(), { id: m } = w.draft(w.person()); saveEmail(w.O, m, { subject: 'Hi', body: 'Hello <b>Asha</b>,\n\nSee https://meeticulous.com/pricing.' }, U); w.ok(m); const c = w.copy(m); assert.equal(c.to, 'me@p1.example'); assert.equal(c.subject, 'Hi');
  for (const s of [c.text, htmlToText(c.html)]) for (const part of ['Hello <b>Asha</b>', 'Olive Sample', 'Rajmudra Media LLP', 'Nagpur', "Reply STOP and we won't email you again."]) assert.ok(s.includes(part), part);
  assert.doesNotMatch(c.html, /<b>Asha|text-align:center|align="center"|<script/); assert.match(c.html, /href="https:\/\/meeticulous\.com\/pricing"/);
  change(w.O, { senderName: '', signature: '' }); assert.match(w.copy(m).error, /Settings/);
});
test('copying is logged as an export', () => { const w = world(), { id: m } = w.draft(w.person()); w.ok(m); w.copy(m); w.copy(m); assert.equal(w.db.prepare(`SELECT COUNT(*) n FROM activity WHERE action='prospect email copied'`).get().n, 2); });

test('at most 20 new people a day, by the calendar in India', () => {
  const w = world(); for (let i = 0; i < 20; i++) assert.ok(w.whole(w.person()).ok); const id = w.person(); assert.match(w.whole(id).error, /20 new people/); const m = w.db.prepare('SELECT id FROM prospect_emails WHERE prospect_id=?').get(id).id;
  w.clock.add(12 * 3600_000); assert.ok(w.copy(m).error, '23:30, still the same day'); w.clock.add(3600_000); assert.ok(w.copy(m).text, 'after midnight');
});
test('deleting people does not free up places, copying twice uses one, and follow-ups use none', () => {
  const w = world(), first = w.person(); assert.ok(w.whole(first).ok); w.clock.add(5 * DAY); for (let i = 0; i < 19; i++) { const { id: m } = w.draft(w.person()); w.ok(m); w.copy(m); assert.ok(w.copy(m).text); } const last = w.person(); assert.ok(w.whole(last).ok); forget(w.O, last, U, w.clock.t);
  assert.match(w.whole(w.person()).error, /20 new people/); assert.ok(w.whole(first, 2).ok, 'a follow-up still goes');
});
test('three emails for A and B, two for C and D, each only when it is due', () => {
  for (const [group, most] of [['A', 3], ['B', 3], ['C', 2], ['D', 2]]) {
    const w = world(), id = w.person(group); assert.ok(w.whole(id).ok); assert.equal(w.seq(id).state, 'wait'); assert.equal(new Date(w.seq(id).due_at).toISOString().slice(0, 10), '2026-12-26', 'three working days later'); const { id: m } = w.draft(id, 2); w.ok(m); assert.match(w.copy(m).error, /due/i);
    w.clock.add(3 * DAY); assert.ok(w.copy(m).text); w.sent(m); w.clock.add(9 * DAY); if (most === 3) { assert.equal(w.seq(id).state, 'write'); assert.ok(w.whole(id, 3).ok); } else assert.match(w.draft(id, 3).error, /2 emails/); w.clock.add(30 * DAY); assert.equal(w.seq(id).state, 'done', group); assert.ok(w.draft(id, 3).error);
  }
});
test('a group is needed, and the template must be for the right email', () => { const w = world(), id = w.person(); assert.match(w.draft(id, 2).error, /email 1/i); w.db.prepare('UPDATE prospects SET grp=NULL WHERE id=?').run(id); assert.match(w.draft(id).error, /group/i); });
test('changing the group later still holds the lower limit', () => { const w = world(), id = w.person('A'); w.whole(id); w.clock.add(4 * DAY); w.whole(id, 2); w.clock.add(9 * DAY); const { id: m } = w.draft(id, 3); w.ok(m); decide(w.O, id, { decision: 'fits', group: 'C' }, U, w.clock.t); assert.match(w.copy(m).error, /2 emails/); });

test('a reply ends the emails, and can be taken back if it was a mistake', () => {
  const w = world(), id = w.person(); assert.ok(reply(w.O, id, 'replied', U, w.clock.t).error, 'nobody replies before an email'); w.whole(id); const { id: m } = w.draft(id, 2); assert.deepEqual(reply(w.O, id, 'replied', U, w.clock.t), { ok: true }); assert.equal(w.mail(m), undefined); assert.equal(w.seq(id).state, 'replied'); w.clock.add(9 * DAY); assert.match(w.draft(id, 2).error, /replied/); assert.equal(isDnc(w.O, { domain: 'p1.example' }), false);
  assert.ok(reply(w.O, id, 'undo', U, w.clock.t).ok); assert.equal(w.seq(id).state, 'write'); assert.ok(reply(w.O, id, 'x', U).error);
});
test('any no puts the person on the do-not-contact list and removes their details', () => {
  const w = world(), id = w.person(); w.whole(id); assert.deepEqual(reply(w.O, id, 'no', U, w.clock.t), { ok: true }); assert.equal(isDnc(w.O, { email: 'me@p1.example' }), true); assert.equal(isDnc(w.O, { domain: 'p1.example' }), true); assert.equal(w.db.prepare('SELECT COUNT(*) n FROM prospect_contacts').get().n, 0); assert.ok(w.draft(id, 2).error);
});
test('someone blocked in Mailer after the draft was written is stopped at every step', () => {
  const w = world(), a = w.person(), b = w.person(), c = w.person(), mb = w.draft(b).id, mc = w.draft(c).id; w.ok(mc); for (const n of [1, 2, 3]) addDnc(w.O, { email: `me@p${n}.example` });
  assert.match(w.draft(a).error, /do-not-contact/); assert.match(w.ok(mb).error, /do-not-contact/); assert.match(w.copy(mc).error, /do-not-contact/); assert.throws(() => { addDnc(w.O, { domain: 'p4.example' }); const d = w.db.prepare('SELECT 1').get(); w.db.prepare(`UPDATE prospect_emails SET body='x' WHERE id=?`).run(mb); if (d) { addDnc(w.O, { domain: 'p2.example' }); w.db.prepare(`UPDATE prospect_emails SET body='x' WHERE id=?`).run(mb); } }, /do-not-contact/);
});
test('the email list says what to do now, what is waiting and what is finished, without addresses', () => {
  const w = world(), a = w.person(), b = w.person(), c = w.person(); w.person(); w.whole(b); w.whole(c); reply(w.O, c, 'replied', U, w.clock.t); w.draft(a); const names = (tab) => emailList(w.O, tab, w.clock.t).rows.map(r => [r.website, r.state]);
  assert.deepEqual(names('now'), [['p1.example', 'draft'], ['p4.example', 'write']]); assert.deepEqual(names('later'), [['p2.example', 'wait']]); assert.deepEqual(names('done'), [['p3.example', 'replied']]); assert.equal(emailList(w.O, 'x', w.clock.t), null); const l = emailList(w.O, 'now', w.clock.t); assert.deepEqual([l.counts.now, l.today, l.cap], [2, 2, 20]); assert.doesNotMatch(JSON.stringify(l), /me@/);
});
test('a copied email counts as written: it cannot be changed and copied as another one', () => { const w = world(), { id: m } = w.draft(w.person()); w.ok(m); w.copy(m); assert.match(backToDraft(w.O, m, U).error, /copied/); assert.ok(w.copy(m).text, 'the same one can be copied again'); });
