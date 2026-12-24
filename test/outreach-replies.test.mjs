import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { processIncoming } from '../outreach/inbox.mjs';
import { isDnc } from '../outreach/dnc.mjs';
import { canSend, undoApprove } from '../outreach/queue.mjs';
import { labelReply, listReplies, openReplies, readThread, results, sendReply } from '../outreach/replies.mjs';

const OWNER = { id: 1, role: 'owner' }, NOTES = ['Move the line up', 'Say since when', 'Add it to Google'].map(note => ({ note, quote: 'x' }));
function world({ live = true } = {}) {
  const w = makeWorld(), { db, O } = w; let n = 0;
  O.setSetting('sending', { live, testAddress: 'owner@me.in' }); O.setSetting('identity', { senderName: 'Asha', legalName: 'Sample Media', address: '1 Sample Road' }); O.setSetting('inbox', { lastOkAt: w.clock.t });
  db.prepare(`INSERT INTO mail_domains VALUES ('clinic.in','yes',?)`).run(w.clock.t);
  // an email that already went out, written by Claude with one of the two endings
  const sent = (o = {}) => {
    const key = seedLead(w, { outreach_status: o.test ? 'new' : 'contacted' }), to = w.q.getLead.get(key).email;
    const a = o.ending ? Number(db.prepare(`INSERT INTO analyses (lead_key,facts_json,status) VALUES (?,?,'claude')`).run(key, JSON.stringify({ ending: o.ending, notes: NOTES })).lastInsertRowid) : null;
    db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status,test,message_id,sent_at,analysis_id) VALUES (?,'first',?,'Your large screen','Hello from us','sent',?,?,?,?)`).run(key, to, o.test || 0, `<out${++n}@x>`, w.clock.t, a);
    return { key, to, mid: `<out${n}@x>` };
  };
  const take = (s, text, o = {}) => { w.clock.add(1000); processIncoming(O, { messageId: `<in${++n}@y>`, ids: [s.mid], from: s.to, subject: 'Re: Your large screen', text, receivedAt: w.clock.t, ...o }, { now: w.clock.t, self: 'me@x.in' }); return db.prepare('SELECT * FROM replies ORDER BY id DESC').get().id; };
  const lead = (s) => w.q.getLead.get(s.key), last = () => db.prepare('SELECT * FROM messages ORDER BY id DESC').get(), rep = (id) => db.prepare('SELECT * FROM replies WHERE id=?').get(id);
  return { ...w, sent, take, lead, last, rep };
}

test('replies from people wait for an answer; automatic ones and opt-outs do not', () => {
  const w = world(), a = w.sent(), yes = w.take(a, 'Yes please'); w.take(w.sent(), 'Out of office', { auto: true }); w.take(w.sent(), 'Stop');
  assert.deepEqual(listReplies(w.O, 'open').rows.map(r => r.id), [yes]); assert.equal(openReplies(w.O), 1); assert.equal(listReplies(w.O, 'done').rows.length, 2); assert.equal(listReplies(w.O, 'nope'), null);
});
test('a thread shows both sides in order, and the notes that were offered', () => {
  const w = world(), a = w.sent({ ending: 'offer_notes' }), id = w.take(a, 'Yes, send them'); const t = readThread(w.O, id);
  assert.deepEqual(t.items.map(i => [i.from, i.body]), [['us', 'Hello from us'], ['them', 'Yes, send them']]); assert.deepEqual([t.notes, t.ending, t.lead.key], [NOTES.map(n => n.note), 'offer_notes', a.key]); assert.equal(readThread(w.O, 999), null);
  assert.equal(t.booking, ''); w.O.setSetting('booking', 'https://calls.example.in/asha'); assert.equal(readThread(w.O, id).booking, 'https://calls.example.in/asha');
  assert.equal(t.invite, ''); w.db.exec(`UPDATE analyses SET facts_json=json_set(facts_json,'$.invite','To see it, [schedule it here].')`); assert.equal(readThread(w.O, id).invite, 'To see it, [schedule it here].');
});
test('an answer goes to the person who wrote, in the same conversation, and closes the reply', () => {
  const w = world(), a = w.sent(), id = w.take(a, 'Yes', { from: 'reception@clinic.in' }); assert.equal(sendReply(w.O, id, 'Here they are.', OWNER, w.clock.t).error, undefined);
  const m = w.last(); assert.deepEqual([m.kind, m.status, m.to_email, m.subject, m.in_reply_to, m.approved_by], ['reply', 'approved', 'reception@clinic.in', 'Re: Your large screen', w.rep(id).message_id, 1]);
  assert.equal(canSend(w.O, m, { now: w.clock.t }).ok, true); assert.equal(openReplies(w.O), 0);
  assert.equal(w.take(a, 'Thanks, how much?') > id, true); assert.equal(openReplies(w.O), 1); // they wrote again
});
test('an empty, unfinished or doubled answer is refused, and none goes to someone who opted out', () => {
  const w = world(), a = w.sent(), id = w.take(a, 'Yes'); for (const x of ['  ', 'Hello [name]', 'x'.repeat(10_001)]) assert.ok(sendReply(w.O, id, x, OWNER, w.clock.t).error); assert.ok(sendReply(w.O, 999, 'Hi', OWNER, w.clock.t).error);
  assert.equal(w.last().kind, 'first'); assert.equal(sendReply(w.O, id, 'One', OWNER, w.clock.t).error, undefined); assert.ok(sendReply(w.O, id, 'Two', OWNER, w.clock.t).error); // the first is still leaving
  const b = w.sent(), stop = w.take(b, 'Stop'); assert.ok(sendReply(w.O, stop, 'But why', OWNER, w.clock.t).error); assert.equal(w.db.prepare(`SELECT COUNT(*) n FROM messages WHERE kind='reply'`).get().n, 1);
});
test('a link inside a sentence is not taken for an unfinished gap', () => {
  const w = world(), id = w.take(w.sent(), 'Yes'); assert.ok(sendReply(w.O, id, 'See [this], or [schedule it here](https://calls.example.in/a).', OWNER, w.clock.t).error); assert.equal(sendReply(w.O, id, 'Or [schedule it here](https://calls.example.in/a).', OWNER, w.clock.t).error, undefined);
});
test('an answer can be taken back and changed before it leaves', () => {
  const w = world(), a = w.sent(), id = w.take(a, 'Yes'); sendReply(w.O, id, 'One', OWNER, w.clock.t); undoApprove(w.O, w.last().id, OWNER); assert.equal(openReplies(w.O), 1);
  assert.equal(readThread(w.O, id).draft, 'One'); assert.equal(sendReply(w.O, id, 'Better', OWNER, w.clock.t).error, undefined); assert.deepEqual([w.last().body, w.last().status], ['Better', 'approved']); assert.equal(w.db.prepare(`SELECT COUNT(*) n FROM messages WHERE kind='reply'`).get().n, 1);
});
test('labels move the lead; "stop" blocks the business for good', () => {
  const w = world(), go = (label) => { const a = w.sent(), id = w.take(a, 'Hm'); assert.equal(labelReply(w.O, id, label, OWNER, w.clock.t).error, undefined); return { a, id, st: w.lead(a).outreach_status, done: !!w.rep(id).handled_at }; };
  assert.deepEqual([go('interested')].map(x => [x.st, x.done]), [['interested', false]]); // still wants an answer
  assert.deepEqual([go('later'), go('no')].map(x => [x.st, x.done]), [['replied', true], ['lost', true]]);
  const s = go('stop'); assert.ok(isDnc(w.O, { email: s.a.to })); assert.equal(s.done, true); assert.equal(go('done').st, 'replied');
  assert.ok(labelReply(w.O, 999, 'no', OWNER).error); const a = w.sent(), id = w.take(a, 'Hm'); assert.ok(labelReply(w.O, id, 'maybe', OWNER).error);
  sendReply(w.O, id, 'Fine, thank you', OWNER, w.clock.t); assert.match(labelReply(w.O, id, 'no', OWNER).error, /leaving/); assert.equal(w.lead(a).outreach_status, 'replied'); // it would cancel the goodbye
});
test('answering a test never touches the real business', () => {
  const w = world({ live: false }), a = w.sent({ test: 1 }), id = w.take(a, 'Yes', { from: 'owner@me.in' }); assert.equal(listReplies(w.O, 'open').rows[0].test, 1);
  labelReply(w.O, id, 'interested', OWNER, w.clock.t); assert.equal(w.lead(a).outreach_status, 'new'); labelReply(w.O, id, 'stop', OWNER, w.clock.t); assert.equal(isDnc(w.O, { email: a.to }), false); assert.equal(isDnc(w.O, { email: 'owner@me.in' }), false);
});
test('results count people, not messages, and leave out tests and automatic replies', () => {
  const w = world(), a = w.sent({ ending: 'offer_notes' }), b = w.sent({ ending: 'offer_notes' }), c = w.sent({ ending: 'question' }); w.sent({ ending: 'question' }); w.sent(); const t = w.sent({ test: 1, ending: 'question' });
  labelReply(w.O, w.take(a, 'Yes'), 'interested', OWNER, w.clock.t); w.take(a, 'And more'); w.take(b, 'stop'); w.take(c, 'Away', { auto: true }); w.take(t, 'Yes', { from: 'owner@me.in' });
  const r = results(w.O); assert.deepEqual(r.rows, [{ ending: 'three_pointers', sent: 0, replied: 0, interested: 0, stopped: 0 }, { ending: 'offer_notes', sent: 2, replied: 1, interested: 1, stopped: 1 }, { ending: 'question', sent: 2, replied: 0, interested: 0, stopped: 0 }, { ending: 'other', sent: 1, replied: 0, interested: 0, stopped: 0 }]);
  assert.equal(r.tests, 1); assert.equal(r.enough, false);
});
