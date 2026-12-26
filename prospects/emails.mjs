// prospects/emails.mjs — templates, one draft at a time, and the limits. Nothing here sends: a person copies the
// approved email, sends it from their own mailbox and marks it as sent.
import { isDnc } from '../outreach/dnc.mjs';
import { addWorkingDays, startOfIndiaDay } from '../outreach/policy.mjs';
import { log, one, settings, together } from './db.mjs';
import { composeLetter } from './letter.mjs';
import { block, contactOf } from './remove.mjs';

export const CAP = 20, FIELDS = ['first_name', 'service', 'price', 'payment_step', 'website', 'city'];
const WAITS = [3, 7], MOST = { A: 3, B: 3, C: 2, D: 2 }; // working days before emails 2 and 3; emails for one person
const FIELD = /\{\{\s*(\w+)\s*\}\}/g, GAP = /\{\{[^\n]{0,60}|\}\}|\[[^\][\n]*\]/;
const tidy = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim(), oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const BLOCKED = { error: 'This person is on the do-not-contact list.' }, GONE = { error: "Can't find that email." };

// ---------- templates ----------
export const templates = (O) => O.db.prepare('SELECT * FROM prospect_templates ORDER BY number, name').all();
function readTemplate(b) {
  const t = { name: oneLine(b?.name), number: Number(b?.number), subject: oneLine(b?.subject), body: tidy(b?.body) };
  if (!t.name || !t.subject || !t.body) return { error: 'Fill in the name, subject and message.' }; if (![1, 2, 3].includes(t.number)) return { error: 'Choose email 1, 2 or 3.' };
  if (t.name.length > 80 || t.subject.length > 200 || t.body.length > 5000) return { error: 'One of these is too long.' };
  const all = `${t.subject}\n${t.body}`, unknown = [...all.matchAll(FIELD)].map(m => m[1]).filter(f => !FIELDS.includes(f));
  if (unknown.length) return { error: `There is no field called ${unknown[0]}. Use ${FIELDS.join(', ')}.` }; if (/\{\{|\}\}/.test(all.replace(FIELD, ''))) return { error: 'A field looks like {{first_name}}, with two brackets on each side.' };
  return t;
}
export function createTemplate(O, b, user) {
  const t = readTemplate(b); if (t.error) return t;
  const id = Number(O.db.prepare('INSERT INTO prospect_templates (name,number,subject,body) VALUES (?,?,?,?)').run(t.name, t.number, t.subject, t.body).lastInsertRowid); log(O, user, 'template added', null, { name: t.name }); return { ok: true, id };
}
export function saveTemplate(O, id, b, user) {
  const t = readTemplate(b); if (t.error) return t;
  if (!O.db.prepare('UPDATE prospect_templates SET name=?, number=?, subject=?, body=? WHERE id=?').run(t.name, t.number, t.subject, t.body, Number(id) || 0).changes) return { error: "Can't find that template." }; log(O, user, 'template changed', null, { name: t.name }); return { ok: true };
}
export function deleteTemplate(O, id, user) { if (!O.db.prepare('DELETE FROM prospect_templates WHERE id=?').run(Number(id) || 0).changes) return { error: "Can't find that template." }; log(O, user, 'template deleted'); return { ok: true }; }

// ---------- where a person stands ----------
export const emailsOf = (O, id) => O.db.prepare('SELECT * FROM prospect_emails WHERE prospect_id=? ORDER BY number').all(id);
// state: none (no address yet), write, draft, approved, wait, done, replied, expired
export function sequence(O, p, now = Date.now()) {
  const all = emailsOf(O, p.id), sent = all.filter(e => e.status === 'sent'), open = all.find(e => e.status !== 'sent') ?? null, max = MOST[p.grp] ?? 3, number = sent.length + 1;
  const due_at = sent.length && number <= max ? addWorkingDays(sent.at(-1).sent_at, WAITS[sent.length - 1]) : null, early = due_at !== null && now < due_at;
  const state = p.ended ?? (number > max ? 'done' : !contactOf(O, p.id) ? 'none' : early ? 'wait' : open ? open.status : 'write');
  return { state, sent: sent.length, max, number, due_at, open_id: open?.id ?? null };
}
// from the log, so deleting a person doesn't free up a place
export const newToday = (O, now) => O.db.prepare(`SELECT COUNT(*) n FROM activity WHERE action='prospect new person' AND ts>=?`).get(startOfIndiaDay(now)).n;

function stopped(O, p, now) { // why no more emails may go to this person
  const c = p && contactOf(O, p.id); if (!p) return { error: "Can't find that website." };
  if (isDnc(O, { email: c?.email, domain: p.website })) return BLOCKED;
  if (p.decision !== 'fits' || !c) return { error: 'Choose "Fits" and save an email address first.' };
  if (p.ended) return { error: p.ended === 'replied' ? 'This person replied, so no more emails go out.' : 'The details of this person were deleted after six months.' };
  if (!p.grp) return { error: 'Choose a group first. It sets how many emails this person may get.' };
  const s = sequence(O, p, now); return s.number > s.max ? { error: `At most ${s.max} emails for someone in group ${p.grp}.` } : null;
}

// ---------- one email ----------
const mail = (O, id) => O.db.prepare('SELECT * FROM prospect_emails WHERE id=?').get(Number(id) || 0);
export function draftEmail(O, id, templateId, user, now = Date.now()) {
  const p = one(O, id), no = stopped(O, p, now); if (no) return no;
  const s = sequence(O, p, now), t = O.db.prepare('SELECT * FROM prospect_templates WHERE id=?').get(Number(templateId) || 0); if (!t) return { error: 'Choose a template.' };
  if (t.number !== s.number) return { error: `This template is for email ${t.number}. The next one for this person is email ${s.number}.` };
  if (s.open_id && mail(O, s.open_id).status === 'approved') return { error: 'The next email is already approved. Take it back to drafts first.' };
  const values = { ...contactOf(O, p.id), website: p.website, city: p.city }, used = [...new Set([...`${t.subject}\n${t.body}`.matchAll(FIELD)].map(m => m[1]))], empty = used.filter(f => !oneLine(values[f]));
  if (empty.length) return { error: `Fill in ${empty.map(f => f.replace('_', ' ')).join(', ')} first.`, empty };
  const fill = (text) => text.replace(FIELD, (_, f) => values[f]);
  const row = O.db.prepare(`INSERT INTO prospect_emails (prospect_id,number,subject,body,status,created_by) VALUES (?,?,?,?,'draft',?)
    ON CONFLICT(prospect_id,number) DO UPDATE SET subject=excluded.subject, body=excluded.body, created_by=excluded.created_by RETURNING id`).get(p.id, s.number, fill(t.subject), fill(t.body), user.id);
  log(O, user, 'email drafted', p.id, { number: s.number }); return { ok: true, id: row.id };
}
export function saveEmail(O, id, b, user) {
  const m = mail(O, id); if (!m) return GONE; if (m.status !== 'draft') return { error: 'Take the email back to drafts to change it.' };
  const subject = oneLine(b?.subject), body = tidy(b?.body); if (subject.length > 300 || body.length > 10_000) return { error: 'This is too long.' };
  O.db.prepare('UPDATE prospect_emails SET subject=?, body=? WHERE id=?').run(subject, body, m.id); if (subject !== m.subject || body !== m.body) log(O, user, 'email edited', m.prospect_id, { number: m.number }); return { ok: true };
}
export function approveEmail(O, id, user, now = Date.now()) {
  const m = mail(O, id); if (m?.status !== 'draft') return GONE; const no = stopped(O, one(O, m.prospect_id), now); if (no) return no;
  if (!m.subject || !m.body) return { error: 'Add a subject and a message first.' }; const gap = `${m.subject}\n${m.body}`.match(GAP)?.[0]; if (gap) return { error: `Fill in or remove ${gap} first.` };
  O.db.prepare(`UPDATE prospect_emails SET status='approved', approved_by=?, approved_at=? WHERE id=?`).run(user.id, now, m.id); log(O, user, 'email approved', m.prospect_id, { number: m.number }); return { ok: true };
}
export function backToDraft(O, id, user) {
  const m = mail(O, id); if (m?.status !== 'approved') return { error: 'This email is not waiting to be sent.' }; if (m.copied_at) return { error: 'This email was already copied, so it counts as written. Make small changes in your mailbox.' };
  O.db.prepare(`UPDATE prospect_emails SET status='draft', approved_by=NULL, approved_at=NULL WHERE id=?`).run(m.id); log(O, user, 'email back to draft', m.prospect_id, { number: m.number }); return { ok: true };
}
// The only way an email leaves the app, so the limits are checked here
export function copyEmail(O, id, user, now = Date.now()) {
  const m = mail(O, id); if (!m || m.status === 'sent') return { error: 'This email was already sent.' }; if (m.status !== 'approved') return { error: 'Approve the email first.' };
  const p = one(O, m.prospect_id), no = stopped(O, p, now); if (no) return no; const s = sequence(O, p, now);
  if (s.due_at && now < s.due_at) return { error: `Not due yet. The next email is due on ${new Date(s.due_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}.` };
  const who = settings(O); if (!oneLine(who.senderName) || !oneLine(who.business) || !oneLine(who.address)) return { error: 'Fill in who the emails come from in Settings first.' };
  const fresh = m.number === 1 && !m.copied_at; if (fresh && newToday(O, now) >= CAP) return { error: `You have written to ${CAP} new people today. Carry on tomorrow.` };
  together(O, () => { O.db.prepare('UPDATE prospect_emails SET copied_at=COALESCE(copied_at,?) WHERE id=?').run(now, m.id); if (fresh) O.log({ userId: user.id, action: 'prospect new person' }); log(O, user, 'email copied', p.id, { number: m.number }); });
  return { to: contactOf(O, p.id).email, subject: m.subject, ...letter(O, m.body) };
}
export function letter(O, body) { const s = settings(O); return composeLetter(String(body ?? '').slice(0, 10_000), { senderName: s.senderName, legalName: s.business, address: s.address, signature: s.signature }); }
export function markSent(O, id, user, now = Date.now()) {
  const m = mail(O, id); if (m?.status !== 'approved') return { error: 'This email is not waiting to be sent.' }; if (!m.copied_at) return { error: 'Copy the email first, then send it.' };
  O.db.prepare(`UPDATE prospect_emails SET status='sent', sent_by=?, sent_at=? WHERE id=?`).run(user.id, now, m.id); log(O, user, 'email marked as sent', m.prospect_id, { number: m.number }); return { ok: true };
}

export function reply(O, id, said, user, now = Date.now()) {
  const p = one(O, id); if (!p) return { error: "Can't find that website." }; if (!['replied', 'no', 'undo'].includes(said)) return { error: 'Say what they answered.' };
  if (said === 'undo') { if (!O.db.prepare(`UPDATE prospects SET ended=NULL, ended_at=NULL WHERE id=? AND ended='replied'`).run(p.id).changes) return { error: 'There is no reply to take back.' }; log(O, user, 'reply taken back', p.id); return { ok: true }; }
  if (said === 'no') return block(O, p.id, user, now, 'Said no');
  if (!O.db.prepare('SELECT 1 FROM prospect_emails WHERE prospect_id=? AND copied_at IS NOT NULL').get(p.id)) return { error: 'You have not written to this person yet.' };
  together(O, () => { O.db.prepare(`DELETE FROM prospect_emails WHERE prospect_id=? AND status<>'sent' AND copied_at IS NULL`).run(p.id); O.db.prepare(`UPDATE prospects SET ended='replied', ended_at=? WHERE id=?`).run(now, p.id); log(O, user, 'replied', p.id); });
  return { ok: true };
}

// ---------- the list ----------
const TABS = { now: ['write', 'draft', 'approved'], later: ['wait'], done: ['replied', 'done', 'expired'] };
export function emailList(O, tab, now = Date.now()) {
  if (!Object.hasOwn(TABS, tab)) return null;
  const all = O.db.prepare(`SELECT * FROM prospects WHERE decision='fits' ORDER BY id`).all().map(p => ({ id: p.id, website: p.website, group: p.grp, ...sequence(O, p, now) }));
  const counts = Object.fromEntries(Object.entries(TABS).map(([t, states]) => [t, all.filter(r => states.includes(r.state)).length]));
  return { rows: all.filter(r => TABS[tab].includes(r.state)).sort((a, b) => (a.due_at ?? 0) - (b.due_at ?? 0) || a.id - b.id), counts, today: newToday(O, now), cap: CAP };
}
