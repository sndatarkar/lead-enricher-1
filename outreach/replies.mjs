// outreach/replies.mjs — reading and answering replies, and counting which emails get them.
import { addDnc } from './dnc.mjs';
import { approve, sendingState } from './queue.mjs';

const LIMIT = 100, ENOUGH = 100; // emails of each kind before the counts mean much
// automatic replies and opt-outs need no answer
const OPEN = `r.handled_at IS NULL AND r.label NOT IN ('auto','stop')`;
const TABS = { open: OPEN, done: `NOT (${OPEN})` };
const LABELS = ['interested', 'later', 'no', 'stop', 'done'];

const reply = (O, id) => O.db.prepare('SELECT * FROM replies WHERE id=?').get(Number(id) || 0);
const GONE = { error: "Can't find that reply." };
export const openReplies = (O) => O.db.prepare(`SELECT COUNT(*) n FROM replies r WHERE ${OPEN}`).get().n;

export function listReplies(O, tab) {
  if (!Object.hasOwn(TABS, tab)) return null;
  const rows = O.db.prepare(`SELECT r.id, r.lead_key, r.from_email, r.subject, substr(r.body,1,140) AS start, r.received_at, r.label, r.test, l.name, l.outreach_status
    FROM replies r LEFT JOIN gmaps_leads l ON l.key=r.lead_key WHERE ${TABS[tab]} ORDER BY r.received_at ${tab === 'open' ? 'ASC' : 'DESC'}, r.id LIMIT ${LIMIT}`).all();
  return { rows, open: openReplies(O) };
}

// Everything said between us and one business. Test conversations are kept apart from real ones.
export function readThread(O, id) {
  const r = reply(O, id); if (!r) return null;
  const ours = O.db.prepare(`SELECT * FROM messages WHERE lead_key=? AND test=? AND kind<>'whatsapp' AND (sent_at IS NOT NULL OR (kind='reply' AND status IN ('approved','failed','cancelled')))`).all(r.lead_key, r.test);
  // an answer has no test mark until it is sent, so find those still here by the reply they belong to
  const queued = O.db.prepare(`SELECT m.* FROM messages m JOIN replies x ON x.message_id=m.in_reply_to WHERE m.lead_key=? AND m.kind='reply' AND m.sent_at IS NULL AND x.test=?`).all(r.lead_key, r.test);
  const all = new Map([...ours.filter(m => m.sent_at), ...queued].map(m => [m.id, m]));
  const items = [
    ...[...all.values()].filter(m => m.status !== 'draft').map(m => ({ from: 'us', id: m.id, at: m.sent_at || m.approved_at, subject: m.subject, body: m.body, status: m.status, error: m.error })),
    ...O.db.prepare('SELECT * FROM replies WHERE lead_key=? AND test=?').all(r.lead_key, r.test).map(x => ({ from: 'them', id: x.id, at: x.received_at, subject: x.subject, body: x.body, email: x.from_email, label: x.label })),
  ].sort((a, b) => a.at - b.at || a.id - b.id);
  const facts = JSON.parse(O.db.prepare(`SELECT a.facts_json f FROM messages m JOIN analyses a ON a.id=m.analysis_id WHERE m.lead_key=? AND m.kind='first' AND m.sent_at IS NOT NULL ORDER BY m.id DESC`).get(r.lead_key)?.f || '{}');
  return { reply: r, items, booking: O.getSetting('booking', ''), notes: (facts.notes || []).map(n => n.note), ending: facts.ending || '', invite: facts.invite || '', draft: queued.find(m => m.status === 'draft')?.body || '',
    lead: O.db.prepare('SELECT key,name,category,locality,phone,email,website,maps_url,rating,review_count,outreach_status FROM gmaps_leads WHERE key=?').get(r.lead_key) ?? null };
}

const leaving = (O, r) => O.db.prepare(`SELECT 1 FROM messages WHERE kind='reply' AND in_reply_to=? AND status IN ('approved','sending')`).get(r.message_id);

export function sendReply(O, id, text, user, now = Date.now()) {
  const r = reply(O, id); if (!r) return GONE;
  const body = String(text ?? '').replace(/\r\n?/g, '\n').trim(), gap = body.match(/\[[^\][\n]*\](?!\(https:\/\/)/)?.[0];
  if (!body) return { error: 'Write your answer first.' };
  if (body.length > 10_000) return { error: 'This is too long.' };
  if (gap) return { error: `Fill in or remove ${gap} first.` };
  const { live } = sendingState(O);
  if (r.test && live) return { error: 'This is a test, and real sending is on. Switch back to test mode to answer it.' };
  if (!r.test && !live) return { error: 'This is a real person, but test mode is on, so your answer would never reach them. Turn on real sending, or answer from Gmail.' };
  if (leaving(O, r)) return { error: 'Your last answer is still leaving. Wait a minute, or take it back to change it.' };
  O.db.prepare(`DELETE FROM messages WHERE kind='reply' AND in_reply_to=? AND status='draft'`).run(r.message_id); // one that was taken back
  const subject = 'Re: ' + (r.subject || '').replace(/^((re|fwd?|aw):\s*)+/i, '').trim();
  const m = Number(O.db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status,in_reply_to,edited) VALUES (?,'reply',?,?,?,'draft',?,1)`).run(r.lead_key, r.from_email, subject, body, r.message_id).lastInsertRowid);
  const ok = approve(O, m, user, { now });
  if (ok.error) { O.db.prepare('DELETE FROM messages WHERE id=?').run(m); return ok; }
  O.db.prepare(`UPDATE replies SET handled_at=? WHERE lead_key=? AND test=? AND handled_at IS NULL AND received_at<=?`).run(now, r.lead_key, r.test, r.received_at);
  return { ok: true };
}

export function labelReply(O, id, label, user, now = Date.now()) {
  const r = reply(O, id); if (!r) return GONE;
  if (!LABELS.includes(label)) return { error: 'No such label.' };
  if (['no', 'stop'].includes(label) && leaving(O, r)) return { error: 'Your answer is still leaving. Do this again in a minute, or it will be cancelled.' };
  O.db.prepare(`UPDATE replies SET label=CASE ?1 WHEN 'done' THEN label ELSE ?1 END, label_source='person', handled_at=CASE ?1 WHEN 'interested' THEN handled_at ELSE COALESCE(handled_at,?2) END WHERE id=?3`).run(label, now, r.id);
  if (!r.test) { // a test came from the owner, so the business must not change
    const lead = O.db.prepare('SELECT email, phone FROM gmaps_leads WHERE key=?').get(r.lead_key), status = { interested: 'interested', no: 'lost', stop: 'lost' }[label];
    if (label === 'stop') for (const who of [{ email: r.from_email, phone: lead?.phone }, { email: lead?.email }]) if (who.email) addDnc(O, { ...who, reason: 'Asked us to stop', userId: user?.id, now });
    if (status) O.db.prepare(`UPDATE gmaps_leads SET outreach_status=? WHERE key=? AND COALESCE(outreach_status,'new')<>'won'`).run(status, r.lead_key);
  }
  O.log({ userId: user?.id, action: 'reply marked', leadKey: r.lead_key, detail: { reply: r.id, label } });
  return { ok: true };
}

// Of the real first emails, how many businesses answered. Each business counts once.
export function results(O) {
  const rows = O.db.prepare(`WITH firsts AS (SELECT DISTINCT m.lead_key k, COALESCE(json_extract(a.facts_json,'$.ending'),'other') ending FROM messages m LEFT JOIN analyses a ON a.id=m.analysis_id WHERE m.kind='first' AND m.status='sent' AND m.test=0),
      said AS (SELECT lead_key k, MAX(label NOT IN ('auto','stop')) replied, MAX(label='interested') interested, MAX(label='stop') stopped FROM replies WHERE test=0 GROUP BY lead_key)
    SELECT ending, COUNT(*) sent, COALESCE(SUM(replied),0) replied, COALESCE(SUM(interested),0) interested, COALESCE(SUM(stopped),0) stopped FROM firsts LEFT JOIN said USING (k) GROUP BY ending`).all();
  const all = ['offer_notes', 'question', 'other'].map(ending => ({ ending, sent: 0, replied: 0, interested: 0, stopped: 0, ...rows.find(r => r.ending === ending) }));
  return { rows: all, tests: O.db.prepare(`SELECT COUNT(*) n FROM messages WHERE kind='first' AND status='sent' AND test=1`).get().n, enough: all[0].sent >= ENOUGH && all[1].sent >= ENOUGH, need: ENOUGH };
}
