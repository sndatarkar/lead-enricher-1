// outreach/worker.mjs — sends approved emails, one at a time.
import crypto from 'node:crypto';
import { composeBody } from './policy.mjs';
import { checkMailDomain, defaultResolver } from './domains.mjs';
import { canSend, markSent, pause, recordBounce, sendingState } from './queue.mjs';

const MIN = 60_000;
const RETRY = [5 * MIN, 30 * MIN, 120 * MIN];
const GAP = [2 * MIN, 9 * MIN]; // a random pause between emails

export function makeWorker({ O, mailer, resolver = defaultResolver(), now = Date.now, random = Math.random }) {
  const { db } = O;
  const set = (id, status, error = null) => db.prepare('UPDATE messages SET status=?, error=? WHERE id=?').run(status, error, id);
  const queue = db.prepare(`SELECT * FROM messages WHERE status='approved' AND approved_by IS NOT NULL AND kind<>'whatsapp' AND (next_try_at IS NULL OR next_try_at<=?)
    ORDER BY CASE kind WHEN 'reply' THEN 0 WHEN 'first' THEN 2 ELSE 1 END, approved_at, id`);

  // Written before anything is sent, so a crash can never lead to a blind second try.
  function claim(m) {
    const id = `<${crypto.randomUUID()}@${mailer.domain}>`, at = now(), test = sendingState(O).live ? 0 : 1;
    try {
      const took = db.prepare(`UPDATE messages SET status='sending', message_id=?, sent_at=?, test=? WHERE id=? AND status='approved'`).run(id, at, test, m.id).changes;
      return took ? { ...m, status: 'sending', message_id: id, sent_at: at, test } : null;
    } catch (e) {
      if (!/UNIQUE/.test(e.message)) throw e;
      set(m.id, 'cancelled', 'address already emailed'); return null;
    }
  }

  // did it really leave? Gmail's Sent folder knows. Never sent again unless a person says so.
  async function settle(m) {
    let found; try { found = await mailer.findSent(m.message_id); } catch { return; } // offline: ask again next time
    if (found) markSent(O, m, m.sent_at); else set(m.id, 'unsure', 'The app could not tell whether this was sent. Look in Gmail.');
  }
  async function recover() { for (const m of db.prepare(`SELECT * FROM messages WHERE status='sending'`).all()) await settle(m); }

  async function deliver(m) {
    const who = O.getSetting('identity', {}), s = sendingState(O);
    try {
      await mailer.send({ to: m.test ? s.testAddress : m.to_email, fromName: who.senderName, subject: (m.test ? '[Test] ' : '') + m.subject.replace(/\s+/g, ' ').trim(),
        text: composeBody(m.body, who), messageId: m.message_id, inReplyTo: m.in_reply_to || undefined, references: m.in_reply_to || undefined });
      markSent(O, m, m.sent_at);
      O.log({ userId: m.approved_by, action: m.test ? 'test email sent' : 'email sent', leadKey: m.lead_key, detail: { message: m.id, kind: m.kind } });
    } catch (e) {
      const again = (at, tries) => db.prepare(`UPDATE messages SET status='approved', sent_at=NULL, message_id=NULL, test=0, attempts=?, next_try_at=?, error=? WHERE id=?`).run(tries, at, String(e.message).slice(0, 200), m.id);
      if (e.kind === 'auth') { again(null, m.attempts); pause(O, { reason: "Couldn't sign in to the mailbox. Check the email password in the .env file.", now: now() }); }
      else if (e.kind === 'rejected') { set(m.id, 'failed', 'The address was refused.'); recordBounce(O, m.id, { now: now() }); }
      else if (e.kind === 'temporary') { if (m.attempts < RETRY.length) again(now() + RETRY[m.attempts], m.attempts + 1); else { again(null, m.attempts + 1); set(m.id, 'failed', `Gave up after ${RETRY.length + 1} tries: ${String(e.message).slice(0, 150)}`); } }
      else await settle(m); // the connection dropped part-way
    }
  }

  async function once() {
    await recover();
    if (sendingState(O).paused) return;
    for (const { id } of queue.all(now())) {
      const read = () => db.prepare('SELECT * FROM messages WHERE id=?').get(id);
      let m = read(); if (m?.status !== 'approved') continue;
      const spaced = m.kind !== 'reply' && sendingState(O).live;
      if (spaced && now() < O.getSetting('nextSendAt', 0)) continue;
      let r = canSend(O, m, { now: now() });
      if (r.needsDomain) {
        if (await checkMailDomain(O, m.to_email, { resolver, now: now() }) === 'unknown') { db.prepare('UPDATE messages SET next_try_at=? WHERE id=?').run(now() + 30 * MIN, id); continue; }
        m = read(); r = canSend(O, m, { now: now() }); // everything may have changed while we waited
      }
      if (r.final) { set(id, 'cancelled', r.reason); O.log({ action: 'email cancelled', leadKey: m.lead_key, detail: { message: id, reason: r.reason } }); continue; }
      if (!r.ok) continue;
      const mine = claim(m); if (!mine) continue;
      if (spaced) O.setSetting('nextSendAt', now() + GAP[0] + Math.floor(random() * (GAP[1] - GAP[0])));
      await deliver(mine);
      return;
    }
  }

  let busy = null;
  return { recover, tick() { busy ??= once().finally(() => { busy = null; }); return busy; } };
}

// Reads mail every 5 minutes, then sends. Run once a minute: after the PC slept, the last read
// is long ago, so replies are always read before anything goes out.
const POLL_EVERY = 5 * MIN, REFUSED_WAIT = 60 * MIN; // asking again and again with a wrong password can lock the mailbox
export function makeMailLoop({ mailer, worker, poll, now = Date.now, report = console.error }) {
  let nextPoll = 0, busy = null;
  async function once() {
    try {
      if (!mailer.ready) return;
      if (now() >= nextPoll || nextPoll - now() > REFUSED_WAIT) { // the second: the PC's clock was put back
        const r = await poll();
        nextPoll = now() + (r.kind === 'auth' ? REFUSED_WAIT : POLL_EVERY);
        if (!r.ok) return;
      }
      await worker.tick();
    } catch (e) { report('Outreach email:', e.message); }
  }
  return { reset() { nextPoll = 0; }, run() { busy ??= once().finally(() => { busy = null; }); return busy; } };
}
