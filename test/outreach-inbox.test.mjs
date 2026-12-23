import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { initOutreach } from '../outreach/db.mjs';
import { isDnc } from '../outreach/dnc.mjs';
import { approve, canSend } from '../outreach/queue.mjs';
import { readMail } from '../outreach/mailer.mjs';
import { processIncoming, pollInbox, stripQuoted, isStop } from '../outreach/inbox.mjs';

const START = Date.parse('2026-12-21T10:30+05:30'), DAY = 86400_000, ENG = { id: 2, role: 'gtm_engineer' };
const eml = (f) => readMail(fs.readFileSync(new URL(`fixtures/mail/${f}.eml`, import.meta.url)), START);

function world({ test: isTest = 0, email = 'asha@clinic.example.in', live = true } = {}) {
  const w = makeWorld({ now: START }), { db, O } = w;
  O.setSetting('sending', { live, liveSince: START, testAddress: 'owner@me.in' });
  const key = seedLead(w, { email, phone: '919876543210', outreach_status: isTest ? 'new' : 'contacted' });
  const add = (kind, status, over = {}) => { const m = { lead_key: key, kind, to_email: email, subject: 'Hi', body: 'Body', status, test: 0, ...over }; return Number(db.prepare(`INSERT INTO messages (${Object.keys(m)}) VALUES (${Object.keys(m).map(() => '?')})`).run(...Object.values(m)).lastInsertRowid); };
  const sent = add('first', 'sent', { test: isTest, message_id: '<out1@rajmudra.example>', sent_at: START - DAY });
  const follow = add('followup1', 'draft');
  const take = (m) => processIncoming(O, m, { now: START, self: 'namaskar@rajmudra.example' });
  let n = 0; const mail = (over = {}) => ({ messageId: `<m${++n}@x>`, ids: [], from: email, subject: 'Re: Hi', text: 'Hello', receivedAt: START, ...over });
  return { ...w, key, sent, follow, add, take, mail, replies: () => db.prepare('SELECT * FROM replies').all(), msg: (id) => db.prepare('SELECT * FROM messages WHERE id=?').get(id), lead: () => w.q.getLead.get(key) };
}

test('matches by In-Reply-To, then sender, then company domain', async () => {
  const w = world(); const r = w.take({ ...(await eml('reply')), from: 'someone@else.in' }); assert.deepEqual([r.matched, r.leadKey, r.label], [true, w.key, 'unsure']);
  assert.equal(w.take(w.mail()).leadKey, w.key); assert.equal(w.take(w.mail({ from: 'Reception@Clinic.example.in' })).leadKey, w.key);
  assert.equal(w.replies().length, 3); assert.equal(w.lead().outreach_status, 'replied');
});
test('never matches by domain for shared mail services', () => {
  for (const d of ['gmail.com', 'yahoo.com', 'yahoo.co.in', 'outlook.com', 'rediffmail.com', 'hotmail.co.uk', 'icloud.com']) { const w = world({ email: 'clinic@' + d }); assert.equal(w.take(w.mail({ from: 'other@' + d })).matched, false, d); assert.equal(w.take(w.mail()).matched, true, d); }
});
test('unrelated mail, our own mail and colleagues are not stored', () => {
  const w = world(); w.add('first', 'sent', { to_email: 'x@rajmudra.example', sent_at: START });
  for (const from of ['bank@bank.in', 'namaskar@rajmudra.example', 'colleague@rajmudra.example', '']) assert.equal(w.take(w.mail({ from })).matched, false, from);
  assert.equal(w.replies().length, 0);
});
test('a business we only drafted for is not matched', () => { const w = world(); w.db.prepare(`UPDATE messages SET status='draft', sent_at=NULL`).run(); assert.equal(w.take(w.mail()).matched, false); });
test('opt-outs go on do-not-contact at once, by email and phone', () => {
  for (const text of ['STOP', 'please unsubscribe', 'Remove me', 'Stop sending emails.', 'Please don’t email me again', 'Stop\n\nDr Asha Sample\nSample Dental Clinic and Implant Centre, Second Floor, Main Road, Sadar, Nagpur 440001']) {
    const w = world(); assert.equal(w.take(w.mail({ text })).label, 'stop', text); assert.equal(isDnc(w.O, { email: w.lead().email }), true); assert.equal(isDnc(w.O, { phone: '98765 43210' }), true); assert.equal(w.msg(w.follow).status, 'cancelled');
  }
  const w = world(); w.take(w.mail({ from: 'boss@clinic.example.in', text: 'stop' })); assert.equal(isDnc(w.O, { email: 'boss@clinic.example.in' }), true); assert.equal(isDnc(w.O, { email: w.lead().email }), true);
  const s = world(); assert.equal(s.take(s.mail({ subject: 'Unsubscribe', text: '' })).label, 'stop');
});
test('things that are not an opt-out', async () => {
  for (const text of ["don't stop, tell me more", 'Do not unsubscribe me', 'We are next to the bus stop in Sadar', 'Stop by our clinic tomorrow', 'Non-stop service, interesting', '', 'Our current vendor will stop working with us in March, so tell me what you would charge for a full website'])
    assert.equal(isStop(text), false, text);
  const w = world(); assert.equal(w.take(await eml('reply')).label, 'unsure'); assert.equal(isDnc(w.O, { email: w.lead().email }), false); // STOP only in our quoted footer
});
test('quoted text is removed whatever the language or mail app', () => {
  assert.equal(stripQuoted('Yes\n\nसोम, 21 दिस॰ 2026 को 10:30 बजे Asha <a@b.in> ने लिखा:\n\n> Reply STOP'), 'Yes');
  assert.equal(stripQuoted('Yes\n\n-----Original Message-----\nReply STOP'), 'Yes'); assert.equal(stripQuoted('Yes\n________________________________\nFrom: A\nReply STOP'), 'Yes');
  assert.equal(stripQuoted('Yes\n\nFrom: Asha <a@b.in>\nSent: Monday\nReply STOP'), 'Yes'); assert.equal(stripQuoted('> Hello\n\nSTOP'), 'STOP'); assert.equal(stripQuoted('STOP\nSent from my iPhone'), 'STOP');
});
test('a Hindi or Marathi opt-out is unsure and cancels follow-ups', () => { const w = world(); assert.equal(w.take(w.mail({ text: 'मुझे ईमेल मत भेजो' })).label, 'unsure'); assert.equal(w.msg(w.follow).status, 'cancelled'); });
test('automatic replies keep follow-ups and status; human replies cancel follow-ups', async () => {
  const w = world(); assert.equal(w.take(await eml('auto')).label, 'auto'); assert.equal(w.msg(w.follow).status, 'draft'); assert.equal(w.lead().outreach_status, 'contacted');
  approve(w.O, w.follow, ENG); w.take(await eml('reply')); assert.equal(w.msg(w.follow).status, 'cancelled'); assert.equal(w.msg(w.sent).status, 'sent');
});
test('a newsletter from the same company is not a reply from a person', () => { const w = world(); assert.equal(w.take(w.mail({ from: 'no-reply@clinic.example.in' })).label, 'auto'); assert.equal(w.msg(w.follow).status, 'draft'); });
test('a reply never changes a won or lost lead', () => { for (const s of ['won', 'lost', 'interested']) { const w = world(); w.db.prepare('UPDATE gmaps_leads SET outreach_status=?').run(s); w.take(w.mail()); assert.equal(w.lead().outreach_status, s); } });
test('hard bounce blocks the address; soft bounce does not; a delay is not a bounce', async () => {
  const run = async (f) => { const w = world(); const r = w.take(await eml(f)); assert.equal(r.label, 'bounce'); assert.equal(w.replies().length, 0); return [!!w.msg(w.sent).bounced_at, isDnc(w.O, { email: w.lead().email })]; };
  assert.deepEqual(await run('bounce-hard'), [true, true]); assert.deepEqual(await run('bounce-soft'), [true, false]); assert.deepEqual(await run('delayed'), [false, false]);
  const w = world(); w.db.prepare('UPDATE messages SET message_id=NULL').run(); w.take(await eml('bounce-hard')); assert.ok(w.msg(w.sent).bounced_at, 'found by recipient');
});
test('a bounce for mail we did not send is ignored', async () => { const w = world({ email: 'other@shop.in' }); w.db.prepare('UPDATE messages SET message_id=NULL').run(); assert.equal(w.take(await eml('bounce-hard')).matched, false); });
test('the same message read twice is stored and acted on once', () => {
  const w = world(); const m = w.mail({ text: 'STOP' }); w.take(m); w.db.prepare('DELETE FROM dnc').run(); assert.equal(w.take(m).matched, true); assert.equal(w.replies().length, 1); assert.equal(isDnc(w.O, { email: w.lead().email }), false);
  const x = w.mail({ messageId: null }); w.take(x); w.take(x); assert.equal(w.replies().length, 2);
});
test('an HTML reply is stored as plain text without scripts or our quoted email', async () => {
  const w = world(); w.take(await eml('html')); const { body } = w.replies()[0]; assert.match(body, /Please call & explain/); assert.ok(!/<|alert|color:red/.test(body)); assert.equal(w.replies()[0].label, 'unsure');
});
test('hostile HTML is handled quickly', async () => {
  const at = Date.now(); for (const junk of ['<'.repeat(900_000), '<b>'.repeat(300_000), '&'.repeat(900_000)]) await readMail(Buffer.from('From: a@b.in\nContent-Type: text/html\n\n' + junk), START);
  assert.ok(Date.now() - at < 8000);
});
test('a reply to a test email is kept apart from the real lead', () => {
  const w = world({ test: 1, live: false }); const r = w.take(w.mail({ from: 'owner@me.in', ids: ['<out1@rajmudra.example>'], text: 'STOP' })); assert.equal(r.label, 'stop');
  assert.equal(w.replies()[0].test, 1); assert.equal(w.lead().outreach_status, 'new'); assert.equal(isDnc(w.O, { email: w.lead().email }), false); assert.equal(isDnc(w.O, { email: 'owner@me.in' }), false); assert.equal(w.msg(w.follow).status, 'draft');
  approve(w.O, w.follow, ENG); w.O.setSetting('inbox', { lastOkAt: START }); w.O.setSetting('identity', { senderName: 'A', legalName: 'B', address: 'C' });
  assert.match(canSend(w.O, w.msg(w.follow), { now: START }).reason, /they replied/);
  w.O.setSetting('sending', { live: true, liveSince: START }); assert.doesNotMatch(canSend(w.O, w.msg(w.follow), { now: START }).reason, /they replied/);
});
test('polling saves its place, and a failed poll leaves lastOkAt unchanged', async () => {
  const w = world(); const asked = []; let step = 0;
  const mailer = { address: 'namaskar@rajmudra.example', async fetchNew(state) { asked.push(state); step++; if (step === 3) throw Object.assign(new Error('no'), { kind: 'auth' }); return { messages: step === 1 ? [w.mail(), { unreadable: true }] : [], state: { at: step }, more: step === 1 }; } };
  assert.equal((await pollInbox({ O: w.O, mailer, now: w.clock.now })).ok, true); assert.deepEqual(asked, [undefined, { at: 1 }]); assert.equal(w.O.getSetting('inbox').lastOkAt, START); assert.equal(w.replies().length, 1);
  w.clock.add(60_000); const r = await pollInbox({ O: w.O, mailer, now: w.clock.now }); assert.deepEqual([r.ok, r.kind], [false, 'auth']); const i = w.O.getSetting('inbox'); assert.equal(i.lastOkAt, START); assert.deepEqual(i.state, { at: 2 }); assert.match(i.error, /password/);
});
test('the place is not saved past a message that could not be stored', async () => {
  const w = world(); w.db.exec('DROP TABLE replies'); const r = await pollInbox({ O: w.O, mailer: { address: 'n@r.in', fetchNew: async () => ({ messages: [w.mail({ text: 'STOP' })], state: { at: 9 }, more: false }) }, now: w.clock.now });
  assert.equal(r.ok, false); assert.equal(w.O.getSetting('inbox').state, undefined); assert.equal(isDnc(w.O, { email: w.lead().email }), false); assert.equal(w.db.isTransaction, false);
});
test('databases made by the last version gain the test column', () => { const w = makeWorld(); w.db.exec('ALTER TABLE replies DROP COLUMN test'); initOutreach(w.db); assert.ok(w.db.prepare('PRAGMA table_info(replies)').all().some(c => c.name === 'test')); });
