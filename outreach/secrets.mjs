// outreach/secrets.mjs — reads passwords and keys from the private .env file. They are not
// put in process.env, because the scraper and other programs we start would inherit them.
import fs from 'node:fs';
import { parseEnv } from 'node:util';

export function loadSecrets(file) {
  let v = {}; try { v = parseEnv(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error("Can't read the .env file"); }
  const get = (k) => String(v[k] || '').trim();
  const s = { smtpUser: get('SMTP_USER'), smtpPass: get('SMTP_PASS'), aiKey: get('AI_API_KEY') };
  const status = () => ({ email: !!(s.smtpUser && s.smtpPass), ai: !!s.aiKey });
  return Object.defineProperties({ ...s, status }, { toJSON: { value: status } });
}
