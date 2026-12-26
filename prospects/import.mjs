// prospects/import.mjs — turns the rows of a Semrush export into prospects, one for each website.
import { addDnc, related, websiteBlocks } from '../outreach/dnc.mjs';
import { together } from './db.mjs';
import { hasDetails, hideDetails } from './findings.mjs';
import { block } from './remove.mjs';
import { isBookingPage, plainLink, websiteOf } from './website.mjs';

const MAX_ROWS = 100_000, EXAMPLES = 5;
const text = (v, max) => (['string', 'number'].includes(typeof v) ? String(v).trim().slice(0, max) : '');

// Excel keeps a day as a number. A date in any other form is left empty, because 01/02 can be two different days.
function day(v) {
  if (typeof v === 'number') return v > 20_000 && v < 80_000 ? new Date((Math.floor(v) - 25_569) * 86400_000).toISOString().slice(0, 10) : null;
  return text(v, 40).match(/^\d{4}-\d\d-\d\d(?!\d)/)?.[0] ?? null;
}

// A list someone already went through. "Fits" becomes Maybe, because only a person looking at the website can say Fits.
const SAID = { maybe: 'maybe', 'not a fit': 'no', 'to check': 'new', '': 'new' };
function decisionOf(r) {
  const status = text(r.status, 60), known = SAID[status.toLowerCase()], note = [known === undefined ? `Marked "${status}" in the file.` : '', text(r.note, 900)].filter(Boolean).join(' '), group = text(r.group, 1).toUpperCase();
  return { decision: known ?? 'maybe', grp: /^[A-D]$/.test(group) ? group : null, note: hideDetails(note).trim() || null };
}

const saved = (link) => { const s = plainLink(link); return hasDetails(s) ? null : s; }; // a link that holds a phone number or email is left out

// Puts every row in exactly one group. Reads only.
function sort(O, rows) {
  if (!Array.isArray(rows) || !rows.length) return { error: 'There are no rows to import.' };
  if (rows.length > MAX_ROWS) return { error: 'A file can have at most 100,000 rows. Split it and import the parts.' };
  const skipped = { invalid: 0, notBooking: 0, platform: 0, dnc: 0, already: 0, repeated: 0 }, examples = { added: [] }, found = new Map(), blocked = websiteBlocks(O), toBlock = new Set();
  const known = O.db.prepare('SELECT 1 FROM prospects WHERE website=?'), verdict = new Map();
  const why = (site) => { if (!verdict.has(site)) verdict.set(site, blocked(site) ? 'dnc' : known.get(site) ? 'already' : ''); return verdict.get(site); };
  const show = (group, what) => { const list = examples[group] ??= []; if (what && list.length < EXAMPLES && !list.includes(what)) list.push(what); };
  const skip = (group, what) => { skipped[group]++; show(group, what); };
  for (const row of rows) {
    const r = row && typeof row === 'object' ? row : {}, address = text(r.source_url, 2000) || text(r.domain, 300), target = text(r.target_url, 2000);
    const { website, url, skip: no } = websiteOf(address);
    if (no === 'invalid') { skip('invalid', address.slice(0, 120)); continue; }
    if (website && /^do not contact$/i.test(text(r.status, 60))) { if (!blocked(website)) toBlock.add(website); skip('dnc', website); continue; }
    if (target && !isBookingPage(target)) { skip('notBooking', target.slice(0, 120)); continue; }
    if (no) { skip(no, address.slice(0, 120)); continue; }
    const reason = why(website); if (reason) { skip(reason, website); continue; }
    if (found.has(website)) { skip('repeated', website); continue; }
    found.set(website, { website, url, source_url: r.source_url ? saved(address) : null, target_url: target ? saved(target) : null,
      anchor: hideDetails(text(r.anchor, 300)) || null, country: text(r.country, 60) || null, last_seen: day(r.last_seen), ...decisionOf(r) });
    show('added', website);
  }
  const also = related([...toBlock]); for (const site of [...found.keys()]) if (also(site)) { found.delete(site); skipped.dnc++; } // its own, parent and subdomain rows go too
  const list = [...found.values()], decided = { maybe: list.filter(p => p.decision === 'maybe').length, no: list.filter(p => p.decision === 'no').length };
  return { found: list, toBlock, examples, counts: { rows: rows.length, added: list.length, skipped, ...(decided.maybe || decided.no ? { decided } : {}), ...(toBlock.size ? { blocking: toBlock.size } : {}) } };
}

export function previewRows(O, rows) {
  const s = sort(O, rows); return s.error ? s : { ...s.counts, examples: s.examples };
}

export function importRows(O, rows, user, { file = '', now = Date.now() } = {}) {
  const s = sort(O, rows); if (s.error) return s;
  const add = O.db.prepare(`INSERT INTO prospects (website,url,source_url,target_url,anchor,country,last_seen,decision,grp,note,reviewer,decided_at,imported_by,imported_at)
    VALUES (@website,@url,@source_url,@target_url,@anchor,@country,@last_seen,@decision,@grp,@note,@reviewer,@decided_at,@by,@at)`);
  together(O, () => {
    for (const domain of s.toBlock) addDnc(O, { domain, reason: 'Marked in an imported list', userId: user.id, now });
    for (const p of s.found) { const by = p.decision === 'new' ? null : user.id; add.run({ ...p, reviewer: by, decided_at: by && now, by: user.id, at: now }); }
  });
  for (const site of s.toBlock) { const had = O.db.prepare('SELECT id FROM prospects WHERE website=?').get(site); if (had) block(O, had.id, user, now, 'Marked in an imported list'); }
  O.log({ userId: user.id, action: 'prospects imported', detail: { file: text(file, 120), rows: s.counts.rows, added: s.counts.added } });
  return s.counts;
}
