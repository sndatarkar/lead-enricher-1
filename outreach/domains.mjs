// outreach/domains.mjs — can this address's domain receive mail at all?
import dns from 'node:dns/promises';

const FRESH = 30 * 86400_000;
const domainOf = (email) => String(email).split('@').pop().toLowerCase();
const NOTHING = new Set(['ENODATA', 'ENOTFOUND']); // a real answer: there is no such record

export const defaultResolver = () => new dns.Resolver({ timeout: 5000, tries: 2 });

// the remembered answer, or null when we have to ask
export function knownDomain(O, email, now) {
  const r = O.db.prepare('SELECT result, checked_at FROM mail_domains WHERE domain=?').get(domainOf(email));
  return r && now - r.checked_at < FRESH ? r.result : null;
}

async function ask(resolver, domain) {
  const look = async (type) => { try { return await resolver[type](domain); } catch (e) { if (NOTHING.has(e.code)) return []; throw e; } };
  try {
    const mx = await look('resolveMx');
    if (mx.length) return mx.some(r => r.exchange && r.exchange !== '.') ? 'yes' : 'no'; // an empty MX means "no mail here"
    return (await look('resolve4')).length || (await look('resolve6')).length ? 'yes' : 'no';
  } catch { return 'unknown'; }
}

export async function checkMailDomain(O, email, { resolver = defaultResolver(), now = Date.now() } = {}) {
  const known = knownDomain(O, email, now); if (known) return known;
  const result = await ask(resolver, domainOf(email));
  if (result !== 'unknown') O.db.prepare('INSERT INTO mail_domains (domain,result,checked_at) VALUES (?,?,?) ON CONFLICT(domain) DO UPDATE SET result=excluded.result, checked_at=excluded.checked_at').run(domainOf(email), result, now);
  return result;
}
