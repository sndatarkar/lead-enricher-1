// outreach/backup.mjs — daily copy of leads.db on this PC, plus an optional second
// copy in a folder the owner picks (for example a Google Drive folder).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const KEEP = 7;
const SUBFOLDER = 'Leader-One backups';
const DAILY = /^leads-(\d{4}-\d\d-\d\d)\.db$/;
const UPGRADE = /^leads-(\d{4}-\d\d-\d\d)-before-upgrade\.db$/;
const PARTIAL = /^leads-\d{4}-\d\d-\d\d(-before-upgrade)?\.db\.partial$/;

const indiaDate = (ts) => new Date(ts + 5.5 * 3600_000).toISOString().slice(0, 10);
const fileFor = (ts) => `leads-${indiaDate(ts)}.db`;
const dailies = (names) => names.filter(f => DAILY.test(f)).sort();

// Our files that are no longer needed. Anything we did not name ourselves is never listed.
function outdated(names) {
  const days = dailies(names), keep = days.slice(-KEEP), old = days.slice(0, -KEEP);
  if (keep.length === KEEP) old.push(...names.filter(f => UPGRADE.test(f) && f.match(UPGRADE)[1] < keep[0].match(DAILY)[1]));
  return old;
}

export function backupNow(db, dir, now = Date.now(), label = '') {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, label ? `leads-${indiaDate(now)}-${label}.db` : fileFor(now)), partial = file + '.partial';
  // build and check beside the old copy, then swap, so a failure never harms a good backup
  try {
    fs.rmSync(partial, { force: true });
    db.prepare('VACUUM INTO ?').run(partial);
    const copy = new DatabaseSync(partial, { readOnly: true });
    try { if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('backup check failed'); } finally { copy.close(); }
    fs.renameSync(partial, file);
  } finally { fs.rmSync(partial, { force: true }); }
  for (const f of outdated(fs.readdirSync(dir))) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

export function backupIfDue(db, dir, now = Date.now()) {
  return fs.existsSync(path.join(dir, fileFor(now))) ? null : backupNow(db, dir, now);
}

// true for a database from before the outreach tables, the last follow-up or Prospects
export function needsUpgradeBackup(db) {
  const has = (t) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(t);
  return has('gmaps_leads') && (!has('messages') || !db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='messages'`).get().sql.includes(`'followup3'`)
    || !db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'prospects'));
}

const isDir = async (p) => { try { return (await fsp.stat(p)).isDirectory(); } catch { return false; } };

export function makeBackups({ db, O, dir, appDir, now = Date.now }) {
  let queue = Promise.resolve();
  const inOrder = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  const folder = () => O.getSetting('backupFolder', '');

  async function copyOut(force) {
    const parent = folder(); if (!parent) return;
    const save = (r) => O.setSetting('backupSecond', { ...r, at: now() });
    // the chosen folder must already exist: creating it could write to the wrong place when a drive is unplugged
    if (!await isDir(parent)) return save({ ok: false, message: "Can't find the folder. Check that Google Drive is running or the drive is plugged in." });
    const name = fileFor(now()), from = path.join(dir, name), to = path.join(parent, SUBFOLDER), target = path.join(to, name);
    try {
      if (!force && O.getSetting('backupSecond')?.ok && fs.existsSync(target)) return;
      await fsp.mkdir(to, { recursive: true });
      for (const f of await fsp.readdir(to)) if (PARTIAL.test(f)) await fsp.rm(path.join(to, f), { force: true });
      await fsp.copyFile(from, target + '.partial');
      if ((await fsp.stat(target + '.partial')).size !== (await fsp.stat(from)).size) throw new Error('copy is incomplete');
      await fsp.rename(target + '.partial', target);
      for (const f of outdated(await fsp.readdir(to))) await fsp.rm(path.join(to, f), { force: true });
      save({ ok: true });
    } catch (e) { save({ ok: false, message: `Couldn't save the second copy (${e.code || e.message}).` }); }
  }

  async function runOnce({ force = false } = {}) {
    try {
      const made = force ? backupNow(db, dir, now()) : backupIfDue(db, dir, now());
      if (made) O.setSetting('backupFirst', { ok: true, at: now() });
      else if (O.getSetting('backupFirst')?.ok === false) O.setSetting('backupFirst', { ok: true, at: fs.statSync(path.join(dir, fileFor(now()))).mtimeMs });
      await copyOut(force || !!made);
    } catch (e) { O.setSetting('backupFirst', { ok: false, at: now(), message: `Couldn't save a backup on this PC (${e.code || e.message}).` }); }
  }

  function status() {
    let count = 0; try { count = dailies(fs.readdirSync(dir)).length; } catch { /* no backups yet */ }
    return { first: O.getSetting('backupFirst', null), count, folder: folder(), second: folder() ? O.getSetting('backupSecond', null) : null };
  }

  async function setFolder(input, userId = null) {
    const want = String(input ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
    if (want) {
      if (/^[\\/]{2}/.test(want)) return { error: 'Choose a folder on this PC, not a network address.' };
      if (!path.isAbsolute(want)) return { error: 'Enter the full folder path, such as G:\\My Drive.' };
      if (!await isDir(want)) return { error: "Can't find that folder. Check the path and that Google Drive is running." };
      const rel = path.relative(await fsp.realpath(appDir), await fsp.realpath(want));
      if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) return { error: "Choose a folder outside the app's own folder." };
    }
    if (want !== folder()) O.setSetting('backupSecond', null);
    O.setSetting('backupFolder', want);
    O.log({ userId, action: want ? 'backup folder set' : 'backup folder removed' });
    if (want) await runOnce({ force: true });
    return status();
  }

  return { run: (o) => inOrder(() => runOnce(o)), setFolder: (f, userId) => inOrder(() => setFolder(f, userId)), status };
}

// The folder setting writes the whole lead list to disk, so only a browser on this PC may
// touch it. Checking Host and Origin also stops other websites open in that browser.
export function isLocalRequest(req) {
  const local = (h) => ['localhost', '127.0.0.1', '[::1]'].includes(h);
  const name = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return false;
  if (!local(name('http://' + req.headers.host))) return false;
  const o = req.headers.origin;
  return o === undefined || o === 'http://' + req.headers.host;
}
