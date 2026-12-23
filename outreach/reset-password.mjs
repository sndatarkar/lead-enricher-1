// If the owner forgets their password, run this in the app's folder on the owner's PC:
//   node outreach/reset-password.mjs <username>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { initOutreach } from './db.mjs';
import { makeAuth } from './auth.mjs';

const file = process.env.DB_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'leads.db');
if (!fs.existsSync(file)) { console.error("Can't find leads.db. Start the app once first."); process.exit(1); }
const db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout=5000');
const auth = makeAuth(initOutreach(db)), user = auth.listUsers().find(u => u.username.toLowerCase() === String(process.argv[2] || '').toLowerCase());
if (!user) { console.error('Type one of these usernames after the command: ' + (auth.listUsers().map(u => u.username).join(', ') || '(nobody yet)')); process.exit(1); }
const password = crypto.randomBytes(9).toString('base64url');
auth.setPassword({ id: null, role: 'owner' }, user.id, password);
console.log(`New password for ${user.username}: ${password}\nSign in with it, then choose your own under People.`);
