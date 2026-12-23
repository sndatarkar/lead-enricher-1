// The old sender emailed people without approval. These keep it from coming back.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'backups', 'docs', 'test']);
function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(f); else if (/\.(mjs|js|cmd|ps1|html|py)$/.test(e.name)) yield f;
  }
}

test('only outreach/mailer.mjs may load the email library or talk to a mail server', () => {
  const found = [...files(root)].map(f => [path.relative(root, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')])
    .filter(([f, text]) => f !== 'outreach/mailer.mjs' && /nodemailer|smtp\.gmail\.com/.test(text)).map(([f]) => f);
  assert.deepEqual(found, []);
});
test('the old sender, online sync and hosting files are gone', () => {
  for (const f of ['run-outreach.cmd', 'gmaps/send-outreach.mjs', 'gmaps/outreach.mjs', 'outreach.config.json', 'run-sync.cmd', 'sync.mjs', 'render.yaml', 'DEPLOY.md'])
    assert.equal(fs.existsSync(path.join(root, f)), false, f);
});
