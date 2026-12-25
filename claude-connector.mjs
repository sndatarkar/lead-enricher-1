// claude-connector.mjs — started by the Claude desktop app. Lets Claude write draft emails and posts in Leader-One.
// One JSON message per line on stdin and stdout (Model Context Protocol). Nothing else may be printed to stdout.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { initOutreach } from './outreach/db.mjs';
import { makeClaudeTools } from './outreach/claude.mjs';
import { readSite } from './outreach/site.mjs';
import { initPoster } from './poster/db.mjs';
import { makePosterTools } from './poster/claude.mjs';

const file = process.env.DB_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), 'leads.db');
if (!fs.existsSync(file)) { console.error(`Can't find ${file}. Start Leader-One once first.`); process.exit(1); }
const O = initOutreach(new DatabaseSync(file)); initPoster(O);
const offline = process.env.POSTER_OFFLINE === '1' && { get: async () => { throw new Error('offline'); } }; // for tests
const sets = [makeClaudeTools({ O, readSite }), makePosterTools({ O, ...offline })], toolSet = (name) => sets.find(s => s.list.some(t => t.name === name));

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
async function answer(method, p = {}) {
  if (method === 'initialize') return { protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'leader-one', title: 'Leader-One', version: '1.0.0' },
    instructions: 'Writes personal outreach emails as drafts in Leader-One. For new businesses start with businesses_to_write, for follow-ups with followups_to_write, and follow the rules they return. A person approves every email. Also drafts X posts in Poster. For those, start with poster_round. A person approves and posts every one.' };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: sets.flatMap(s => s.list) };
  if (method === 'tools/call') {
    const tools = toolSet(p.name); if (!tools) fail(-32602, 'Unknown tool');
    let r; try { r = await tools.call(p.name, p.arguments); } catch (e) { console.error(e); r = { error: 'Leader-One had a problem. Try again.' }; }
    return { content: [{ type: 'text', text: JSON.stringify(r, null, 1) }], isError: !!r.error };
  }
  fail(-32601, 'Method not found');
}

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m?.id === undefined || !m.method) return; // a notification needs no answer
  let out; try { out = { result: await answer(m.method, m.params) }; } catch (e) { out = { error: { code: e.code || -32603, message: e.message } }; }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...out }) + '\n');
}).on('close', () => process.exit(0));
