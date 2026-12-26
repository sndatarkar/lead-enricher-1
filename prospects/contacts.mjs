// prospects/contacts.mjs — one person's published email address, found on their own website and confirmed by a reviewer.
import { isDnc } from '../outreach/dnc.mjs';
import { dropHidden } from '../outreach/site.mjs';
import { isUsableEmail } from '../outreach/policy.mjs';
import { htmlToText } from '../outreach/text.mjs';
import { log, one, together } from './db.mjs';
import { linkedPages, openHome, siteOf, Stop } from './reader.mjs';
import { contactOf } from './remove.mjs';
export { expire } from './remove.mjs';

const HOUR = 3600_000, WHERE = { contact: 'Contact page', about: 'About page', footer: 'Footer' };
const EMAIL = /[a-z0-9_%+-]{1,64}(?:\.[a-z0-9_%+-]{1,64}){0,5}@(?:[a-z0-9-]{1,63}\.){1,5}[a-z]{2,24}/gi;
const HIDDEN = /data-cfemail|\/cdn-cgi\/l\/email-protection/i; // the website hides its address from programs, and we leave it hidden

export function footerOf(html) {
  const at = html.toLowerCase().lastIndexOf('<footer'); if (at >= 0) return html.slice(at);
  const m = /<(?:div|section)\b[^>]{0,300}?\b(?:id|class)=["'][^"']{0,200}\bfooter/i.exec(html); return m ? html.slice(m.index) : '';
}
export function emailsIn(html) {
  const plain = dropHidden(html, ['<!--']), links = [...plain.matchAll(/href=["']mailto:([^"'?<>\s]{3,200})/gi)].map(m => { try { return decodeURIComponent(m[1]); } catch { return ''; } });
  return [...new Set([...(htmlToText(plain).match(EMAIL) || []), ...links].map(e => e.trim().toLowerCase()).filter(isUsableEmail))];
}

const may = (O, p) => !p ? "Can't find that website." : isDnc(O, { domain: p.website }) ? 'This website is on the do-not-contact list.' : p.ended === 'expired' ? 'Six months passed without a reply, so this person is not written to again.' : p.decision !== 'fits' ? 'Choose "Fits" first. An email is looked for only after that.' : '';

export function makeFinder({ O, reader, now = Date.now }) {
  const offered = new Map(); let busy = false; // what was found stays in memory until a person confirms it
  async function look(p) {
    const site = siteOf(p), parts = []; let note;
    const home = await openHome(reader, p); parts.push({ sort: 'footer', url: home.url, html: footerOf(home.html) });
    for (const { name, url } of linkedPages(home, site, ['about', 'contact'])) {
      try { parts.push({ sort: name, ...await reader.open(url, site) }); } catch (e) { if (!(e instanceof Stop)) continue; if (['forbidden', 'slow', 'captcha', 'login'].includes(e.code)) { note = e.message; break; } }
    }
    const order = Object.keys(WHERE), found = [];
    for (const part of parts.sort((a, b) => order.indexOf(a.sort) - order.indexOf(b.sort))) for (const email of emailsIn(part.html)) if (!found.some(f => f.email === email) && !isDnc(O, { email })) found.push({ email, page_url: part.url, where: WHERE[part.sort] });
    return { found: found.slice(0, 10), hidden: !found.length && parts.some(x => HIDDEN.test(x.html)), ...(note && { note }) };
  }
  return {
    async find(id, user) {
      const p = one(O, id), no = may(O, p); if (no) return { error: no };
      if (busy) return { error: 'Another website is being searched. Try again in a minute.' };
      busy = true;
      try { const r = await look(p); offered.set(p.id, { at: now(), found: r.found }); log(O, user, 'email looked for', p.id, { found: r.found.length }); return r; }
      catch (e) { return { error: e instanceof Stop ? e.message : 'The website could not be read.' }; } finally { busy = false; }
    },
    confirm(id, email, user) {
      const p = one(O, id), no = may(O, p); if (no) return { error: no };
      const want = String(email ?? '').trim().toLowerCase(), o = offered.get(p.id), f = o && now() - o.at < HOUR && o.found.find(x => x.email === want);
      if (isDnc(O, { email: want })) return { error: 'This address is on the do-not-contact list.' };
      if (!f) return { error: 'This address was not found on the website. Click "Find published email" again.' };
      const other = O.db.prepare('SELECT prospect_id FROM prospect_contacts WHERE email=?').get(want); if (other && other.prospect_id !== p.id) return { error: 'This address is already saved for another website.' };
      if (contactOf(O, p.id) && O.db.prepare('SELECT 1 FROM prospect_emails WHERE prospect_id=? AND copied_at IS NOT NULL').get(p.id)) return { error: 'You have already written to this person, so the address stays as it is.' };
      together(O, () => { O.db.prepare(`INSERT INTO prospect_contacts (prospect_id,email,source_url,found_at,confirmed_by) VALUES (?,?,?,?,?)
        ON CONFLICT(prospect_id) DO UPDATE SET email=excluded.email, source_url=excluded.source_url, found_at=excluded.found_at, confirmed_by=excluded.confirmed_by`).run(p.id, want, f.page_url, o.at, user.id); log(O, user, 'email saved', p.id); });
      offered.delete(p.id); return { ok: true };
    },
  };
}

const FIELDS = { first_name: 60, service: 120, price: 40, payment_step: 200 };
export function saveDetails(O, id, b, user) {
  const p = one(O, id), no = may(O, p); if (no) return { error: no }; if (!contactOf(O, p.id)) return { error: 'Save an email address first.' };
  const v = Object.fromEntries(Object.keys(FIELDS).map(k => [k, String(b?.[k] ?? '').replace(/\s+/g, ' ').trim()]));
  if (Object.entries(FIELDS).some(([k, max]) => v[k].length > max)) return { error: 'One of these is too long.' };
  O.db.prepare('UPDATE prospect_contacts SET first_name=?, service=?, price=?, payment_step=? WHERE prospect_id=?').run(v.first_name || null, v.service || null, v.price || null, v.payment_step || null, p.id);
  log(O, user, 'details edited', p.id); return { ok: true };
}
