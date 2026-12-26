// prospects/check.mjs — the background job that reads each imported website once and saves what it found.
import dns from 'node:dns/promises';
import { isDnc } from '../outreach/dnc.mjs';
import { change, log, one, settings, together } from './db.mjs';
import { textOf } from '../outreach/site.mjs';
import { cityOf, cleanPage, findings } from './findings.mjs';
import { linkedPages, openHome, siteOf, Stop } from './reader.mjs';

const DAY = 86400_000, KEEP = 30 * DAY, LANES = 5, LITTLE = 200; // characters
const WAITING = `check_status='waiting' AND decision NOT IN ('no','blocked')`;
const STOP_ALL = new Set(['forbidden', 'slow', 'captcha', 'login']); // the website asked us to stop, so nothing more is read

export const checksState = (O) => ({ on: settings(O).checks, waiting: O.db.prepare(`SELECT COUNT(*) n FROM prospects WHERE ${WAITING}`).get().n });
export function setChecks(O, on, user) { change(O, { checks: !!on }); log(O, user, on ? 'checks resumed' : 'checks paused'); return { ok: true }; }

const waitFor = (p) => (p.check_code === 'down' ? DAY : KEEP);
export const mayRecheck = (p, now = Date.now()) => p.check_status !== 'waiting' && !['no', 'blocked'].includes(p.decision) && now - p.checked_at >= waitFor(p);
export function recheck(O, id, user, now = Date.now()) {
  const p = one(O, id); if (!p) return { error: "Can't find that website." };
  if (p.check_status === 'waiting') return { error: 'This website is already waiting to be checked.' };
  if (['no', 'blocked'].includes(p.decision)) return { error: 'This website is marked as not a fit, so it is not checked.' };
  if (!mayRecheck(p, now)) return { error: waitFor(p) === DAY ? 'It did not open. You can try again tomorrow.' : 'Results are kept for 30 days, so we do not visit a website too often.' };
  O.db.prepare(`UPDATE prospects SET check_status='waiting' WHERE id=?`).run(p.id); log(O, user, 'check asked again', p.id); return { ok: true };
}

async function look(reader, p) {
  const pages = [], more = []; let stop = null;
  try {
    pages.push(await openHome(reader, p));
    for (const { url } of linkedPages(pages[0], siteOf(p))) {
      try { pages.push(await reader.open(url, siteOf(p))); } catch (e) { if (e instanceof Stop && STOP_ALL.has(e.code)) throw e; } // one page that is missing or not allowed is skipped
    }
  } catch (e) { if (!(e instanceof Stop)) throw e; stop = e; if (e.finding) more.push(e.finding); }
  const found = [...findings(pages), ...more];
  if (!stop && !found.length && pages.reduce((n, x) => n + textOf(x.html).length, 0) < LITTLE) stop = new Stop('empty', 'The website shows almost nothing to a program. Open it in a browser.');
  return { pages: pages.map(x => cleanPage(x.url)), found, stop };
}

function save(O, id, { pages, found, stop }, at) {
  together(O, () => {
    const p = one(O, id); if (!p || p.decision === 'blocked') return; // deleted or blocked while we were reading
    O.db.prepare('DELETE FROM prospect_findings WHERE prospect_id=?').run(id);
    const add = O.db.prepare('INSERT INTO prospect_findings (prospect_id,kind,value,page_url,quote) VALUES (?,?,?,?,?)'); for (const f of found) add.run(id, f.kind, f.value, f.page_url, f.quote);
    O.db.prepare('UPDATE prospects SET check_status=?, check_code=?, check_note=?, checked_at=?, pages_json=?, city=COALESCE(city,?) WHERE id=?')
      .run(stop ? 'by_hand' : 'done', stop?.code ?? null, stop?.message ?? null, at, JSON.stringify(pages), cityOf(found), id);
  });
}

const canReachInternet = async () => { try { await dns.lookup('meeticulous.com'); return true; } catch { return false; } };

export function makeChecker({ O, reader, online = canReachInternet, now = Date.now, lanes = LANES, report = console.error }) {
  const next = O.db.prepare(`SELECT id, website FROM prospects WHERE ${WAITING} ORDER BY decision='maybe' DESC, id`);
  async function once() {
    if (!settings(O).checks || !next.get() || !await online()) return;
    const taken = new Set(); let offline = false;
    const take = () => { for (const p of next.iterate()) if (!taken.has(p.id)) { taken.add(p.id); return p.id; } return null; };
    async function lane() {
      for (let id; !offline && settings(O).checks && (id = take());) {
        const p = one(O, id); if (!p) continue;
        if (isDnc(O, { domain: p.website })) { O.db.prepare(`UPDATE prospects SET decision='blocked' WHERE id=? AND decision<>'fits'`).run(id); continue; }
        try {
          const seen = await look(reader, p);
          if (seen.stop?.code === 'down' && !await online()) { offline = true; return; } // our fault, not theirs
          save(O, id, seen, now());
        } catch (e) { report('Website check:', p.website, e.message); save(O, id, { pages: [], found: [], stop: new Stop('down', 'The website could not be read.') }, now()); }
      }
    }
    await Promise.all(Array.from({ length: lanes }, lane));
  }
  let busy = null;
  return { run() { busy ??= once().finally(() => { busy = null; }); return busy; } };
}
