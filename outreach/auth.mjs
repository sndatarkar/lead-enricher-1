// outreach/auth.mjs — people, passwords, sessions, and what each role may open.
import crypto from 'node:crypto';

const DAY = 86400_000, SESSION_MS = 30 * DAY, LOCK_MS = 15 * 60_000, TRIES = 5;
const COOKIE = 'leader_session';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 32).toString('hex')}`;
}
const checkPassword = (password, stored) => same(hashPassword(password, stored.split('$')[1]), stored);
const NO_ONE = hashPassword(crypto.randomBytes(16).toString('hex')); // unknown names take as long as real ones

const passwordError = (password, username) => password.length < 10 ? 'Use a password of at least 10 characters.'
  : password.toLowerCase() === username.toLowerCase() ? "The password can't be the same as the username." : '';

export const sessionCookie = (token) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? SESSION_MS / 1000 : 0}`;
const tokenIn = (header) => (String(header || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`)) || [])[1];

export function makeAuth(O, { now = Date.now } = {}) {
  const { db } = O;
  const publicUser = (u) => u && { id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active, prospects: !!u.prospects };
  const byId = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(Number(id) || 0);
  const byName = (n) => db.prepare('SELECT * FROM users WHERE username=?').get(n);
  const endSessions = (id) => db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);

  // letters and digits that are hard to mix up; lives only in memory and the app's own window
  const setupCode = Array.from({ length: 10 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[crypto.randomInt(31)]).join('').replace(/^.{5}/, '$&-');

  const tries = new Map(); // name -> { n, at }
  const locked = (k) => { const t = tries.get(k); if (t && now() - t.at > LOCK_MS) tries.delete(k); return (tries.get(k)?.n || 0) >= TRIES; };
  const miss = (k) => { if (tries.size > 1000) for (const x of [...tries.keys()]) locked(x); tries.set(k, { n: (tries.get(k)?.n || 0) + 1, at: now() }); };
  const LOCKED = { error: 'Too many tries. Wait 15 minutes, then try again.' };

  function add({ username, name, password, role }) {
    username = String(username || '').trim(); name = String(name || '').trim(); password = String(password || '');
    if (!name) return { error: 'Enter a name.' };
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) return { error: 'Use 3 to 30 letters, numbers, dots or dashes for the username.' };
    if (!['owner', 'gtm_engineer'].includes(role)) return { error: 'Choose a role.' };
    const weak = passwordError(password, username); if (weak) return { error: weak };
    if (byName(username)) return { error: 'That username is taken.' };
    const id = db.prepare('INSERT INTO users (username,name,pass_hash,role) VALUES (?,?,?,?)').run(username, name, hashPassword(password), role).lastInsertRowid;
    return { user: publicUser(byId(Number(id))) };
  }
  const needsSetup = () => !db.prepare(`SELECT 1 FROM users WHERE role='owner'`).get();
  const managed = (actor, id) => actor?.role !== 'owner' ? { error: 'Only the owner can manage people.' } : byId(id) ? null : { error: "Can't find that person." };

  return {
    needsSetup, setupCode,
    createOwner(code, details) {
      if (!needsSetup()) return { error: 'Set-up is already finished. Sign in instead.' };
      if (locked(' setup')) return LOCKED;
      const tidy = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!same(tidy(code), tidy(setupCode))) { miss(' setup'); return { error: "That set-up code isn't right. Copy it from the app's own window." }; }
      const r = add({ ...details, role: 'owner' });
      if (r.user) O.log({ userId: r.user.id, action: 'owner created' });
      return r;
    },
    createUser(actor, details) {
      if (actor?.role !== 'owner') return { error: 'Only the owner can manage people.' };
      const r = add(details);
      if (r.user) O.log({ userId: actor.id, action: 'user added', detail: { username: r.user.username, role: r.user.role } });
      return r;
    },
    setPassword(actor, id, password) {
      const no = managed(actor, id); if (no) return no;
      const u = byId(id), weak = passwordError(String(password || ''), u.username); if (weak) return { error: weak };
      db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPassword(String(password)), u.id); endSessions(u.id); tries.delete(u.username.toLowerCase());
      O.log({ userId: actor.id, action: 'password changed', detail: { username: u.username } });
      return { user: publicUser(byId(u.id)) };
    },
    setActive(actor, id, active) {
      const no = managed(actor, id); if (no) return no;
      const u = byId(id); if (u.id === actor.id) return { error: "You can't turn off your own login." };
      db.prepare('UPDATE users SET active=? WHERE id=?').run(active ? 1 : 0, u.id); if (!active) endSessions(u.id);
      O.log({ userId: actor.id, action: active ? 'user turned on' : 'user turned off', detail: { username: u.username } });
      return { user: publicUser(byId(u.id)) };
    },
    // who may open Prospects. Named one by one, owners too.
    setProspects(actor, id, on) {
      const no = managed(actor, id); if (no) return no;
      const u = byId(id); db.prepare('UPDATE users SET prospects=? WHERE id=?').run(on ? 1 : 0, u.id);
      O.log({ userId: actor.id, action: on ? 'prospects access given' : 'prospects access taken away', detail: { username: u.username } });
      return { user: publicUser(byId(u.id)) };
    },
    listUsers: () => db.prepare('SELECT * FROM users ORDER BY id').all().map(publicUser),
    login(username, password) {
      const k = String(username || '').trim().toLowerCase().slice(0, 60);
      if (locked(k)) return LOCKED;
      const u = byName(k), right = checkPassword(String(password || ''), u?.pass_hash || NO_ONE);
      if (!u || !right || !u.active) { miss(k); return { error: 'Wrong username or password. Try again.' }; }
      tries.delete(k);
      const token = crypto.randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now());
      db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').run(sha(token), u.id, now() + SESSION_MS);
      return { token, user: publicUser(u) };
    },
    userFor(cookieHeader) {
      const token = tokenIn(cookieHeader); if (!token) return null;
      return publicUser(db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`).get(sha(token), now())) || null;
    },
    logout(cookieHeader) { const token = tokenIn(cookieHeader); if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(token)); },
  };
}

// Everything a GTM Engineer may open. A route that isn't listed is refused, so new
// owner pages are private by default.
const ENGINEER = [
  ['GET', /^\/$/], ['GET', /^\/api\/me$/], ['POST', /^\/api\/logout$/], ['GET', /^\/api\/progress$/],
  ['GET', /^\/api\/gmaps\/(stats|tw-leads|jobs|schedules)$/], ['GET', /^\/api\/gmaps\/jobs\/\d+$/],
  ['POST', /^\/api\/gmaps\/(jobs|enrich|schedules)$/], ['POST', /^\/api\/gmaps\/jobs\/\d+\/(start|stop)$/],
  ['POST', /^\/api\/gmaps\/schedules\/\d+\/toggle$/], ['DELETE', /^\/api\/gmaps\/schedules\/\d+$/],
  ['POST', /^\/api\/gmaps\/leads\/[^/]+\/status$/],
  ['GET', /^\/api\/outreach\/(sending|emails|messages\/\d+|replies|replies\/\d+|results)$/], ['POST', /^\/api\/outreach\/(pause|dnc|drafts|followups|preview)$/], ['POST', /^\/api\/outreach\/messages\/\d+\/(approve|undo|settle|save|skip|never)$/], ['POST', /^\/api\/outreach\/replies\/\d+\/(send|label)$/],
  ['GET', /^\/api\/poster\/(today|week|posted)$/], ['POST', /^\/api\/poster\/(ideas|ideas\/\d+\/remove|posts\/\d+\/(save|posted|results))$/],
];
export const isProspects = (path) => /^\/api\/prospects(\/|$)/.test(path);
export function canAccess(user, method, path) {
  if (isProspects(path)) return !!user?.prospects; // by name, whatever the role
  if (user?.role === 'owner') return true;
  return user?.role === 'gtm_engineer' && ENGINEER.some(([m, re]) => m === method && re.test(path));
}
