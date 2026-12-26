// prospects/db.mjs — Prospects' tables in leads.db. The do-not-contact list is Mailer's, shared.
// SQLite has no access rules of its own, so triggers refuse what must never happen, whoever asks.
import { STARTERS } from './starters.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS prospects (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- never used twice, so a deleted person's log and late findings can't land on someone else
  website TEXT NOT NULL UNIQUE COLLATE NOCASE, -- the host, or host and name on a shared host
  url TEXT NOT NULL, source_url TEXT, target_url TEXT, anchor TEXT, country TEXT, last_seen TEXT, -- as Semrush gave them
  imported_by INTEGER, imported_at INTEGER NOT NULL,
  check_status TEXT NOT NULL DEFAULT 'waiting' CHECK (check_status IN ('waiting','done','by_hand')), check_code TEXT, check_note TEXT, checked_at INTEGER, pages_json TEXT,
  decision TEXT NOT NULL DEFAULT 'new' CHECK (decision IN ('new','fits','maybe','no','blocked')), grp TEXT CHECK (grp IN ('A','B','C','D')), city TEXT, note TEXT,
  reviewer INTEGER, decided_at INTEGER,
  ended TEXT CHECK (ended IN ('replied','expired')), ended_at INTEGER); -- why no more emails go out
CREATE INDEX IF NOT EXISTS idx_prospects_decision ON prospects(decision);
CREATE TABLE IF NOT EXISTS prospect_findings (id INTEGER PRIMARY KEY, prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('calendly','price','india','payment','people')), value TEXT NOT NULL, page_url TEXT NOT NULL, quote TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_prospect_findings ON prospect_findings(prospect_id);
CREATE TABLE IF NOT EXISTS prospect_contacts (prospect_id INTEGER PRIMARY KEY REFERENCES prospects(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE, source_url TEXT NOT NULL, found_at INTEGER NOT NULL, confirmed_by INTEGER NOT NULL,
  first_name TEXT, service TEXT, price TEXT, payment_step TEXT);
CREATE TABLE IF NOT EXISTS prospect_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, number INTEGER NOT NULL CHECK (number IN (1,2,3)), subject TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prospect_emails (id INTEGER PRIMARY KEY AUTOINCREMENT, prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number IN (1,2,3)), subject TEXT, body TEXT, -- emptied when the person's details are deleted
  status TEXT NOT NULL CHECK (status IN ('draft','approved','sent')), created_by INTEGER, approved_by INTEGER, approved_at INTEGER, copied_at INTEGER, sent_by INTEGER, sent_at INTEGER,
  UNIQUE (prospect_id, number)); -- never two first emails to one person
CREATE INDEX IF NOT EXISTS idx_dnc_domain ON dnc(domain);
CREATE INDEX IF NOT EXISTS idx_dnc_hash ON dnc(email_hash);

-- a blocked website and its subdomains can't be added
CREATE TRIGGER IF NOT EXISTS prospects_not_blocked BEFORE INSERT ON prospects WHEN EXISTS (
  WITH RECURSIVE part(x) AS (SELECT lower(NEW.website) UNION ALL SELECT substr(x, instr(x,'.')+1) FROM part WHERE instr(x,'.')>0)
  SELECT 1 FROM part JOIN dnc ON dnc.domain=part.x)
  BEGIN SELECT RAISE(ABORT, 'on the do-not-contact list'); END;
-- no contact details and no emails before a person chose "Fits", or for a blocked website
${['contacts', 'emails'].flatMap(t => ['INSERT', 'UPDATE'].map(what => `CREATE TRIGGER IF NOT EXISTS prospect_${t}_${what.toLowerCase()} BEFORE ${what} ON prospect_${t}
  WHEN ${t === 'emails' && what === 'UPDATE' ? 'NEW.body IS NOT NULL AND ' : ''}(SELECT decision FROM prospects WHERE id=NEW.prospect_id) IS NOT 'fits' OR ${t === 'emails' && what === 'UPDATE' ? 'NEW.body IS NOT NULL AND ' : ''}EXISTS (SELECT 1 FROM prospects p JOIN dnc ON dnc.domain=lower(p.website) WHERE p.id=NEW.prospect_id)
  BEGIN SELECT RAISE(ABORT, 'only after a person chose Fits, and never for someone on the do-not-contact list'); END;`)).join('\n')}
-- and "Fits" can't be taken away while the details are still there
CREATE TRIGGER IF NOT EXISTS prospects_keep_fits BEFORE UPDATE OF decision ON prospects WHEN NEW.decision<>'fits' AND EXISTS (SELECT 1 FROM prospect_contacts WHERE prospect_id=NEW.id)
  BEGIN SELECT RAISE(ABORT, 'delete the contact details first'); END;
`;

export function initProspects(O) {
  O.db.exec('PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON'); // secure_delete: deleted details are overwritten in the file, not only unlinked
  O.db.exec(SCHEMA);
  if (!O.getSetting('prospectStarters')) { // once, so a deleted starter stays deleted
    const add = O.db.prepare('INSERT INTO prospect_templates (name,number,subject,body) VALUES (?,?,?,?)'); for (const t of STARTERS) add.run(t.name, t.number, t.subject, t.body); O.setSetting('prospectStarters', true);
  }
}

export const settings = (O) => ({ checks: true, senderName: '', business: 'Meeticulous, a product of Rajmudra Media LLP', address: 'Eureka Coworking, 2nd Floor, Mate Square, Nagpur, MH - 22', signature: '', ...O.getSetting('prospects', {}) });
export const change = (O, what) => O.setSetting('prospects', { ...O.getSetting('prospects', {}), ...what });
export const one = (O, id) => O.db.prepare('SELECT * FROM prospects WHERE id=?').get(Number(id) || 0);
export const findingsOf = (O, id) => O.db.prepare('SELECT kind, value, page_url, quote FROM prospect_findings WHERE prospect_id=? ORDER BY id').all(id);
// Who did what to whom. Never the details themselves.
export const log = (O, user, action, id, detail) => O.log({ userId: user?.id ?? null, action: 'prospect ' + action, leadKey: id ? 'prospect:' + id : null, detail });
export function together(O, work) {
  O.db.exec('BEGIN IMMEDIATE');
  try { const r = work(); O.db.exec('COMMIT'); return r; } catch (e) { if (O.db.isTransaction) O.db.exec('ROLLBACK'); throw e; }
}
