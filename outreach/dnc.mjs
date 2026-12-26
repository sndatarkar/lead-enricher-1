// outreach/dnc.mjs — people we must never contact again, by email, phone or website. Mailer and Prospects share it.
import crypto from 'node:crypto';
import { websiteOf } from '../prospects/website.mjs';

const mail = (e) => String(e || '').trim().toLowerCase();
const last10 = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };

// A website is blocked by its own entry, by one for its subdomain or parent, or by an email address at it.
// The list is read once, so a large import can ask about every website.
const family = (site) => { const out = [site]; for (let i; (i = site.indexOf('.')) >= 0;) out.push(site = site.slice(i + 1)); return out; };
const byEmail = (O) => O.db.prepare(`SELECT email FROM dnc WHERE email LIKE '%_@_%'`).all().map(r => r.email.toLowerCase().split('@').pop());
const bySite = (O) => O.db.prepare('SELECT domain FROM dnc WHERE domain IS NOT NULL').all().map(r => r.domain);
export function related(domains, alone = []) {
  const sites = new Set([...domains, ...alone]), parents = new Set(domains.flatMap(family));
  return (site) => parents.has(site) || family(site).some(x => sites.has(x));
}
export const websiteBlocks = (O) => related(bySite(O), byEmail(O));

const find = (O, email, phone) => O.db.prepare(`SELECT id FROM dnc WHERE (?1<>'' AND email=?1) OR (?2<>'' AND phone=?2) LIMIT 1`).get(email, phone);
// Someone whose details were deleted is remembered only as a keyed hash of their email. The key is made once and
// stays in leads.db, so a restored backup still knows them.
function hashOf(O, email, make = false) {
  let key = O.getSetting('dncKey'); if (!key && make) O.setSetting('dncKey', key = crypto.randomBytes(32).toString('hex'));
  return key && email ? crypto.createHmac('sha256', key).update(email).digest('hex') : null;
}
export function isDnc(O, { email, phone, domain } = {}) {
  const site = websiteOf(domain).website, e = mail(email), hash = hashOf(O, e);
  return !!find(O, e, last10(phone)) || (!!hash && !!O.db.prepare('SELECT 1 FROM dnc WHERE email_hash=?').get(hash)) || (!!site && websiteBlocks(O)(site))
    || (e.includes('@') && related(bySite(O))(e.split('@').pop())); // an address at a blocked website
}

// hide: keep only a hash of the email address, not the address
export function addDnc(O, { email, phone, domain, hide = false, reason = '', userId = null, now = Date.now() }) {
  const whole = mail(email), e = hide ? null : whole || null, h = hide ? hashOf(O, whole, true) : null, p = last10(phone) || null, d = websiteOf(domain).website || null;
  if (!e && !h && !p && !d) throw new Error('Enter an email address, a phone number or a website.');
  const had = O.db.prepare('SELECT id FROM dnc WHERE email IS ? AND email_hash IS ? AND phone IS ? AND domain IS ?').get(e, h, p, d);
  if (had) return had.id;
  const id = Number(O.db.prepare('INSERT INTO dnc (email,email_hash,phone,domain,reason,added_by,ts) VALUES (?,?,?,?,?,?,?)').run(e, h, p, d, reason, userId, now).lastInsertRowid);
  O.log({ userId, action: 'do not contact added', detail: { id, reason } });
  return id;
}

export function removeDnc(O, id, user) {
  if (user?.role !== 'owner') return { error: 'Only the owner can remove this.' };
  const row = O.db.prepare('SELECT domain, email_hash FROM dnc WHERE id=?').get(Number(id) || 0);
  if (row?.domain || row?.email_hash) return { error: "This entry can't be removed from the list." };
  if (!O.db.prepare('DELETE FROM dnc WHERE id=?').run(Number(id) || 0).changes) return { error: "Can't find that entry." };
  O.log({ userId: user.id, action: 'do not contact removed', detail: { id: Number(id) } });
  return { ok: true };
}
export const listDnc = (O) => O.db.prepare('SELECT * FROM dnc ORDER BY id DESC').all();
