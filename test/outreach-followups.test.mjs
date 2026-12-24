import { test } from 'node:test';
import assert from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { initGmaps } from '../gmaps/db.mjs';
import { initOutreach } from '../outreach/db.mjs';
import { needsUpgradeBackup } from '../outreach/backup.mjs';
import { followupsDue, openFollowup } from '../outreach/followups.mjs';
import { listEmails, readEmail, saveDraft, skipDraft } from '../outreach/drafts.mjs';
import { approve, canSend } from '../outreach/queue.mjs';
import { addDnc } from '../outreach/dnc.mjs';
import { processIncoming } from '../outreach/inbox.mjs';
import { makeClaudeTools } from '../outreach/claude.mjs';

const OWNER = { id: 1, role: 'owner' }, DAY = 86400_000, MON = Date.parse('2026-12-21T11:00+05:30');
const SITE = 'We let children sit in the chair before any treatment. Open since 1998. Parking is behind the clinic, off the lane.';
function world({ live = true } = {}) {
  const w = makeWorld({ now: MON }), { db, O, clock } = w; let n = 0;
  O.setSetting('sending', { live, liveSince: MON, testAddress: 'owner@me.in' }); O.setSetting('identity', { senderName: 'Asha', legalName: 'Sample Media', address: '1 Sample Road' }); O.setSetting('booking', 'https://example.com/asha');
  const fresh = () => O.setSetting('inbox', { lastOkAt: clock.t }); fresh(); db.prepare(`INSERT INTO mail_domains VALUES ('clinic.in','yes',?)`).run(clock.t);
  const first = (o = {}) => { const key = seedLead(w, { name: 'Smile Dental', website: 'https://smile.in', outreach_status: live ? 'contacted' : 'new' }), a = Number(db.prepare(`INSERT INTO analyses (lead_key,reason,facts_json,status) VALUES (?,'Parents never see it',?,'claude')`).run(key, JSON.stringify({ site: SITE, tier: 'personal', insight: 'The chair first', ending: o.ending || 'question', notes: [{ note: 'Move the chair line up', quote: 'sit in the chair' }] })).lastInsertRowid);
    const id = Number(db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status,test,message_id,sent_at,analysis_id) VALUES (?,'first',?,'The chair first','Hello, you let children sit in the chair before any treatment.','sent',?,?,?,?)`).run(key, w.q.getLead.get(key).email, live ? 0 : 1, `<o${++n}@x>`, clock.t, a).lastInsertRowid); return { key, id, mid: `<o${n}@x>` }; };
  const sent = (id) => db.prepare(`UPDATE messages SET status='sent', test=?, sent_at=?, message_id=? WHERE id=?`).run(live ? 0 : 1, clock.t, `<o${++n}@x>`, id);
  const due = () => followupsDue(O, clock.t).map(r => [r.lead_key, r.number]), msg = (id) => db.prepare('SELECT * FROM messages WHERE id=?').get(id);
  const write = (key, body = 'Something new.') => { const r = openFollowup(O, key, OWNER, clock.t); if (r.id) saveDraft(O, r.id, { to: msg(r.id).to_email, subject: msg(r.id).subject, body }, OWNER); return r; };
  const tools = makeClaudeTools({ O, readSite: async () => SITE, now: clock.now }), call = (name, a) => tools.call(name, a);
  return { ...w, first, sent, due, msg, write, fresh, call };
}

test('emails 2, 3 and 4 come due 3, 7 and 7 working days after the one before, then it stops', () => {
  const w = world(), { key } = w.first(); assert.deepEqual(w.due(), []); w.clock.add(1 * DAY); assert.deepEqual(w.due(), [[key, 2]]); // two days ahead, to leave time to write
  for (const [n, day] of [[2, '2026-12-24T11:00'], [3, '2027-01-01T12:00'], [4, '2027-01-09T13:00']]) { // 7 working days cross one Sunday; each is sent an hour after it is due
    const { id } = w.write(key), m = w.msg(id); assert.equal(readEmail(w.O, id).number, n); assert.deepEqual([m.subject, m.in_reply_to], ['Re: The chair first', `<o${n - 1}@x>`]); assert.deepEqual(w.due(), []);
    assert.equal(m.due_at, Date.parse(day + '+05:30'), String(n)); approve(w.O, id, OWNER, { now: w.clock.t }); w.clock.t = m.due_at - 1000; w.fresh(); assert.equal(canSend(w.O, w.msg(id), { now: w.clock.t }).reason, 'not due yet'); w.clock.t = m.due_at + 3600_000; w.fresh(); assert.equal(canSend(w.O, w.msg(id), { now: w.clock.t }).ok, true, String(n)); w.sent(id); if (n < 4) w.clock.add(7 * DAY);
  }
  w.clock.add(30 * DAY); assert.deepEqual(w.due(), []);
});
test('a reply, an opt-out, a bounce, a skip or a changed status ends the follow-ups', () => {
  const w = world(), all = Object.fromEntries(['reply', 'auto', 'dnc', 'bounce', 'skip', 'lost'].map(k => [k, w.first()])); w.clock.add(4 * DAY);
  const take = (s, o) => processIncoming(w.O, { messageId: `<i${Math.random()}@y>`, ids: [s.mid], from: w.msg(s.id).to_email, subject: 'Re', text: 'Hm', receivedAt: w.clock.t, ...o }, { now: w.clock.t, self: 'me@x.in' });
  take(all.reply); take(all.auto, { auto: true }); addDnc(w.O, { email: w.msg(all.dnc.id).to_email }); w.db.prepare('UPDATE messages SET bounced_at=1 WHERE id=?').run(all.bounce.id); skipDraft(w.O, w.write(all.skip.key).id, 'other', OWNER); w.db.prepare(`UPDATE gmaps_leads SET outreach_status='lost' WHERE key=?`).run(all.lost.key);
  assert.deepEqual(w.due(), [[all.auto.key, 2]]); assert.ok(openFollowup(w.O, all.reply.key, OWNER, w.clock.t).error);
  const f = w.write(all.auto.key).id; take(all.auto); assert.equal(w.msg(f).status, 'cancelled'); // a draft already written is dropped too
});
test('looking at a follow-up without writing keeps it in the list, and it cannot be approved empty', () => {
  const w = world(), { key } = w.first(); w.clock.add(4 * DAY); const { id } = openFollowup(w.O, key, OWNER, w.clock.t); assert.equal(openFollowup(w.O, key, OWNER, w.clock.t).id, id); assert.deepEqual(w.due(), [[key, 2]]); assert.ok(approve(w.O, id, OWNER, { now: w.clock.t }).error);
  const r = readEmail(w.O, id); assert.equal(r.earlier.length, 1); assert.match(r.earlier[0].body, /children sit/); const l = listEmails(w.O, 'follow', '', w.clock.t); assert.deepEqual([l.rows[0].number, l.counts.follow], [2, 1]);
});
test('in test mode a follow-up can be tried at once, and test and real never mix', () => {
  const w = world({ live: false }), { key } = w.first(); assert.deepEqual(w.due(), [[key, 2]]); const { id } = w.write(key); approve(w.O, id, OWNER, { now: w.clock.t }); assert.equal(canSend(w.O, w.msg(id), { now: w.clock.t }).ok, true);
  w.O.setSetting('sending', { live: true, liveSince: MON, testAddress: 'owner@me.in' }); w.clock.add(9 * DAY); assert.deepEqual(w.due(), []);
});
test('a database from before email 4 is upgraded with everything kept, after a backup', () => {
  const db = new DatabaseSync(':memory:'); initGmaps(db); initOutreach(db); db.exec(`INSERT INTO messages (id,lead_key,kind,to_email,subject,status,bounced_at) VALUES (7,'k','followup2','a@b.in','Hi','sent',5)`);
  const old = db.prepare(`SELECT sql FROM sqlite_master WHERE name='messages'`).get().sql.replace("'followup3',", ''); db.exec(`CREATE TABLE keep AS SELECT * FROM messages; DROP TABLE messages; ${old}; INSERT INTO messages SELECT * FROM keep; DROP TABLE keep`);
  assert.throws(() => db.exec(`INSERT INTO messages (lead_key,kind,status) VALUES ('k','followup3','draft')`)); assert.equal(needsUpgradeBackup(db), true);
  initOutreach(db); assert.equal(needsUpgradeBackup(db), false); assert.deepEqual({ ...db.prepare('SELECT id,kind,to_email,bounced_at FROM messages').get() }, { id: 7, kind: 'followup2', to_email: 'a@b.in', bounced_at: 5 });
  db.exec(`INSERT INTO messages (lead_key,kind,status) VALUES ('k','followup3','draft')`); assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE name='one_first_per_address'`).get()); initOutreach(db); assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n, 2);
});

const SPOTS = [{ note: 'Put the parking line next to your address, because people look for both together.', quote: 'Parking is behind the clinic' }, { note: 'Add the year you opened to your Google listing, where people compare clinics.', quote: 'Open since 1998' }, { note: 'Name the lane in your directions, so that nobody drives past the turning.', quote: 'off the lane' }];
const TWO = { email_number: 2, angle: 'Parking behind the clinic', notes: SPOTS, why: 'People worry about parking', body: 'Hello,\n\nYour website says parking is behind the clinic, off the lane. People who drive in for the first time usually want to know that before they leave home.' };
test('Claude is given the earlier emails and the website, and saves the next one for approval', async () => {
  const w = world(), { key } = w.first(); w.clock.add(4 * DAY); const list = await w.call('followups_to_write', {}), b = list.businesses[0]; assert.deepEqual([b.id, b.email_number, b.previous_emails.length], [key, 2, 1]); assert.match(b.website_text, /Parking/); assert.deepEqual(b.pointers_they_have, ['Move the chair line up']); assert.match(list.rules, /Email 4/); assert.doesNotMatch(JSON.stringify(list), /@clinic/);
  assert.equal((await w.call('save_followup', { id: key, ...TWO })).error, undefined); const m = w.db.prepare('SELECT * FROM messages ORDER BY id DESC').get(); assert.deepEqual([m.kind, m.status, m.approved_by], ['followup1', 'draft', null]); assert.match(m.body, /\n\n1\. Put the parking[^]*\n\n3\. Name the lane[^]*three changes I noted[^]*\[schedule it here\]\(https:\/\/example\.com\/asha\)\.$/); assert.equal(readEmail(w.O, m.id).claude.insight, TWO.angle);
  assert.equal((await w.call('save_followup', { id: key, ...TWO, why: 'Again' })).error, undefined); assert.equal(approve(w.O, m.id, OWNER, { now: w.clock.t }).error, undefined);
});
test('follow-ups that nag, repeat, promise or guess are refused', async () => {
  const w = world(), { key } = w.first(); w.clock.add(4 * DAY); const bad = async (o, re) => { const r = await w.call('save_followup', { id: key, ...TWO, ...o }); assert.match(r.error || '', re, JSON.stringify(o).slice(0, 90)); }, put = (x) => ({ body: TWO.body + ' ' + x });
  await bad({ email_number: 3 }, /email 2/); await bad({ notes: [] }, /three pointers/); await bad({ notes: [SPOTS[0], SPOTS[1], { ...SPOTS[2], quote: 'sit in the chair' }] }, /already/); w.db.exec(`UPDATE analyses SET facts_json=replace(facts_json,'Open since','Clinic Video Tour. Open since')`); await bad({ notes: [SPOTS[0], SPOTS[1], { ...SPOTS[2], quote: 'Clinic Video Tour' }] }, /not seen/); await bad({ notes: [SPOTS[0], SPOTS[1], { ...SPOTS[2], quote: 'we have the best lasers' }] }, /quote/); await bad(put('Just following up.'), /marketing/); await bad(put('I have not heard back from you.'), /guilt/); await bad(put('Hello, you let children sit in the chair before any treatment.'), /already/);
  await bad(put('I can send a free audit.'), /nothing ready/); await bad(put('It costs 4999.'), /4999/); await bad(put('Is it far?'), /question/); await bad({ body: 'Hello,\n\nToo short.' }, /words/); await bad(put('I wrote down three things I would change.'), /app adds/); await bad({ angle: 'The chair first' }, /different/);
  assert.ok((await w.call('save_followup', { id: 'nobody', ...TWO })).error);
});
test('email 4 is a short goodbye that may end without a question', async () => {
  const w = world(), { key } = w.first(); for (const d of [4, 9]) { w.clock.add(d * DAY); w.sent(w.write(key).id); } w.clock.add(9 * DAY); const bye = { email_number: 4, angle: 'A polite close', why: 'Leaves the door open', body: 'Hello,\n\nI will stop here, since this may not be the right time. I hope the pointers are useful to you.' };
  assert.match((await w.call('save_followup', { id: key, ...bye, body: bye.body + ' And more.'.repeat(10) })).error, /words/); assert.equal((await w.call('save_followup', { id: key, ...bye })).error, undefined); assert.match(w.db.prepare('SELECT body b FROM messages ORDER BY id DESC').get().b, /If you need my help later, we can have a quick call\. You can \[schedule it here\]/);
});
