// outreach/followups.mjs — emails 2 to 4: when each is due, and what ends them.
import { addWorkingDays } from './policy.mjs';
import { isDnc } from './dnc.mjs';
import { sendingState } from './queue.mjs';

// working days after the email before it
const STEPS = [{ kind: 'followup1', number: 2, days: 3 }, { kind: 'followup2', number: 3, days: 7 }, { kind: 'followup3', number: 4, days: 7 }];
const SOON = 2 * 86400_000; // shown a little early, to leave time to write
export const numberOf = (kind) => STEPS.find(s => s.kind === kind)?.number ?? 1;

// Businesses whose next email is to be written. In test mode all of them, so the emails can be tried without waiting days.
export function followupsDue(O, now = Date.now()) {
  const { db } = O, { live } = sendingState(O), test = live ? 0 : 1, out = [];
  const firsts = db.prepare(`SELECT m.*, l.name, l.category, l.locality, l.phone, l.rating, l.review_count FROM messages m JOIN gmaps_leads l ON l.key=m.lead_key
    WHERE m.id IN (SELECT MAX(id) FROM messages WHERE kind='first' AND status='sent' AND test=?1 GROUP BY lead_key) AND COALESCE(l.outreach_status,'new') IN ('new','drafted','contacted')
    AND NOT EXISTS (SELECT 1 FROM replies r WHERE r.lead_key=m.lead_key AND r.label IS NOT 'auto' AND r.test<=?1)`).all(test);
  const later = db.prepare(`SELECT * FROM messages WHERE lead_key=? AND kind LIKE 'followup%' AND id>? AND (status<>'sent' OR test=?) ORDER BY id`);
  for (const first of firsts) {
    const all = later.all(first.lead_key, first.id, test); let last = first, next = null, open = null;
    for (const step of STEPS) {
      const m = all.filter(x => x.kind === step.kind).at(-1);
      if (m?.status === 'sent') { last = m; continue; }
      if (!m || m.status === 'manual') { next = step; open = m; } // anything else is already written, or was ended by a person
      break;
    }
    if (!next || last.bounced_at || first.bounced_at || isDnc(O, { email: first.to_email, phone: first.phone })) continue;
    const due_at = addWorkingDays(last.sent_at, next.days); if (live && now < due_at - SOON) continue;
    out.push({ lead_key: first.lead_key, name: first.name, category: first.category, locality: first.locality, rating: first.rating, review_count: first.review_count, kind: next.kind, number: next.number, due_at, last_at: last.sent_at, open_id: open?.id ?? null, first, last });
  }
  return out.sort((a, b) => a.due_at - b.due_at);
}

export function openFollowup(O, key, user, now = Date.now()) {
  const f = followupsDue(O, now).find(x => x.lead_key === String(key ?? ''));
  if (!f) { const d = O.db.prepare(`SELECT id FROM messages WHERE lead_key=? AND kind LIKE 'followup%' AND status='draft' ORDER BY id DESC`).get(String(key ?? '')); return d ? { id: d.id } : { error: 'No follow-up is due for this business.' }; }
  if (f.open_id) return { id: f.open_id };
  const id = Number(O.db.prepare(`INSERT INTO messages (lead_key,kind,to_email,subject,body,status,in_reply_to,due_at) VALUES (?,?,?,?,?,'manual',?,?)`)
    .run(f.lead_key, f.kind, f.first.to_email, 'Re: ' + f.first.subject.replace(/^(re:\s*)+/i, ''), 'Hello,\n\n[Write one new thing that is useful to them.]', f.last.message_id, f.due_at).lastInsertRowid);
  O.log({ userId: user?.id, action: 'follow-up started', leadKey: f.lead_key, detail: { message: id, number: f.number } });
  return { id };
}

// what this business has already received
export const earlier = (O, m) => O.db.prepare(`SELECT kind, subject, body, sent_at, analysis_id FROM messages WHERE lead_key=? AND id<? AND status='sent' AND test=? AND (kind='first' OR kind LIKE 'followup%') ORDER BY id`)
  .all(m.lead_key, m.id, m.status === 'sent' ? m.test : sendingState(O).live ? 0 : 1);
