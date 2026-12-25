// Shared set-up for the outreach tests: a throwaway in-memory database and a clock you can move.
import { DatabaseSync } from 'node:sqlite';
import { initGmaps } from '../../gmaps/db.mjs';
import { initOutreach } from '../../outreach/db.mjs';
import { initPoster } from '../../poster/db.mjs';

export function makeWorld({ now = Date.parse('2026-12-23T06:00:00Z') } = {}) {
  const clock = { t: now, now: () => clock.t, add: (ms) => { clock.t += ms; } };
  const db = new DatabaseSync(':memory:');
  const q = initGmaps(db);
  const O = initOutreach(db, clock.now); initPoster(O);
  return { db, q, O, clock };
}

let n = 0;
export function seedLead({ db }, overrides = {}) {
  const lead = { key: 'lead' + (++n), name: 'Sample Clinic', email: `hello${n}@clinic.in`, outreach_status: 'new', ...overrides };
  const cols = Object.keys(lead);
  db.prepare(`INSERT INTO gmaps_leads (${cols}) VALUES (${cols.map(() => '?')})`).run(...Object.values(lead));
  return lead.key;
}
