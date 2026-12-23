// outreach/drafts.mjs — writing emails: who to write to, the draft itself, and the lists on the Emails screen.
import { starter } from './compose.mjs';
import { isUsableEmail } from './policy.mjs';
import { addDnc, isDnc } from './dnc.mjs';
import { canSend } from './queue.mjs';
import { earlier, followupsDue, numberOf } from './followups.mjs';

const LIMIT = 100;
// 'manual' is a starter nobody has changed yet, so just looking at a business doesn't fill the drafts list
const TABS = { draft: `'draft'`, queue: `'approved','sending'`, sent: `'sent'`, problem: `'failed','unsure','cancelled'` };
const EMAIL = `kind IN ('first','followup1','followup2','followup3')`, kinds = (tab) => (tab === 'problem' ? `kind<>'whatsapp'` : EMAIL); // an answer that failed must be seen too
const LEAD = 'key,name,category,locality,address,phone,email,website,maps_url,rating,review_count,outreach_status,tw_gap_json';

const message = (O, id) => O.db.prepare('SELECT * FROM messages WHERE id=?').get(Number(id) || 0);
const lead = (O, key) => O.db.prepare(`SELECT ${LEAD} FROM gmaps_leads WHERE key=?`).get(String(key ?? ''));
const waiting = (m) => ['draft', 'manual'].includes(m?.status);
const GONE = { error: 'This email is no longer a draft.' };

// A test email went to the owner, so the business can still be written to.
const TAKEN = `(m.status IN ('draft','approved','sending','unsure','skipped') OR (m.status='sent' AND m.test=0))`;

function toWrite(O, search) {
  const like = '%' + search.replace(/[\\%_]/g, '\\$&') + '%', out = [], seen = new Set();
  const rows = O.db.prepare(`SELECT ${LEAD} FROM gmaps_leads l WHERE email<>'' AND COALESCE(outreach_status,'new') IN ('new','drafted')
    AND (name LIKE ?1 ESCAPE '\\' OR locality LIKE ?1 ESCAPE '\\' OR category LIKE ?1 ESCAPE '\\' OR email LIKE ?1 ESCAPE '\\')
    AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.lead_key=l.key AND ${TAKEN}) AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.to_email=l.email AND ${TAKEN})
    AND lower(email) NOT IN (SELECT lower(email) FROM outreach_sends WHERE status='sent' AND email IS NOT NULL)
    ORDER BY tw_score DESC, review_count DESC, key`).iterate(like);
  for (const l of rows) {
    const e = l.email.toLowerCase(); if (seen.has(e) || !isUsableEmail(e) || isDnc(O, l)) continue;
    seen.add(e); out.push(l); if (out.length === LIMIT) break;
  }
  return out;
}

export function listEmails(O, tab, search = '', now = Date.now()) {
  if (!['write', 'follow'].includes(tab) && !Object.hasOwn(TABS, tab)) return null;
  const counts = Object.fromEntries(Object.entries(TABS).map(([k, s]) => [k, O.db.prepare(`SELECT COUNT(*) n FROM messages WHERE ${kinds(k)} AND status IN (${s})`).get().n]));
  const due = followupsDue(O, now); counts.follow = due.length;
  if (tab === 'follow') return { rows: due.slice(0, LIMIT).map(({ first, last, ...r }) => ({ ...r, key: r.lead_key })), counts };
  if (tab === 'write') return { rows: toWrite(O, String(search).trim()), counts };
  const rows = O.db.prepare(`SELECT m.*, l.name, l.locality, l.category FROM messages m LEFT JOIN gmaps_leads l ON l.key=m.lead_key WHERE ${kinds(tab)} AND m.status IN (${TABS[tab]})
    ORDER BY ${tab === 'sent' ? 'm.sent_at DESC' : tab === 'problem' ? 'm.id DESC' : tab === 'queue' ? 'm.approved_at' : 'm.id'} LIMIT ${LIMIT}`).all();
  return { counts, rows: rows.map(({ body, ...m }) => ({ ...m, waiting: m.status === 'approved' ? canSend(O, m, { now }).reason ?? null : null })) };
}

// what Claude based a draft on
const noteOf = (O, m) => { const a = m.analysis_id && O.db.prepare('SELECT reason, facts_json FROM analyses WHERE id=?').get(m.analysis_id); return a ? { why: a.reason, ...JSON.parse(a.facts_json || '{}') } : null; };

export function readEmail(O, id) {
  const m = message(O, id); if (!m) return null; const n = noteOf(O, m);
  return { email: m, number: numberOf(m.kind), earlier: m.kind.startsWith('followup') ? earlier(O, m) : [], lead: lead(O, m.lead_key) ?? null, claude: n && { quotes: n.quotes || [], why: n.why || '', critique: n.critique || '', versions: n.versions || [], tier: n.tier || '', insight: n.insight || '', score: n.score ?? null, alternate: n.alternate_subject || '', notes: n.notes || [], ending: n.ending || '' } };
}

export function openDraft(O, key, user) {
  const l = lead(O, key); if (!l) return { error: "Can't find that business." };
  const open = O.db.prepare(`SELECT id, status FROM messages WHERE lead_key=? AND kind='first' AND (status IN ('draft','manual','approved','sending','unsure') OR (status='sent' AND test=0)) ORDER BY id DESC`).get(l.key);
  if (waiting(open)) return { id: open.id };
  if (open || !['new', 'drafted'].includes(l.outreach_status || 'new')) return { error: 'This business already has an email or was contacted.' };
  if (!isUsableEmail(l.email)) return { error: 'This business has no usable email address.' };
  if (isDnc(O, l)) return { error: 'This business is on the do-not-contact list.' };
  const tested = O.db.prepare(`SELECT subject, body, analysis_id FROM messages WHERE lead_key=? AND kind='first' AND status='sent' AND test=1 ORDER BY id DESC`).get(l.key);
  const { subject, body, analysis_id = null } = tested || starter(l, O.getSetting('identity', {})); // a tested email keeps Claude's notes
  const id = Number(O.db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status,analysis_id) VALUES (?,'first',?,?,?,'manual',?)`).run(l.key, l.email, subject, body, analysis_id).lastInsertRowid);
  O.log({ userId: user?.id, action: 'draft started', leadKey: l.key, detail: { message: id } });
  return { id };
}

export function saveDraft(O, id, { to, subject, body } = {}, user) {
  const m = message(O, id); if (!waiting(m)) return GONE;
  const line = (s) => String(s ?? '').replace(/\s+/g, ' ').trim(), next = [line(to), line(subject), String(body ?? '').replace(/\r\n?/g, '\n')];
  if (next[0].length > 200 || next[1].length > 300 || next[2].length > 10_000) return { error: 'This is too long.' };
  if (next[0] === m.to_email && next[1] === m.subject && next[2] === m.body) return { ok: true };
  if (!m.edited) O.log({ userId: user?.id, action: 'draft edited', leadKey: m.lead_key, detail: { message: m.id } });
  O.db.prepare(`UPDATE messages SET to_email=?, subject=?, body=?, edited=1, status='draft' WHERE id=?`).run(...next, m.id);
  return { ok: true };
}

export function skipDraft(O, id, reason, user) {
  const m = message(O, id); if (!waiting(m)) return GONE;
  const why = String(reason || 'other').slice(0, 200);
  O.db.prepare(`UPDATE messages SET status='skipped', skip_reason=? WHERE id=?`).run(why, m.id);
  O.log({ userId: user?.id, action: 'skipped', leadKey: m.lead_key, detail: { message: m.id, reason: why } });
  return { ok: true };
}

export function neverContact(O, id, user, now = Date.now()) {
  const m = message(O, id); if (!waiting(m)) return GONE;
  const l = lead(O, m.lead_key);
  for (const who of [{ email: m.to_email, phone: l?.phone }, { email: l?.email }]) if (who.email) addDnc(O, { ...who, reason: 'Never contact', userId: user?.id, now });
  return skipDraft(O, id, 'never contact', user);
}
