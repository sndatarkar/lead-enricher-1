import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { initOutreach } from '../outreach/db.mjs';
import { addDnc, isDnc, removeDnc } from '../outreach/dnc.mjs';
import { checkMailDomain, defaultResolver } from '../outreach/domains.mjs';
import { approve, undoApprove, canSend, pause, resume, recordBounce, settleUnsure } from '../outreach/queue.mjs';
import { makeWorker } from '../outreach/worker.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const OWNER = { id: 1, role: 'owner' }, ENG = { id: 2, role: 'gtm_engineer' };
const START = Date.parse('2026-12-21T10:30+05:30'); // Monday
const fail = (kind) => Object.assign(new Error(kind), { kind });

function world({ live = true } = {}) {
  const w = makeWorld({ now: START }); const { O, db, clock } = w;
  O.setSetting('sending', { live, liveSince: live ? START : null, testAddress: 'owner@me.in' });
  O.setSetting('identity', { senderName: 'Asha', legalName: 'Rajmudra Media', address: '1 Sample Road, Nagpur', signature: 'Asha' });
  const fresh = () => O.setSetting('inbox', { lastOkAt: clock.t }); fresh();
  const mailer = { domain: 'rajmudra.example', out: [], errors: [], inSent: new Set(),
    async send(m) { const e = mailer.errors.shift(); if (typeof e === 'function') await e(m); else if (e) throw e; mailer.out.push(m); mailer.inSent.add(m.messageId); },
    async findSent(id) { if (mailer.offline) throw new Error('offline'); return mailer.inSent.has(id); } };
  const resolver = { resolveMx: async () => [{ exchange: 'mx.host', priority: 1 }], resolve4: async () => [], resolve6: async () => [] };
  const worker = makeWorker({ O, mailer, resolver, now: clock.now, random: () => 0 });
  const add = (key, m = {}) => { const lead = w.q.getLead.get(key); return Number(db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status,due_at) VALUES (?,?,?,?,?,?,?)`).run(key, m.kind || 'first', m.to || lead.email, 'Hi', m.body || 'Body', m.status || 'draft', m.due_at ?? null).lastInsertRowid); };
  const msg = (id) => db.prepare('SELECT * FROM messages WHERE id=?').get(id);
  const lead = (key) => w.q.getLead.get(key);
  const status = (key, s) => db.prepare('UPDATE gmaps_leads SET outreach_status=? WHERE key=?').run(s, key);
  const ready = (over, m) => { const key = seedLead(w, over), id = add(key, m); assert.equal(approve(O, id, ENG, { now: clock.t }).error, undefined); return { key, id }; };
  const go = async (n = 1, gap = 10 * MIN) => { for (let i = 0; i < n; i++) { await worker.tick(); clock.add(gap); fresh(); } };
  // a real email sent in the past
  const past = (at, over = {}) => { const key = seedLead(w, { outreach_status: 'contacted' }); const id = add(key, { kind: over.kind }); db.prepare(`UPDATE messages SET status='sent', sent_at=?, test=?, bounced_at=? WHERE id=?`).run(at, over.test || 0, over.bounced ? at : null, id); return { key, id }; };
  return { ...w, mailer, resolver, worker, fresh, add, msg, lead, status, ready, go, past };
}

test('an approved email goes out with the footer and marks the lead contacted', async () => {
  const w = world(); const { key, id } = w.ready(); await w.go();
  const [m] = w.mailer.out; assert.equal(m.to, w.lead(key).email); assert.equal(m.fromName, 'Asha'); assert.match(m.text, /1 Sample Road[\s\S]*Reply STOP/); assert.match(m.html, /1 Sample Road[\s\S]*Reply STOP/); assert.equal(m.attachments.length, 2); assert.match(m.messageId, /^<[\w-]+@rajmudra\.example>$/);
  assert.deepEqual([w.msg(id).status, w.msg(id).test, w.lead(key).outreach_status, w.lead(key).contacted_at], ['sent', 0, 'contacted', START]);
});
test('a draft is never sent without approval', async () => {
  const w = world(); const key = seedLead(w); w.add(key); w.add(seedLead(w), { status: 'manual' }); const odd = w.add(seedLead(w), { status: 'approved' }); // approved by nobody
  await w.go(3); assert.equal(w.mailer.out.length, 0); assert.notEqual(w.msg(odd).status, 'sent');
});
test('approve records who and when; undo works until sending starts', async () => {
  const w = world(); const { id } = w.ready(); assert.deepEqual([w.msg(id).approved_by, w.msg(id).approved_at], [2, START]);
  assert.equal(undoApprove(w.O, id, ENG).error, undefined); assert.deepEqual([w.msg(id).status, w.msg(id).approved_by], ['draft', null]); await w.go(); assert.equal(w.mailer.out.length, 0);
  approve(w.O, id, ENG, { now: w.clock.t }); let late; w.mailer.errors.push(() => { late = undoApprove(w.O, id, ENG); }); await w.go(); assert.ok(late.error); assert.equal(w.msg(id).status, 'sent');
  assert.ok(approve(w.O, id, ENG).error); assert.ok(approve(w.O, 999, ENG).error); assert.ok(approve(w.O, w.add(seedLead(w)), null).error);
});
test('empty, junk and do-not-contact emails cannot be approved', () => {
  const w = world(); assert.ok(approve(w.O, w.add(seedLead(w), { body: ' ' }), ENG).error); assert.ok(approve(w.O, w.add(seedLead(w, { email: 'logo@2x.png' })), ENG).error); assert.ok(approve(w.O, w.add(seedLead(w), { kind: 'whatsapp' }), ENG).error);
  const k = seedLead(w); addDnc(w.O, { email: w.lead(k).email }); assert.ok(approve(w.O, w.add(k), ENG).error);
});
test('two leads sharing one address get one first email', async () => {
  const w = world(); w.ready({ email: 'agency@web.in' }); const b = w.ready({ email: 'Agency@Web.in' }); await w.go(3);
  assert.equal(w.mailer.out.length, 1); assert.deepEqual([w.msg(b.id).status, w.msg(b.id).error], ['cancelled', 'address already emailed']);
});
test('an address in the old send log gets no second first email', async () => {
  const w = world(); w.q.logSend.run({ key: 'old', email: 'OLD@clinic.in', subject: '', status: 'sent', error: '', ts: 1 }); w.q.logSend.run({ key: 'o2', email: 'dry@clinic.in', subject: '', status: 'dry_run', error: '', ts: 1 });
  const a = w.ready({ email: 'old@clinic.in' }), b = w.ready({ email: 'dry@clinic.in' }); await w.go(3); assert.equal(w.msg(a.id).status, 'cancelled'); assert.equal(w.msg(b.id).status, 'sent');
});
test('do-not-contact added after approval stops the email, by email or by phone', async () => {
  const w = world(); const a = w.ready(), b = w.ready({ phone: '919876543210' }); addDnc(w.O, { email: w.lead(a.key).email.toUpperCase() }); addDnc(w.O, { phone: '098765 43210' }); await w.go(3);
  assert.equal(w.mailer.out.length, 0); assert.deepEqual([w.msg(a.id).status, w.msg(b.id).status], ['cancelled', 'cancelled']);
});
test('only the owner can remove a do-not-contact entry; adding twice keeps one', () => {
  const w = world(); const id = addDnc(w.O, { email: 'A@b.in', userId: 2 }); assert.equal(addDnc(w.O, { email: 'a@B.in' }), id);
  assert.ok(removeDnc(w.O, id, ENG).error); assert.equal(isDnc(w.O, { email: 'a@b.in' }), true); removeDnc(w.O, id, OWNER); assert.equal(isDnc(w.O, { email: 'a@b.in' }), false);
  assert.throws(() => addDnc(w.O, { email: ' ', phone: '123' })); assert.equal(isDnc(w.O, { email: '', phone: '' }), false);
});
test('lead marked lost, won, contacted or removed after approval stops the email', async () => {
  const w = world(); const ids = ['lost', 'won', 'contacted', 'replied'].map(s => { const r = w.ready(); w.status(r.key, s); return r.id; }); const gone = w.ready(); w.db.prepare('DELETE FROM gmaps_leads WHERE key=?').run(gone.key); await w.go(6);
  assert.equal(w.mailer.out.length, 0); for (const id of [...ids, gone.id]) assert.equal(w.msg(id).status, 'cancelled');
});
test('a reply after approval stops the follow-up; an automatic reply does not', async () => {
  const w = world(); const mk = (label) => { const p = w.past(START - 5 * DAY); const id = w.add(p.key, { kind: 'followup1', due_at: START - 1 }); approve(w.O, id, ENG, { now: START }); w.db.prepare('INSERT INTO replies (lead_key,message_id,label) VALUES (?,?,?)').run(p.key, label, label); return id; };
  const a = mk('unsure'), b = mk('auto'); await w.go(3); assert.equal(w.msg(a).status, 'cancelled'); assert.equal(w.msg(b).status, 'sent');
});
test('a follow-up waits for its day and for the email before it', async () => {
  const w = world(); const p = w.past(START - DAY), id = w.add(p.key, { kind: 'followup1', due_at: START + 2 * HOUR }); approve(w.O, id, ENG); const early = w.add(seedLead(w), { kind: 'followup1', due_at: 1 }); approve(w.O, early, ENG);
  await w.go(); assert.equal(w.mailer.out.length, 0); w.clock.add(2 * HOUR); w.fresh(); await w.go(2); assert.equal(w.msg(id).status, 'sent'); assert.equal(w.msg(early).status, 'approved');
});
test('inbox check older than 15 minutes stops sending', async () => {
  const w = world(); const { id } = w.ready(); w.clock.add(15 * MIN + 1); await w.worker.tick(); assert.equal(w.msg(id).status, 'approved'); w.fresh(); await w.worker.tick(); assert.equal(w.msg(id).status, 'sent');
  const x = world(); const y = x.ready(); x.O.setSetting('inbox', null); await x.worker.tick(); assert.equal(x.msg(y.id).status, 'approved');
});
test('nothing goes out outside sending hours or without sender details', async () => {
  const w = world(); const { id } = w.ready(); w.clock.t = Date.parse('2026-12-21T18:00+05:30'); w.fresh(); await w.worker.tick(); assert.equal(w.msg(id).status, 'approved');
  const x = world(); const y = x.ready(); x.O.setSetting('identity', { senderName: 'Asha', legalName: 'R', address: ' ' }); await x.worker.tick(); assert.equal(x.msg(y.id).status, 'approved');
});
test('at most 10 an hour, with a gap between emails', async () => {
  const w = world(); for (let i = 0; i < 15; i++) w.ready(); await w.worker.tick(); await w.worker.tick(); assert.equal(w.mailer.out.length, 1);
  await w.go(30, 2 * MIN); assert.equal(w.mailer.out.length, 10);
});
test('the gap survives a restart', async () => {
  const w = world(); w.ready(); w.ready(); await w.worker.tick(); await makeWorker({ O: w.O, mailer: w.mailer, resolver: w.resolver, now: w.clock.now, random: () => 0 }).tick(); assert.equal(w.mailer.out.length, 1);
});
test('daily cap counts firsts and follow-ups together, follow-ups first', async () => {
  const w = world(); for (let i = 0; i < 18; i++) w.past(START - 3 * MIN * 60 / 60 - i); w.db.prepare('UPDATE messages SET sent_at=?').run(START - 9.5 * HOUR); // earlier the same India day
  const first = w.ready(); const fu = [0, 1].map(() => { const p = w.past(START - 5 * DAY); w.db.prepare('UPDATE messages SET test=0 WHERE id=?').run(p.id); const id = w.add(p.key, { kind: 'followup1', due_at: 1 }); approve(w.O, id, ENG); return id; });
  await w.go(5); assert.deepEqual(fu.map(id => w.msg(id).status), ['sent', 'sent']); assert.equal(w.msg(first.id).status, 'approved'); assert.match(canSend(w.O, w.msg(first.id), { now: w.clock.t }).reason, /daily limit/);
});
test('ramp counts days with real sends, not calendar days', async () => {
  const w = world(); w.O.setSetting('sending', { live: true, liveSince: START - 60 * DAY }); for (const d of [21, 14, 7]) w.past(START - d * DAY); w.past(START - 3 * DAY, { test: 1 }); w.past(START - 2 * DAY, { kind: 'reply' });
  for (let i = 0; i < 39; i++) w.past(START - 9 * HOUR); const a = w.ready(), b = w.ready(); await w.go(3); assert.equal(w.msg(a.id).status, 'sent'); assert.equal(w.msg(b.id).status, 'approved'); // 40 a day
});
test('replies ignore hours and cap but not do-not-contact, lost or pause', async () => {
  const w = world(); for (let i = 0; i < 25; i++) w.past(START - HOUR / 2); w.clock.t = Date.parse('2026-12-20T22:00+05:30'); w.fresh(); // Sunday night
  const r = (s) => { const k = seedLead(w, { outreach_status: s }); const id = w.add(k, { kind: 'reply' }); approve(w.O, id, ENG); return { k, id }; };
  const a = r('replied'), won = r('won'), b = r('replied'), c = r('replied'); addDnc(w.O, { email: w.lead(b.k).email }); w.status(c.k, 'lost'); await w.go(4, 1);
  assert.deepEqual([a, won, b, c].map(x => w.msg(x.id).status), ['sent', 'sent', 'cancelled', 'cancelled']); assert.equal(w.lead(a.k).outreach_status, 'replied');
  const d = r('replied'); pause(w.O, { userId: 2 }); await w.go(); assert.equal(w.msg(d.id).status, 'approved');
});
test('test mode sends to the owner and leaves status, ramp and address unused', async () => {
  const w = world({ live: false }); w.clock.t = Date.parse('2026-12-20T22:00+05:30'); w.fresh(); const { key, id } = w.ready(); await w.go();
  assert.equal(w.mailer.out[0].to, 'owner@me.in'); assert.match(w.mailer.out[0].subject, /^\[Test\] /); assert.deepEqual([w.msg(id).status, w.msg(id).test, w.lead(key).outreach_status, w.lead(key).contacted_at], ['sent', 1, 'new', null]);
  w.O.setSetting('sending', { live: true, liveSince: START }); w.clock.t = START; w.fresh(); const real = w.add(key); approve(w.O, real, ENG); await w.go(); assert.equal(w.msg(real).status, 'sent'); assert.equal(w.mailer.out[1].to, w.lead(key).email);
});
test('test mode without a usable owner address sends nothing', async () => {
  const w = world({ live: false }); w.O.setSetting('sending', {}); const { id } = w.ready(); await w.go(); assert.equal(w.mailer.out.length, 0); assert.equal(w.msg(id).status, 'approved');
});
test('temporary error retries after 5, 30, 120 minutes, then fails', async () => {
  const w = world(); const { id } = w.ready(); w.mailer.errors = [1, 2, 3, 4].map(() => fail('temporary')); let tries = () => 4 - w.mailer.errors.length;
  await w.worker.tick(); for (const [i, m] of [5, 30, 120].entries()) { w.clock.add(m * MIN - 1); w.fresh(); await w.worker.tick(); assert.equal(tries(), i + 1); w.clock.add(1); w.fresh(); await w.worker.tick(); assert.equal(tries(), i + 2); }
  assert.equal(w.msg(id).status, 'failed'); assert.equal(w.mailer.out.length, 0);
});
test('auth error pauses all sending and keeps the email approved', async () => {
  const w = world(); const { id } = w.ready(); w.ready(); w.mailer.errors.push(fail('auth')); await w.go(3); assert.equal(w.mailer.out.length, 0); assert.equal(w.msg(id).status, 'approved'); assert.match(w.O.getSetting('sending').pausedReason, /sign in/i);
  assert.ok(resume(w.O, ENG, w.clock.t).error); resume(w.O, OWNER, w.clock.t); await w.go(3); assert.equal(w.mailer.out.length, 2);
});
test('a refused address fails, goes on do-not-contact and counts as a bounce', async () => {
  const w = world(); const { id, key } = w.ready(); w.mailer.errors.push(fail('rejected')); await w.go(); assert.equal(w.msg(id).status, 'failed'); assert.ok(w.msg(id).bounced_at); assert.equal(isDnc(w.O, { email: w.lead(key).email }), true); assert.equal(w.lead(key).outreach_status, 'new');
});
test('five bounces in the last 50 sends pauses sending; after the owner resumes, counting starts again', async () => {
  const w = world(); const sent = Array.from({ length: 10 }, (_, i) => w.past(START - HOUR * 5 - i)); for (const s of sent.slice(0, 4)) recordBounce(w.O, s.id, { now: w.clock.t }); assert.ok(!w.O.getSetting('sending').paused);
  recordBounce(w.O, sent[4].id, { now: w.clock.t }); assert.equal(w.O.getSetting('sending').paused, true); resume(w.O, OWNER, w.clock.t); recordBounce(w.O, sent[5].id, { now: w.clock.t }); assert.equal(w.O.getSetting('sending').paused, false);
});
test('a soft bounce does not block the address', () => { const w = world(); const s = w.past(START - DAY); recordBounce(w.O, s.id, { now: START, hard: false }); assert.equal(isDnc(w.O, { email: w.lead(s.key).email }), false); });
test('crash while sending: found in Sent -> sent; not found -> unsure, never resent', async () => {
  const w = world(); const mk = (mid) => { const r = w.ready(); w.db.prepare(`UPDATE messages SET status='sending', message_id=?, sent_at=? WHERE id=?`).run(mid, START, r.id); return r; }; const a = mk('<a@x>'), b = mk('<b@x>'); w.mailer.inSent.add('<a@x>');
  w.mailer.offline = true; await w.worker.recover(); assert.equal(w.msg(b.id).status, 'sending'); w.mailer.offline = false; await w.go(3);
  assert.deepEqual([w.msg(a.id).status, w.lead(a.key).outreach_status, w.msg(b.id).status], ['sent', 'contacted', 'unsure']); assert.equal(w.mailer.out.length, 0);
});
test('a lost connection mid-send is checked, not resent', async () => {
  const w = world(); const { id } = w.ready(); w.mailer.errors.push(new Error('socket closed')); await w.go(4); assert.equal(w.msg(id).status, 'unsure'); assert.equal(w.mailer.out.length, 0);
});
test('a person settles an unsure email', () => {
  const w = world(); const mk = () => { const r = w.ready(); w.db.prepare(`UPDATE messages SET status='unsure', sent_at=? WHERE id=?`).run(START, r.id); return r; }; const a = mk(), b = mk();
  settleUnsure(w.O, a.id, ENG, true); settleUnsure(w.O, b.id, ENG, false); assert.deepEqual([w.msg(a.id).status, w.lead(a.key).outreach_status, w.msg(b.id).status, w.msg(b.id).approved_by], ['sent', 'contacted', 'draft', null]); assert.ok(settleUnsure(w.O, a.id, ENG, false).error);
});
test('do-not-contact added while the domain is being checked still stops the email', async () => {
  const w = world(); const { id, key } = w.ready(); w.resolver.resolveMx = async () => { addDnc(w.O, { email: w.lead(key).email }); return [{ exchange: 'mx', priority: 1 }]; }; await w.go(); assert.equal(w.mailer.out.length, 0); assert.equal(w.msg(id).status, 'cancelled');
});
test('two ticks at once send one email', async () => { const w = world(); w.ready(); w.ready(); await Promise.all([w.worker.tick(), w.worker.tick()]); assert.equal(w.mailer.out.length, 1); });
test('a waiting email does not hold up the others', async () => { const w = world(); const wait = w.past(START - DAY); const f = w.add(wait.key, { kind: 'followup1', due_at: START + DAY }); approve(w.O, f, ENG); const b = w.ready(); await w.go(); assert.equal(w.msg(b.id).status, 'sent'); });

const code = (c) => Object.assign(new Error(c), { code: c });
test('a domain with no mail server is refused; a DNS failure waits instead', async () => {
  const w = world(); const r = (mx, a) => ({ resolveMx: async () => { if (mx instanceof Error) throw mx; return mx; }, resolve4: async () => { if (a instanceof Error) throw a; return a; }, resolve6: async () => { throw code('ENODATA'); } }); let n = 0;
  const ask = (res) => checkMailDomain(w.O, `a@d${++n}.in`, { resolver: res, now: START });
  assert.equal(await ask(r([{ exchange: 'mx.d.in', priority: 5 }])), 'yes'); assert.equal(await ask(r([{ exchange: '', priority: 0 }], ['1.2.3.4'])), 'no'); assert.equal(await ask(r(code('ENODATA'), ['1.2.3.4']))
    , 'yes'); assert.equal(await ask(r(code('ENOTFOUND'), code('ENOTFOUND'))), 'no'); assert.equal(await ask(r(code('ETIMEOUT'), ['1.2.3.4'])), 'unknown'); assert.equal(await ask(r(code('ENODATA'), code('ESERVFAIL'))), 'unknown');
});
test('when Windows hides the DNS server, a public one is asked', () => { assert.deepEqual(defaultResolver(['127.0.0.1']).getServers(), ['8.8.8.8', '8.8.4.4']); assert.deepEqual(defaultResolver(['192.168.1.1']).getServers(), ['192.168.1.1']); });
test('domain answers are remembered for 30 days; failures are not', async () => {
  const w = world(); let calls = 0, mx = code('ETIMEOUT'); const resolver = { resolveMx: async () => { calls++; if (mx instanceof Error) throw mx; return mx; } }; const ask = (now) => checkMailDomain(w.O, 'x@Clinic.in', { resolver, now });
  await ask(START); mx = [{ exchange: 'm', priority: 1 }]; await ask(START); await ask(START + 29 * DAY); assert.equal(calls, 2); await ask(START + 31 * DAY); assert.equal(calls, 3);
});
test('a dead domain cancels the email; an unanswered check retries later', async () => {
  const w = world(); const { id } = w.ready({ email: 'a@dead.in' }); w.resolver.resolveMx = async () => { throw code('ETIMEOUT'); }; await w.go(); assert.equal(w.msg(id).status, 'approved'); let asked = 0;
  w.resolver.resolveMx = async () => { asked++; throw code('ENOTFOUND'); }; w.resolver.resolve4 = w.resolver.resolve6 = async () => { throw code('ENOTFOUND'); }; await w.go(); assert.equal(asked, 0); w.clock.add(30 * MIN); w.fresh(); await w.go(); assert.equal(w.msg(id).status, 'cancelled');
});
test('databases made by the last version gain the new column', () => {
  const w = makeWorld(); w.db.exec('ALTER TABLE messages DROP COLUMN bounced_at'); initOutreach(w.db); assert.ok(w.db.prepare('PRAGMA table_info(messages)').all().some(c => c.name === 'bounced_at'));
});
test('a refused test address never blocks the business it was about', async () => {
  const w = world({ live: false }); const { id, key } = w.ready(); w.mailer.errors.push(fail('rejected')); await w.go(); assert.equal(w.msg(id).status, 'failed'); assert.equal(w.msg(id).bounced_at, null); assert.equal(isDnc(w.O, { email: w.lead(key).email }), false);
});
test('a wrong password does not use up the tries', async () => { const w = world(); const { id } = w.ready(); w.mailer.errors.push(fail('auth')); await w.go(); assert.equal(w.msg(id).attempts, 0); });
test('an inbox check stamped in the future is not trusted', async () => { const w = world(); const { id } = w.ready(); w.O.setSetting('inbox', { lastOkAt: START + DAY }); await w.worker.tick(); assert.equal(w.msg(id).status, 'approved'); });
