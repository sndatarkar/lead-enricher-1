// outreach/queue.mjs — approving emails, and the checks each one must pass at the moment it leaves.
import { DEFAULT_HOURS, HOURLY_CAP, dailyCap, inSendingHours, isUsableEmail, startOfIndiaDay } from './policy.mjs';
import { addDnc, isDnc } from './dnc.mjs';
import { knownDomain } from './domains.mjs';
import { checkText } from './compose.mjs';

const MIN = 60_000, HOUR = 60 * MIN;
export const INBOX_FRESH = 15 * MIN;
const BOUNCES = 5, BOUNCE_WINDOW = 50;
const PREVIOUS = { followup1: 'first', followup2: 'followup1', followup3: 'followup2' };
// real outreach that left, or may have left. Replies and test sends don't count towards limits.
const REAL = `test=0 AND sent_at IS NOT NULL AND kind IN ('first','followup1','followup2','followup3')`;

const message = (O, id) => O.db.prepare('SELECT * FROM messages WHERE id=?').get(Number(id) || 0);
const leadOf = (O, m) => O.db.prepare('SELECT key,email,phone,outreach_status,name,rating,review_count,address,locality,website FROM gmaps_leads WHERE key=?').get(m.lead_key);
export const sendingState = (O) => ({ paused: false, live: false, ...O.getSetting('sending', {}) });
export const setSending = (O, change) => O.setSetting('sending', { ...O.getSetting('sending', {}), ...change });

// ---------- people ----------
export function approve(O, id, user, { warningsAck = false, now = Date.now() } = {}) {
  if (!user?.id) return { error: 'Sign in first.' };
  const m = message(O, id);
  if (!m || !['draft', 'manual'].includes(m.status)) return { error: 'This email is no longer waiting for approval.' };
  if (m.kind === 'whatsapp') return { error: 'WhatsApp messages are sent by hand.' };
  if (!m.subject?.trim() || !m.body?.trim()) return { error: 'Add a subject and a message first.' };
  if (!isUsableEmail(m.to_email)) return { error: "This email address can't be used." };
  if (isDnc(O, { email: m.to_email, phone: leadOf(O, m)?.phone })) return { error: 'This business is on the do-not-contact list.' };
  if (m.kind !== 'reply') {
    const read = m.analysis_id && O.db.prepare('SELECT facts_json FROM analyses WHERE id=?').get(m.analysis_id)?.facts_json;
    const { missing, warnings } = checkText(m, leadOf(O, m), read ? JSON.parse(read).site : '', O.getSetting('booking', ''));
    if (missing) return { error: `Fill in or remove ${missing} first.` };
    if (warnings.length && !warningsAck) return { error: 'Check the points shown, then tick the box.', warnings };
  }
  O.db.prepare(`UPDATE messages SET status='approved', approved_by=?, approved_at=?, warnings_ack=?, attempts=0, next_try_at=NULL, error=NULL WHERE id=?`).run(user.id, now, warningsAck ? 1 : 0, m.id);
  O.log({ userId: user.id, action: 'approved', leadKey: m.lead_key, detail: { message: m.id, kind: m.kind } });
  return { ok: true };
}

export function undoApprove(O, id, user) {
  const m = message(O, id);
  const done = m && O.db.prepare(`UPDATE messages SET status='draft', approved_by=NULL, approved_at=NULL WHERE id=? AND status='approved'`).run(m.id).changes;
  if (!done) return { error: 'Too late to undo. This email has already left the queue.' };
  if (m.kind === 'reply') O.db.prepare('UPDATE replies SET handled_at=NULL WHERE message_id=?').run(m.in_reply_to); // it needs an answer again
  O.log({ userId: user?.id, action: 'approval undone', leadKey: m.lead_key, detail: { message: m.id } });
  return { ok: true };
}

// after a crash we may not know if an email left, so a person looks in Gmail and says
export function settleUnsure(O, id, user, wasSent) {
  const m = message(O, id); if (m?.status !== 'unsure') return { error: "This email doesn't need checking." };
  if (wasSent) markSent(O, m, m.sent_at);
  else O.db.prepare(`UPDATE messages SET status='draft', approved_by=NULL, approved_at=NULL, sent_at=NULL, message_id=NULL, error=NULL WHERE id=?`).run(m.id);
  O.log({ userId: user?.id, action: wasSent ? 'confirmed sent' : 'confirmed not sent', leadKey: m.lead_key, detail: { message: m.id } });
  return { ok: true };
}

export function pause(O, { userId = null, reason = 'Paused by hand.', now = Date.now() } = {}) {
  setSending(O, { paused: true, pausedReason: reason, pausedAt: now }); O.log({ userId, action: 'sending paused', detail: { reason } });
  return { ok: true };
}
export function resume(O, user, now = Date.now()) {
  if (user?.role !== 'owner') return { error: 'Only the owner can resume sending.' };
  setSending(O, { paused: false, pausedReason: null, resumedAt: now }); O.log({ userId: user.id, action: 'sending resumed' });
  return { ok: true };
}

// ---------- limits ----------
export function sentToday(O, now) { return O.db.prepare(`SELECT COUNT(*) n FROM messages WHERE ${REAL} AND sent_at>=?`).get(startOfIndiaDay(now)).n; }
export function todaysCap(O, now) {
  const from = sendingState(O).liveSince ?? now;
  const days = O.db.prepare(`SELECT COUNT(DISTINCT CAST((sent_at+19800000)/86400000 AS INTEGER)) n FROM messages WHERE ${REAL} AND sent_at>=? AND sent_at<?`).get(from, startOfIndiaDay(now)).n;
  return dailyCap(days);
}

const ok = { ok: true };
const wait = (reason, more) => ({ ok: false, final: false, reason, ...more });
const never = (reason) => ({ ok: false, final: true, reason });

// The last word before an email leaves. final: cancel it. Otherwise it stays in the queue.
export function canSend(O, m, { now = Date.now() } = {}) {
  const { db } = O, s = sendingState(O), reply = m.kind === 'reply', first = m.kind === 'first', who = O.getSetting('identity', {});
  if (m.kind === 'whatsapp') return never('sent by hand');
  if (m.status !== 'approved' || !m.approved_by) return wait('not approved');
  if (s.paused) return wait('sending is paused');
  if (Math.abs(now - (O.getSetting('inbox')?.lastOkAt ?? 0)) > INBOX_FRESH) return wait('replies have not been checked in the last 15 minutes');
  if (!who.senderName?.trim() || !who.legalName?.trim() || !who.address?.trim()) return wait('the sender name and postal address are missing');
  if (!s.live && !isUsableEmail(s.testAddress)) return wait('test mode needs the owner\'s email address');

  if (!isUsableEmail(m.to_email)) return never('unusable email address');
  const lead = leadOf(O, m); if (!lead) return never('lead no longer exists');
  if (isDnc(O, { email: m.to_email, phone: lead.phone })) return never('on the do-not-contact list');
  const status = lead.outreach_status || 'new';
  if (status === 'lost' || (status === 'won' && !reply)) return never(`lead is marked ${status}`);

  if (first) {
    if (!['new', 'drafted'].includes(status)) return never('lead was already contacted');
    if (db.prepare(`SELECT 1 FROM messages WHERE to_email=? AND kind='first' AND test=0 AND status IN ('sending','sent','unsure') AND id<>?`).get(m.to_email, m.id)
      || db.prepare(`SELECT 1 FROM outreach_sends WHERE status='sent' AND lower(email)=lower(?)`).get(m.to_email)) return never('address already emailed');
  }
  if (PREVIOUS[m.kind]) {
    if (db.prepare(`SELECT 1 FROM replies WHERE lead_key=? AND label IS NOT 'auto' AND test<=?`).get(m.lead_key, s.live ? 0 : 1) || ['replied', 'interested'].includes(status)) return never('they replied');
    if (s.live && m.due_at && now < m.due_at) return wait('not due yet'); // a test need not wait days
    if (!db.prepare(`SELECT 1 FROM messages WHERE lead_key=? AND kind=? AND status='sent' AND test=?`).get(m.lead_key, PREVIOUS[m.kind], s.live ? 0 : 1)) return wait('the email before it has not been sent');
  }
  if (!reply && s.live) {
    if (!inSendingHours(now, O.getSetting('hours', DEFAULT_HOURS))) return wait('outside sending hours');
    if (sentToday(O, now) >= todaysCap(O, now)) return wait('daily limit reached');
    if (db.prepare(`SELECT COUNT(*) n FROM messages WHERE ${REAL} AND sent_at>?`).get(now - HOUR).n >= HOURLY_CAP) return wait('hourly limit reached');
  }
  const domain = knownDomain(O, m.to_email, now);
  if (domain === 'no') return never("the address's domain can't receive mail");
  if (domain !== 'yes') return wait("the address's domain has not been checked", { needsDomain: true });
  return ok;
}

// ---------- results ----------
export function markSent(O, m, at) {
  O.db.prepare(`UPDATE messages SET status='sent', sent_at=?, error=NULL WHERE id=?`).run(at, m.id);
  if (!m.test && m.kind === 'first') O.db.prepare(`UPDATE gmaps_leads SET outreach_status='contacted', contacted_at=? WHERE key=? AND COALESCE(outreach_status,'new') IN ('new','drafted')`).run(at, m.lead_key);
}

export function recordBounce(O, id, { now = Date.now(), hard = true } = {}) {
  const m = message(O, id); if (!m || m.test) return; // a test went to the owner, not the business
  O.db.prepare('UPDATE messages SET bounced_at=COALESCE(bounced_at,?) WHERE id=?').run(now, m.id);
  if (hard) addDnc(O, { email: m.to_email, reason: 'Email bounced', now });
  const s = sendingState(O); if (s.paused) return;
  const recent = O.db.prepare(`SELECT COUNT(bounced_at) n FROM (SELECT bounced_at FROM messages WHERE ${REAL} ORDER BY sent_at DESC LIMIT ${BOUNCE_WINDOW}) WHERE bounced_at>?`).get(s.resumedAt ?? 0).n;
  if (recent >= BOUNCES) pause(O, { reason: `${recent} of the last ${BOUNCE_WINDOW} emails bounced. Check the addresses before sending more.`, now });
}
