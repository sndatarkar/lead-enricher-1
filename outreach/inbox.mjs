// outreach/inbox.mjs — finds replies, opt-outs and bounces among new mail. Anything else is not kept.
import crypto from 'node:crypto';
import { addDnc } from './dnc.mjs';
import { recordBounce } from './queue.mjs';

const MAX_BODY = 20_000, MAX_BATCHES = 20;
// anyone can have an address here, so the part after @ says nothing about the business
const SHARED = new Set(`gmail.com googlemail.com ymail.com rocketmail.com msn.com icloud.com me.com mac.com aol.com rediffmail.com rediff.com proton.me protonmail.com pm.me
  zoho.com zoho.in zohomail.com zohomail.in mail.com sify.com indiatimes.com in.com vsnl.com vsnl.net bsnl.in bsnl.co.in airtelmail.in dataone.in hey.com fastmail.com tutanota.com gov.in nic.in`.split(/\s+/));
const isShared = (d) => SHARED.has(d) || /^(yahoo|outlook|hotmail|live|gmx|yandex)\.[a-z.]+$/.test(d);
const domainOf = (e) => String(e).split('@')[1] || '';

// ---------- what they actually wrote ----------
export function stripQuoted(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trim()), out = [];
  const quoteFollows = (i) => { while (i < lines.length && !lines[i]) i++; return lines[i]?.startsWith('>'); };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('>') || /^(sent from my|get outlook for)\b/i.test(l)) continue;
    if (l === '--' || /^-{2,}\s*(original|forwarded) message\s*-{2,}$/i.test(l) || /^_{10,}$/.test(l)) break;
    if (/^\*?from:/i.test(l) && lines.slice(i + 1, i + 4).some(x => /^\*?(sent|date|to):/i.test(x))) break;
    // "On ... wrote:" in any language, sometimes over two lines
    const two = !l.endsWith(':') && lines[i + 1]?.endsWith(':') && /@|^on\b/i.test(l);
    if (l.endsWith(':') || two) {
      const next = i + (two ? 2 : 1);
      if (quoteFollows(next)) { i = next - 1; continue; }
      if (/^on\b.{5,400}\bwrote:$/i.test(two ? `${l} ${lines[i + 1]}` : l)) break;
    }
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Only short, plain opt-outs. Anything else is left for a person, and follow-ups stop either way.
const KEEP = /\b(don'?t|do not|never|not) (stop|unsubscribe|remove|opt)\b/;
const STOP = [/^(please |pls |plz |kindly )?stop( please)?$/, /\bunsubscribe\b/, /\bremove (me|us|my|our)\b/, /\bopt(ing)?[ -]?out\b/, /\btake (me|us) off\b/,
  /\bstop (sending|emailing|mailing|contacting|messaging|writing|spamming|this|these|it|all)\b/, /\b(don'?t|do not|never) (ever )?(e-?mail|mail|contact|message|spam)\b/,
  /\b(don'?t|do not|never) (ever )?(send|write)( to)? (me|us|any|more|e-?mails?|mails?|messages?)\b/];
export function isStop(text) {
  const plain = (s) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{M}\p{N}'\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const says = (s) => { const t = plain(s); return !!t && t.split(' ').length <= 12 && !KEEP.test(t) && STOP.some(re => re.test(t)); };
  const all = String(text || ''); // the paragraphs too, so a long signature doesn't hide a "stop"
  return !KEEP.test(plain(all.slice(0, 2000))) && (says(all) || all.trim().split(/\n\s*\n/).slice(0, 2).some(says));
}

// ---------- one email ----------
const NOTHING = { matched: false, leadKey: null, label: null };
const LEFT = `sent_at IS NOT NULL AND status IN ('sending','sent','unsure','failed')`;

export function processIncoming(O, m, { now = Date.now(), self = '' } = {}) {
  const { db } = O, from = String(m.from || '').toLowerCase();
  const byId = () => { for (const id of m.ids || []) { const r = db.prepare(`SELECT * FROM messages WHERE message_id=? AND ${LEFT}`).get(id); if (r) return r; } return null; };
  const byAddress = (a) => a && db.prepare(`SELECT * FROM messages WHERE to_email=? AND test=0 AND ${LEFT} ORDER BY sent_at DESC, id DESC LIMIT 1`).get(a);

  if (m.bounce) {
    const sent = byId() || byAddress(m.bounce.to); if (!sent) return NOTHING;
    // 5.4.5 is our own daily limit, not a bad address
    if (m.bounce.failed) recordBounce(O, sent.id, { now, hard: m.bounce.code.startsWith('5') && m.bounce.code !== '5.4.5' });
    return { matched: true, leadKey: sent.lead_key, label: 'bounce' };
  }
  if (!from.includes('@') || from === self.toLowerCase()) return NOTHING;
  const domain = domainOf(from), colleague = domain === domainOf(self.toLowerCase());
  let sent = byId();
  if (colleague && !sent?.test) return NOTHING; // the owner may answer a test email from the same domain
  sent ||= byAddress(from) || (!isShared(domain) && db.prepare(`SELECT * FROM messages WHERE substr(to_email, instr(to_email,'@')+1)=? COLLATE NOCASE AND test=0 AND ${LEFT} ORDER BY sent_at DESC, id DESC LIMIT 1`).get(domain));
  if (!sent) return NOTHING;

  const key = sent.lead_key, id = m.messageId || 'none:' + crypto.createHash('sha256').update(JSON.stringify([from, m.receivedAt, m.subject, m.text])).digest('hex');
  const had = db.prepare('SELECT label FROM replies WHERE message_id=?').get(id);
  if (had) return { matched: true, leadKey: key, label: had.label };

  const said = stripQuoted(m.text), subject = String(m.subject || '').replace(/^((re|fwd?):\s*)+/i, '');
  const label = m.auto || /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster)([+.@-]|$)/.test(from) ? 'auto' : isStop(said || subject) ? 'stop' : 'unsure';
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO replies (lead_key,message_id,in_reply_to,from_email,subject,body,received_at,label,label_source,test) VALUES (?,?,?,?,?,?,?,?,'code',?)`)
      .run(key, id, m.ids?.[0] || null, from, String(m.subject || '').slice(0, 500), (said || String(m.text || '').trim()).slice(0, MAX_BODY), m.receivedAt ?? now, label, sent.test);
    if (!sent.test && label !== 'auto') {
      const lead = db.prepare('SELECT email, phone FROM gmaps_leads WHERE key=?').get(key);
      if (label === 'stop') for (const who of [{ email: sent.to_email, phone: lead?.phone }, { email: from }, { email: lead?.email }]) if (who.email) addDnc(O, { ...who, reason: 'Asked us to stop', now });
      db.prepare(`UPDATE messages SET status='cancelled', error='they replied' WHERE lead_key=? AND kind IN ('followup1','followup2','followup3') AND status IN ('draft','manual','approved')`).run(key);
      db.prepare(`UPDATE gmaps_leads SET outreach_status='replied' WHERE key=? AND COALESCE(outreach_status,'new') IN ('new','drafted','contacted')`).run(key);
    }
    O.log({ action: sent.test ? 'test reply received' : 'reply received', leadKey: key, detail: { label } });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { matched: true, leadKey: key, label };
}

// ---------- the whole inbox ----------
// lastOkAt moves only when everything was read. Sending stops when it is over 15 minutes old.
export async function pollInbox({ O, mailer, now = Date.now }) {
  const save = (change) => O.setSetting('inbox', { ...O.getSetting('inbox', {}), ...change }), started = now();
  try {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const { messages, state, more } = await mailer.fetchNew(O.getSetting('inbox')?.state);
      for (const m of messages) {
        if (m.unreadable) O.log({ action: 'an email could not be read' });
        else processIncoming(O, m, { now: now(), self: mailer.address });
      }
      save({ state });
      if (!more) { save({ lastOkAt: started, error: null }); break; }
    }
    return { ok: true };
  } catch (e) {
    const known = e.kind ? e.message : 'Something went wrong while reading replies.';
    save({ error: e.kind === 'auth' ? "Couldn't sign in to the mailbox. Check the app password in the .env file." : known });
    if (!e.kind) console.error('Reading replies failed:', e.message);
    return { ok: false, kind: e.kind };
  }
}
