import { test } from 'node:test';
import assert from 'node:assert';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { initOutreach } from '../outreach/db.mjs';

const addMessage = (db, m) => Number(db.prepare(`INSERT INTO messages (lead_key,kind,to_email,status,test) VALUES (@lead_key,@kind,@to_email,@status,@test)`)
  .run({ lead_key: 'x', kind: 'first', to_email: 'a@clinic.in', status: 'approved', test: 0, ...m }).lastInsertRowid);
const setStatus = (db, id, s) => db.prepare('UPDATE messages SET status=? WHERE id=?').run(s, id);

test('initOutreach is safe to run twice and keeps data', () => {
  const w = makeWorld(); const key = seedLead(w);
  w.O.setSetting('hours', { start: 10 });
  const again = initOutreach(w.db);
  assert.deepEqual(again.getSetting('hours'), { start: 10 });
  assert.equal(w.q.getLead.get(key).name, 'Sample Clinic');
});
test('a setting that was never saved gives the fallback; a saved false is kept', () => {
  const { O } = makeWorld();
  assert.equal(O.getSetting('live', true), true);
  O.setSetting('live', false);
  assert.equal(O.getSetting('live', true), false);
});
test('only one first email per address can be sending or sent', () => {
  const { db } = makeWorld();
  const a = addMessage(db), b = addMessage(db, { lead_key: 'y' });
  setStatus(db, a, 'sending');
  assert.throws(() => setStatus(db, b, 'sending'), /UNIQUE/);
  setStatus(db, a, 'sent');
  assert.throws(() => setStatus(db, b, 'sending'), /UNIQUE/);
});
test('the one-email rule ignores capital letters', () => {
  const { db } = makeWorld();
  setStatus(db, addMessage(db), 'sent');
  assert.throws(() => setStatus(db, addMessage(db, { to_email: 'A@Clinic.in' }), 'sending'), /UNIQUE/);
});
test('test-mode sends and follow-ups do not use up the address', () => {
  const { db } = makeWorld();
  setStatus(db, addMessage(db, { test: 1 }), 'sent');
  setStatus(db, addMessage(db), 'sent');
  setStatus(db, addMessage(db, { kind: 'followup1' }), 'sent');
  assert.equal(db.prepare(`SELECT COUNT(*) n FROM messages WHERE status='sent'`).get().n, 3);
});
test('unknown message kinds and statuses are refused', () => {
  const { db } = makeWorld();
  assert.throws(() => addMessage(db, { kind: 'blast' }), /CHECK/);
  assert.throws(() => addMessage(db, { status: 'whatever' }), /CHECK/);
});
test('the activity log records who, what and when', () => {
  const { O, db, clock } = makeWorld();
  O.log({ userId: 4, action: 'approve', leadKey: 'k', detail: { id: 9 } });
  const r = db.prepare('SELECT * FROM activity').get();
  assert.deepEqual([r.user_id, r.action, r.lead_key, JSON.parse(r.detail_json), r.ts], [4, 'approve', 'k', { id: 9 }, clock.t]);
});
