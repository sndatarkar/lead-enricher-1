import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { checklist, goLive, goTest } from '../outreach/golive.mjs';
import { approve, sendingState, todaysCap } from '../outreach/queue.mjs';
import { openDraft } from '../outreach/drafts.mjs';
import { sendReply } from '../outreach/replies.mjs';
import { makeWorker } from '../outreach/worker.mjs';

const OWNER = { id: 1, role: 'owner' }, ENG = { id: 2, role: 'gtm_engineer' }, DAY = 86400_000, YES = { understood: true, rules: true };
const good = () => Object.fromEntries(['smtp', 'imap', 'spf', 'dkim', 'dmarc'].map(k => [k, { ok: true, detail: 'fine' }]));
function world() {
  const w = makeWorld({ now: Date.parse('2026-12-21T10:30+05:30') }), { db, O, clock } = w;
  O.setSetting('identity', { senderName: 'Asha', legalName: 'Sample Media', address: '1 Sample Road' }); O.setSetting('sending', { testAddress: 'owner@me.in' }); O.setSetting('inbox', { lastOkAt: clock.t });
  db.prepare(`INSERT INTO mail_domains VALUES ('clinic.in','yes',?)`).run(clock.t);
  const add = (o = {}) => { const key = seedLead(w), m = { lead_key: key, kind: 'first', to_email: w.q.getLead.get(key).email, subject: 'Hi there', body: 'Body', status: 'draft', ...o }; return Number(db.prepare(`INSERT INTO messages (${Object.keys(m)}) VALUES (${Object.keys(m).map(() => '?')})`).run(...Object.values(m)).lastInsertRowid); };
  const tried = add({ status: 'sent', test: 1, sent_at: clock.t, message_id: '<t@x>' });
  const mailer = { domain: 'x.example', out: [], checks: good(), async check() { return mailer.checks; }, async send(m) { mailer.out.push(m); }, async findSent() { return true; } };
  const go = (o = YES, who = OWNER) => goLive(O, who, o, { mailer, now: clock.now }), msg = (id) => db.prepare('SELECT * FROM messages WHERE id=?').get(id);
  return { ...w, add, tried, mailer, go, msg, live: () => sendingState(O).live };
}

test('real sending needs the owner, both ticks and a clean checklist', async () => {
  const w = world(); assert.ok((await w.go(YES, ENG)).error); for (const o of [{}, { understood: true }, { rules: true }, { understood: 'yes', rules: 1 }]) assert.ok((await w.go(o)).error, JSON.stringify(o)); assert.equal(w.live(), false);
  assert.equal((await w.go()).error, undefined); assert.equal(w.live(), true); assert.match(w.db.prepare(`SELECT action FROM activity ORDER BY id DESC`).get().action, /real sending on/); assert.ok((await w.go()).error); // already on
});
test('anything missing keeps test mode on, and the list says what', async () => {
  const breaks = { spf: (w) => { w.mailer.checks.spf = { ok: false, detail: 'none' }; }, address: (w) => w.O.setSetting('identity', { senderName: 'Asha', legalName: 'X', address: ' ' }), stale: (w) => w.O.setSetting('inbox', { lastOkAt: w.clock.t - 20 * 60_000 }),
    inbox: (w) => w.O.setSetting('inbox', { lastOkAt: w.clock.t, error: 'no' }), paused: (w) => w.O.setSetting('sending', { testAddress: 'owner@me.in', paused: true }), untried: (w) => w.db.exec('DELETE FROM messages') };
  for (const [name, f] of Object.entries(breaks)) { const w = world(); f(w); const r = await w.go(); assert.ok(r.error, name); assert.equal(r.items.filter(i => !i.ok).length, 1, name); assert.equal(w.live(), false, name); }
  const w = world(); assert.ok((await checklist(w.O, { mailer: w.mailer, now: w.clock.now })).every(i => i.ok));
});
test('emails approved as tests never go to a business when the switch is turned, and the other way round', async () => {
  const w = world(), id = w.add(); approve(w.O, id, OWNER, { now: w.clock.t }); const r = await w.go(); assert.deepEqual([r.returned, w.msg(id).status, w.msg(id).approved_by], [1, 'draft', null]);
  const resolver = { resolveMx: async () => [{ exchange: 'm', priority: 1 }] }, worker = makeWorker({ O: w.O, mailer: w.mailer, resolver, now: w.clock.now, random: () => 0 }); await worker.tick(); assert.equal(w.mailer.out.length, 0);
  approve(w.O, id, OWNER, { now: w.clock.t }); await worker.tick(); assert.deepEqual([w.mailer.out[0].to, w.mailer.out[0].subject], [w.msg(id).to_email, 'Hi there']); // a new approval does go to the business
  const two = w.add(); approve(w.O, two, OWNER, { now: w.clock.t }); assert.ok(goTest(w.O, ENG, w.clock.t).error); assert.equal(goTest(w.O, OWNER, w.clock.t).returned, 1); assert.deepEqual([w.live(), w.msg(two).status], [false, 'draft']); assert.ok(goTest(w.O, OWNER, w.clock.t).error);
});
test('the switch waits while an email is leaving', async () => {
  const w = world(), id = w.add({ status: 'sending', approved_by: 1, sent_at: 1, test: 1, message_id: '<s@x>' }); assert.match((await w.go()).error, /leaving/); assert.equal(w.live(), false);
  w.db.prepare(`UPDATE messages SET status='sent' WHERE id=?`).run(id); await w.go(); w.db.prepare(`UPDATE messages SET status='sending' WHERE id=?`).run(id); assert.match(goTest(w.O, OWNER, w.clock.t).error, /leaving/);
});
test('the daily limit starts again at 20 each time real sending is turned on', async () => {
  const w = world(); for (let d = 1; d < 5; d++) w.add({ status: 'sent', test: 0, sent_at: w.clock.t - d * DAY, message_id: `<d${d}@x>` }); await w.go(); assert.equal(todaysCap(w.O, w.clock.t), 20);
});
test('a real person is not answered in test mode, and a test is not answered for real', async () => {
  const w = world(), reply = (test) => Number(w.db.prepare(`INSERT INTO replies (lead_key,message_id,from_email,subject,body,received_at,label,test) VALUES (?,?,'a@clinic.in','Re: Hi','Yes',1,'unsure',?)`).run(w.msg(w.tried).lead_key, `<r${test}@y>`, test).lastInsertRowid), t = reply(1), real = reply(0);
  assert.match(sendReply(w.O, real, 'Hello', OWNER, w.clock.t).error, /real/); await w.go(); assert.match(sendReply(w.O, t, 'Hello', OWNER, w.clock.t).error, /test/); assert.equal(sendReply(w.O, real, 'Hello', OWNER, w.clock.t).error, undefined);
});
test('a business tried in a test keeps its words, its notes and its ending when written to for real', () => {
  const w = world(), a = Number(w.db.prepare(`INSERT INTO analyses (lead_key,facts_json,status) VALUES (?,'{"ending":"offer_notes"}','claude')`).run(w.msg(w.tried).lead_key).lastInsertRowid); w.db.prepare('UPDATE messages SET analysis_id=? WHERE id=?').run(a, w.tried);
  const { id } = openDraft(w.O, w.msg(w.tried).lead_key, OWNER); assert.notEqual(id, w.tried); assert.deepEqual([w.msg(id).body, w.msg(id).analysis_id], ['Body', a]);
});
