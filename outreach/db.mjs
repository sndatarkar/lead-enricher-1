// outreach/db.mjs — tables for logins, drafts, replies, next steps and settings.
// Additive: lives in the same leads.db and never changes the lead or backlink tables.

const KINDS = ['first', 'followup1', 'followup2', 'followup3', 'reply', 'whatsapp'];
const STATUSES = ['draft', 'manual', 'approved', 'sending', 'sent', 'unsure', 'failed', 'cancelled', 'skipped'];
const list = (a) => a.map(x => `'${x}'`).join(',');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT, pass_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','gtm_engineer')), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS offers (id INTEGER PRIMARY KEY, name TEXT, brand TEXT, what TEXT, who TEXT, problems TEXT, claims TEXT,
  price TEXT, price_public INTEGER NOT NULL DEFAULT 0, link TEXT, cta TEXT, active INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS analyses (id INTEGER PRIMARY KEY, lead_key TEXT NOT NULL, offer_id INTEGER, second_offer_id INTEGER, strength TEXT, reason TEXT,
  missing_json TEXT, praise_json TEXT, complaints_json TEXT, facts_json TEXT, offer_version INTEGER, status TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_analyses_lead ON analyses(lead_key);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, lead_key TEXT NOT NULL, analysis_id INTEGER, offer_id INTEGER,
  kind TEXT NOT NULL CHECK (kind IN (${list(KINDS)})), to_email TEXT COLLATE NOCASE, subject TEXT, body TEXT,
  status TEXT NOT NULL CHECK (status IN (${list(STATUSES)})), test INTEGER NOT NULL DEFAULT 0, message_id TEXT, in_reply_to TEXT,
  due_at INTEGER, approved_by INTEGER, approved_at INTEGER, sent_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0, next_try_at INTEGER, error TEXT,
  edited INTEGER NOT NULL DEFAULT 0, rewrites INTEGER NOT NULL DEFAULT 0, warnings_ack INTEGER NOT NULL DEFAULT 0, skip_reason TEXT);
CREATE INDEX IF NOT EXISTS idx_messages_lead ON messages(lead_key);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
-- last line of defence: the database itself refuses a second real first email to an address
CREATE UNIQUE INDEX IF NOT EXISTS one_first_per_address ON messages(to_email) WHERE kind='first' AND test=0 AND status IN ('sending','sent','unsure');
CREATE TABLE IF NOT EXISTS replies (id INTEGER PRIMARY KEY, lead_key TEXT, message_id TEXT UNIQUE, in_reply_to TEXT, from_email TEXT, subject TEXT, body TEXT,
  received_at INTEGER, label TEXT, label_source TEXT, handled_at INTEGER, for_owner INTEGER NOT NULL DEFAULT 0, test INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_replies_lead ON replies(lead_key);
CREATE TABLE IF NOT EXISTS dnc (id INTEGER PRIMARY KEY, email TEXT COLLATE NOCASE, phone TEXT, reason TEXT, added_by INTEGER, ts INTEGER);
CREATE INDEX IF NOT EXISTS idx_dnc_email ON dnc(email);
CREATE INDEX IF NOT EXISTS idx_dnc_phone ON dnc(phone);
CREATE TABLE IF NOT EXISTS next_steps (id INTEGER PRIMARY KEY, lead_key TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('call','meeting','quote','other')),
  note TEXT, due_at INTEGER NOT NULL, user_id INTEGER, done_at INTEGER, created_by INTEGER);
CREATE TABLE IF NOT EXISTS mail_domains (domain TEXT PRIMARY KEY, result TEXT NOT NULL, checked_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS erased (key_hash TEXT PRIMARY KEY, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT NOT NULL, lead_key TEXT, detail_json TEXT, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS api_usage (id INTEGER PRIMARY KEY, purpose TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, ts INTEGER NOT NULL);
`;

// Someone who said no to Prospects stays blocked, whatever part of the app asks
const KEEP_BLOCKS = ['DELETE', 'UPDATE'].map(what => `CREATE TRIGGER IF NOT EXISTS dnc_no_${what.toLowerCase()} BEFORE ${what} ON dnc WHEN OLD.domain IS NOT NULL OR OLD.email_hash IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'an entry on the do-not-contact list stays there'); END;`).join('\n');

// SQLite can't change a list of allowed values, so the table is copied into a new one. All or nothing.
const KNOWS_ALL = (db) => db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='messages'`).get().sql.includes(`'followup3'`);
function allowFollowup3(db) {
  if (KNOWS_ALL(db)) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!KNOWS_ALL(db)) { // the app and the Claude connector may both be starting
      const { sql } = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='messages'`).get();
      db.exec(sql.replace(/^CREATE TABLE "?messages"?/, 'CREATE TABLE messages_new').replace(`'followup2',`, `'followup2','followup3',`));
      db.exec('INSERT INTO messages_new SELECT * FROM messages; DROP TABLE messages; ALTER TABLE messages_new RENAME TO messages');
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  db.exec(SCHEMA); // its indexes went with the old table
}

export function initOutreach(db, now = Date.now) {
  db.exec('PRAGMA busy_timeout=3000'); // the app and the Claude connector share this file
  db.exec(SCHEMA);
  // columns added after a table first shipped
  const has = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
  if (!has('users', 'prospects')) db.exec('ALTER TABLE users ADD COLUMN prospects INTEGER NOT NULL DEFAULT 0'); // may open Prospects
  if (!has('dnc', 'domain')) db.exec('ALTER TABLE dnc ADD COLUMN domain TEXT COLLATE NOCASE');
  if (!has('dnc', 'email_hash')) db.exec('ALTER TABLE dnc ADD COLUMN email_hash TEXT');
  db.exec(KEEP_BLOCKS);
  if (!db.prepare('PRAGMA table_info(messages)').all().some(c => c.name === 'bounced_at')) db.exec('ALTER TABLE messages ADD COLUMN bounced_at INTEGER');
  allowFollowup3(db);
  if (!db.prepare('PRAGMA table_info(replies)').all().some(c => c.name === 'test')) db.exec('ALTER TABLE replies ADD COLUMN test INTEGER NOT NULL DEFAULT 0');
  // most leads have no email, so finding who to write to shouldn't read them all
  db.exec(`CREATE INDEX IF NOT EXISTS idx_gmaps_email ON gmaps_leads(email) WHERE email<>''`);
  const get = db.prepare('SELECT value_json FROM settings WHERE key=?');
  const put = db.prepare('INSERT INTO settings (key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json');
  const add = db.prepare('INSERT INTO activity (user_id,action,lead_key,detail_json,ts) VALUES (?,?,?,?,?)');
  return {
    db,
    getSetting(key, fallback) { const r = get.get(key); return r ? JSON.parse(r.value_json) : fallback; },
    setSetting(key, value) { put.run(key, JSON.stringify(value)); },
    log({ userId = null, action, leadKey = null, detail = null }) { add.run(userId, action, leadKey, detail && JSON.stringify(detail), now()); },
  };
}
