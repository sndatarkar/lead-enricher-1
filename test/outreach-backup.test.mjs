import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { backupNow, backupIfDue, makeBackups, needsUpgradeBackup, isLocalRequest } from '../outreach/backup.mjs';

const DAY = 86400_000;
const SUB = 'Leader-One backups';
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'leader-bk-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const w = makeWorld(); const app = path.join(root, 'app'), drive = path.join(root, 'My Drive');
  fs.mkdirSync(app); fs.mkdirSync(drive);
  const dir = path.join(app, 'backups');
  return { ...w, w, root, app, drive, dir, copies: path.join(drive, SUB), B: makeBackups({ db: w.db, O: w.O, dir, appDir: app, now: w.clock.now }) };
}
const countLeads = (file) => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare('SELECT COUNT(*) n FROM gmaps_leads').get().n; } finally { d.close(); } };

test('a backup opens and holds the leads', (t) => {
  const s = setup(t); seedLead(s.w);
  const file = backupNow(s.db, s.dir, s.clock.t);
  assert.equal(path.basename(file), 'leads-2026-12-23.db');
  assert.equal(countLeads(file), 1);
});
test('one backup for each India day, and the last 7 are kept', (t) => {
  const s = setup(t); seedLead(s.w);
  for (let i = 0; i < 9; i++) { assert.ok(backupIfDue(s.db, s.dir, s.clock.t)); assert.equal(backupIfDue(s.db, s.dir, s.clock.t + 1000), null); s.clock.add(DAY); }
  assert.deepEqual(fs.readdirSync(s.dir).sort(), ['25', '26', '27', '28', '29', '30', '31'].map(d => `leads-2026-12-${d}.db`));
});
test('the day changes at midnight in India, not UTC', (t) => {
  const s = setup(t);
  assert.match(backupNow(s.db, s.dir, Date.parse('2026-12-23T18:29:00Z')), /2026-12-23\.db$/);
  assert.match(backupNow(s.db, s.dir, Date.parse('2026-12-23T18:31:00Z')), /2026-12-24\.db$/);
});
test('backing up again the same day replaces that day with newer data', (t) => {
  const s = setup(t); seedLead(s.w); backupNow(s.db, s.dir, s.clock.t); seedLead(s.w);
  assert.equal(countLeads(backupNow(s.db, s.dir, s.clock.t)), 2);
  assert.equal(fs.readdirSync(s.dir).length, 1);
});
test('a failed backup leaves the earlier good one alone', (t) => {
  const s = setup(t); seedLead(s.w); const file = backupNow(s.db, s.dir, s.clock.t);
  const broken = { prepare() { throw new Error('disk full'); }, exec() { throw new Error('disk full'); } };
  assert.throws(() => backupNow(broken, s.dir, s.clock.t), /disk full/);
  assert.equal(countLeads(file), 1); assert.deepEqual(fs.readdirSync(s.dir), ['leads-2026-12-23.db']);
});
test('the copy made before an upgrade is separate and goes once 7 newer days exist', (t) => {
  const s = setup(t); backupNow(s.db, s.dir, s.clock.t, 'before-upgrade');
  assert.ok(fs.existsSync(path.join(s.dir, 'leads-2026-12-23-before-upgrade.db')));
  for (let i = 0; i < 7; i++) { s.clock.add(DAY); assert.ok(fs.readdirSync(s.dir).some(f => f.includes('upgrade'))); backupIfDue(s.db, s.dir, s.clock.t); }
  assert.equal(fs.readdirSync(s.dir).filter(f => f.includes('upgrade')).length, 0);
});
test('an upgrade backup is needed only for an older database that holds data', () => {
  const old = new DatabaseSync(':memory:'); assert.equal(needsUpgradeBackup(old), false);
  old.exec('CREATE TABLE gmaps_leads (key TEXT)'); assert.equal(needsUpgradeBackup(old), true);
  assert.equal(needsUpgradeBackup(makeWorld().db), false);
  const before = makeWorld().db; before.exec('ALTER TABLE users DROP COLUMN prospects'); assert.equal(needsUpgradeBackup(before), true, 'from before Prospects');
});

test('choosing a folder puts a copy there at once, in its own subfolder', async (t) => {
  const s = setup(t); seedLead(s.w);
  const st = await s.B.setFolder(s.drive);
  assert.equal(st.error, undefined); assert.equal(st.second.ok, true); assert.equal(st.folder, s.drive);
  assert.equal(countLeads(path.join(s.copies, 'leads-2026-12-23.db')), 1);
});
test('quotes around a pasted Windows path are removed', async (t) => {
  const s = setup(t); assert.equal((await s.B.setFolder(`"${s.drive}"`)).folder, s.drive);
});
test('unsafe or missing folders are refused and the old choice stays', async (t) => {
  const s = setup(t); await s.B.setFolder(s.drive);
  fs.writeFileSync(path.join(s.root, 'file.txt'), 'x');
  for (const bad of ['relative/folder', '\\\\server\\share', '//server/share', path.join(s.root, 'nope'), path.join(s.root, 'file.txt'), s.app, s.dir])
    assert.ok((await s.B.setFolder(bad)).error, bad);
  assert.equal(s.B.status().folder, s.drive);
});
test('second folder keeps 7 and never touches other files', async (t) => {
  const s = setup(t); await s.B.setFolder(s.drive);
  fs.writeFileSync(path.join(s.copies, 'leads-2020-01-01 my notes.db'), 'mine'); fs.writeFileSync(path.join(s.drive, 'leads-2020-01-01.db'), 'mine');
  for (let i = 0; i < 9; i++) { s.clock.add(DAY); await s.B.run(); }
  assert.equal(fs.readdirSync(s.copies).filter(f => /^leads-[\d-]+\.db$/.test(f)).length, 7);
  assert.ok(fs.existsSync(path.join(s.copies, 'leads-2020-01-01 my notes.db'))); assert.ok(fs.existsSync(path.join(s.drive, 'leads-2020-01-01.db')));
});
test('a missing drive keeps the PC copy, warns, is not recreated, and catches up later', async (t) => {
  const s = setup(t); await s.B.setFolder(s.drive); s.clock.add(DAY); fs.renameSync(s.drive, s.drive + '-off');
  await s.B.run();
  assert.ok(fs.existsSync(path.join(s.dir, 'leads-2026-12-24.db'))); assert.equal(fs.existsSync(s.drive), false);
  assert.equal(s.B.status().second.ok, false); assert.match(s.B.status().second.message, /can't find/i);
  fs.renameSync(s.drive + '-off', s.drive); s.clock.add(3600_000); await s.B.run();
  assert.equal(s.B.status().second.ok, true); assert.ok(fs.existsSync(path.join(s.copies, 'leads-2026-12-24.db')));
});
test('back up now refreshes both copies', async (t) => {
  const s = setup(t); await s.B.setFolder(s.drive); seedLead(s.w); await s.B.run({ force: true });
  assert.equal(countLeads(path.join(s.copies, 'leads-2026-12-23.db')), 1);
});
test('a failed PC backup is reported, not thrown', async (t) => {
  const s = setup(t); fs.writeFileSync(s.dir, 'a file where the folder should be');
  await s.B.run(); assert.equal(s.B.status().first.ok, false);
});
test('turning the second copy off stops copying and keeps old copies', async (t) => {
  const s = setup(t); await s.B.setFolder(s.drive); await s.B.setFolder(''); s.clock.add(DAY); await s.B.run();
  assert.equal(s.B.status().folder, ''); assert.deepEqual(fs.readdirSync(s.copies), ['leads-2026-12-23.db']);
});

test('backup settings answer only to this PC', () => {
  const req = (ip, host, origin) => ({ socket: { remoteAddress: ip }, headers: { host, ...(origin && { origin }) } });
  assert.equal(isLocalRequest(req('127.0.0.1', 'localhost:5178')), true);
  assert.equal(isLocalRequest(req('::1', '[::1]:5178', 'http://[::1]:5178')), true);
  assert.equal(isLocalRequest(req('::ffff:127.0.0.1', 'localhost:5178', 'http://localhost:5178')), true);
  assert.equal(isLocalRequest(req('192.168.1.9', 'localhost:5178')), false);
  assert.equal(isLocalRequest(req('127.0.0.1', 'evil.example:5178')), false);
  assert.equal(isLocalRequest(req('127.0.0.1', 'localhost:5178', 'https://evil.example')), false);
  assert.equal(isLocalRequest(req('127.0.0.1', 'localhost:5178', 'null')), false);
});
