import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { makeWorld, seedLead } from './helpers/outreach.mjs';
import { initGmaps } from '../gmaps/db.mjs';
import { initOutreach } from '../outreach/db.mjs';
import { makeClaudeTools } from '../outreach/claude.mjs';
import { readSite, hidePeople } from '../outreach/site.mjs';
import { readEmail, saveDraft, skipDraft, listEmails } from '../outreach/drafts.mjs';
import { approve } from '../outreach/queue.mjs';

const SITE = 'Smile Dental. We let children sit in the chair before any treatment. Open since 1998. Email [email] or call [phone].';
const BODY = 'Hello,\n\nI was reading your website and liked that you let children sit in the chair before any treatment. Most parents will not find that, because it is far down the page.\n\nWe are Sample Media, based in Nagpur. We could move it to the top with a WhatsApp button beside it.\n\nShall I send you a free picture of how it would look?';
const OTHERS = [
  { shape: 'honest_question', subject: 'How do parents find you?', body: 'Hello,\n\nHow do most new parents hear about you? Your website tells them that children sit in the chair before any treatment, which is the thing a nervous parent wants to know. I ask because that line sits quite low.\n\nSample Media is my company, based in Nagpur, and we make websites. Want me to show you a small change?' },
  { shape: 'very_short', subject: 'One line on your website', body: 'Hello,\n\nThe line about children sitting in the chair first is the best thing on your website, and it is near the bottom. I would move it up. I make websites at Sample Media, based in Nagpur. Should I send you a picture of it?' }];
const GOOD = { shape: 'hidden_strength', other_versions: OTHERS, critique: 'Starts with their own idea and asks for one word back.', subject: 'The chair visit on your website', body: BODY, quotes: ['let children sit in the chair before any treatment'], why: 'Parents look for this' };
function world({ site = SITE } = {}) {
  const w = makeWorld(); w.O.setSetting('identity', { senderName: 'Asha', legalName: 'Sample Media', address: '1 Sample Road' }); w.O.setSetting('services', 'Websites\nSEO');
  w.key = seedLead(w, { name: 'Smile Dental', category: 'Dental clinic', locality: 'Sadar', email: 'secret@smile.in', phone: '98765 43210', website: 'https://smile.in', rating: 4.6, review_count: 38, tw_score: 9 });
  w.tools = makeClaudeTools({ O: w.O, readSite: async () => site, now: w.clock.now }); w.call = (n, a) => w.tools.call(n, a); return w;
}
const msg = (w) => w.db.prepare('SELECT * FROM messages ORDER BY id DESC').get();

test('Claude is told about the business but never its email or phone', async () => {
  const w = world(), list = await w.call('businesses_to_write', { search: 'dental', count: 5 }), one = await w.call('read_business', { id: w.key }), all = JSON.stringify([list, one]);
  assert.equal(list.businesses[0].id, w.key); assert.match(all, /Smile Dental/); assert.match(all, /children sit/); assert.match(all, /SEO/);
  assert.doesNotMatch(all, /secret@|98765/); assert.equal(w.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 0); // reading writes nothing
});
test('email addresses and phone numbers in website text are hidden', () => {
  const t = hidePeople('Mail a.b@c.co.in or +91 98765 43210, 0712-2234567, Ph: 2234567. Open 10 to 6, since 1998, 12,000 smiles, 440022.');
  assert.doesNotMatch(t, /@|98765|2234567/); assert.match(t, /since 1998, 12,000 smiles, 440022/);
});
test('Claude saves a draft for a person to approve, with what it is based on', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); const r = await w.call('save_draft', { id: w.key, ...GOOD }); assert.equal(r.error, undefined);
  const m = msg(w); assert.deepEqual([m.status, m.to_email, m.edited, m.approved_by], ['draft', 'secret@smile.in', 0, null]); assert.doesNotMatch(JSON.stringify(r), /secret@/);
  assert.deepEqual(readEmail(w.O, m.id).claude, { quotes: GOOD.quotes, why: GOOD.why, critique: GOOD.critique, versions: OTHERS }); assert.equal(listEmails(w.O, 'draft').rows.length, 1);
  assert.equal((await w.call('save_draft', { id: w.key, ...GOOD, subject: 'Second try' })).error, undefined); assert.equal(msg(w).subject, 'Second try'); assert.equal(listEmails(w.O, 'draft').rows.length, 1);
});
test('made-up things are refused', async () => {
  const w = world(); assert.match((await w.call('save_draft', { id: w.key, ...GOOD })).error, /read_business/); await w.call('read_business', { id: w.key });
  const bad = async (o) => { const r = await w.call('save_draft', { id: w.key, ...GOOD, ...o }); assert.ok(r.error, JSON.stringify(o)); return r.error; };
  assert.match(await bad({ quotes: ['we have the best lasers'] }), /quote/i); await bad({ quotes: [] }); await bad({ quotes: ['the'] });
  assert.match(await bad({ body: BODY + '\n\nIt costs 4999.' }), /4999/); await bad({ body: BODY + ' See www.x.com' }); await bad({ body: BODY + ' [name]' }); await bad({ body: 'Too short.' }); await bad({ body: BODY + ' word'.repeat(120) }); await bad({ body: BODY + '\n\nRegards,\nAsha' }); await bad({ subject: '' }); await bad({ subject: 'x'.repeat(90) });
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 0);
  assert.equal((await w.call('save_draft', { id: w.key, ...GOOD, body: BODY + '\n\nYou have been open since 1998.' })).error, undefined); assert.equal(approve(w.O, msg(w).id, { id: 1 }).error, undefined); // 1998 is on the website
});
test('a website that cannot be read is skipped, not guessed', async () => {
  const w = world({ site: '' }), r = await w.call('read_business', { id: w.key }); assert.match(r.website_text, /could not/i); assert.match((await w.call('save_draft', { id: w.key, ...GOOD, quotes: [] })).error, /skip/i);
  w.db.prepare(`UPDATE gmaps_leads SET website='' WHERE key=?`).run(w.key); await w.call('read_business', { id: w.key }); assert.equal((await w.call('save_draft', { id: w.key, ...GOOD, quotes: [] })).error, undefined); // no website: the listing is enough
});
test('words a person wrote are never overwritten, and approved or blocked businesses are left alone', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); await w.call('save_draft', { id: w.key, ...GOOD }); const { id } = msg(w);
  saveDraft(w.O, id, { to: 'a@b.in', subject: 'Mine', body: 'My words' }, { id: 1 }); assert.ok((await w.call('save_draft', { id: w.key, ...GOOD })).error); assert.equal(msg(w).body, 'My words');
  approve(w.O, id, { id: 1 }); assert.ok((await w.call('save_draft', { id: w.key, ...GOOD })).error); assert.ok((await w.call('read_business', { id: 'nobody' })).error);
});
test('Claude has no way to approve or send', () => assert.deepEqual(world().tools.list.map(t => t.name), ['businesses_to_write', 'read_business', 'save_draft']));

test('websites on this PC or the home network are never opened', async (t) => {
  let hits = 0; const s = http.createServer((q, r) => { hits++; r.setHeader('Content-Type', 'text/html'); r.end('<p>secret</p>'); }).listen(0, '127.0.0.1'); await new Promise(r => s.once('listening', r));
  t.after(() => { s.closeAllConnections(); s.close(); });
  const { port } = s.address(); for (const u of [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, 'http://192.168.1.1/', 'http://[::1]/', 'file:///C:/x', 'nonsense', '']) assert.equal(await readSite(u), '');
  assert.equal(hits, 0);
  // a public page that sends us to this PC
  const get = async (u) => u.startsWith('https://shop.in') ? new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${port}/` } }) : fetch(u);
  assert.equal(await readSite('https://shop.in', { get, lookup: async (h) => [{ address: h === 'shop.in' ? '93.184.216.34' : h }] }), ''); assert.equal(hits, 0);
});
test('the home page and its most useful pages are read as plain text', async () => {
  const page = (b) => new Response(`<html><head><title>Smile</title><style>.x{}</style></head><body><script>bad()</script>${b}</body></html>`, { headers: { 'content-type': 'text/html' } }), seen = [];
  const get = async (u) => { seen.push(u); return page(u.endsWith('/about') ? '<p>Dr Rao started here in 1998 and still answers every patient himself.</p>' : '<h1>Welcome to Smile Dental in Sadar, we are gentle with children.</h1><a href="/about">About us</a><a href="/login">Log in</a><a href="https://other.in/about">x</a><a href="/files/a.pdf">About PDF</a>'); };
  const t = await readSite('https://smile.in', { get, lookup: async () => [{ address: '93.184.216.34' }] }); assert.match(t, /gentle with children/); assert.match(t, /still answers/); assert.doesNotMatch(t, /bad\(\)|\.x\{/); assert.deepEqual(seen, ['https://smile.in/', 'https://smile.in/about']);
});
test('the connector speaks to Claude over its own input and output', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-')), file = path.join(dir, 'leads.db'), db = new DatabaseSync(file); const q = initGmaps(db); initOutreach(db); seedLead({ db }, { name: 'Ten Clinic' }); db.close();
  const c = spawn(process.execPath, ['claude-connector.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, DB_FILE: file } }); t.after(() => c.kill()); let out = ''; c.stdout.on('data', d => { out += d; });
  const ask = async (id, method, params) => { c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); for (let i = 0; i < 120 && c.exitCode === null; i++) { const hit = out.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(m => m.id === id); if (hit) return hit; await new Promise(r => setTimeout(r, 25)); } throw new Error('no answer'); };
  assert.equal((await ask(0, 'server/discover', {})).error.code, -32601); // newer clients then use the handshake below
  assert.equal((await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })).result.protocolVersion, '2025-06-18'); c.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\nnot json\n');
  assert.equal((await ask(2, 'tools/list')).result.tools.length, 3); const r = (await ask(3, 'tools/call', { name: 'businesses_to_write', arguments: {} })).result; assert.match(r.content[0].text, /Ten Clinic/); assert.ok(!r.isError);
  assert.equal((await ask(4, 'tools/call', { name: 'read_business', arguments: { id: 'x' } })).result.isError, true); assert.equal((await ask(5, 'tools/call', { name: 'approve', arguments: {} })).error.code, -32602);
  const done = new Promise(r => c.once('exit', r)); c.stdin.end(); await done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); // closes with the Claude app
});

test('three real versions are asked for, and each one is checked', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); const bad = async (o) => { const r = await w.call('save_draft', { id: w.key, ...GOOD, ...o }); assert.ok(r.error, JSON.stringify(o)); return r.error; };
  assert.match(await bad({ other_versions: [] }), /two other versions/i); await bad({ other_versions: [OTHERS[0], OTHERS[0]] }); await bad({ other_versions: [OTHERS[0], { ...OTHERS[1], shape: 'hidden_strength' }] }); await bad({ shape: 'poem' }); await bad({ critique: '' });
  assert.match(await bad({ other_versions: [OTHERS[0], { ...OTHERS[1], body: OTHERS[1].body + ' It costs 4999.' }] }), /version 3.*4999/i); assert.equal((await w.call('save_draft', { id: w.key, ...GOOD })).error, undefined);
});
test('words that sound like marketing or a machine are refused', async () => {
  const w = world(); await w.call('read_business', { id: w.key });
  for (const x of ['It is great!', 'We build seamless websites.', 'This will elevate your clinic.', 'It works \u2014 every time.', 'I hope this email finds you well.']) assert.ok((await w.call('save_draft', { id: w.key, ...GOOD, body: GOOD.body + '\n\n' + x })).error, x);
});
test('two emails in a row never share a shape or a sentence', async () => {
  const w = world(), other = seedLead(w, { name: 'Two', website: 'https://two.in' }); for (const id of [w.key, other]) await w.call('read_business', { id }); await w.call('save_draft', { id: w.key, ...GOOD });
  assert.match((await w.call('save_draft', { id: other, ...GOOD })).error, /shape/i);
  const swapped = { ...OTHERS[0], other_versions: [{ shape: 'hidden_strength', subject: GOOD.subject, body: GOOD.body }, OTHERS[1]], critique: 'x', quotes: GOOD.quotes, why: 'x' };
  assert.equal((await w.call('save_draft', { id: other, ...swapped })).error, undefined);
  const third = seedLead(w, { name: 'Three', website: 'https://three.in' }); await w.call('read_business', { id: third }); assert.match((await w.call('save_draft', { id: third, ...GOOD })).error, /same sentence/i);
  assert.equal((await w.call('save_draft', { id: w.key, ...GOOD })).error, undefined); // rewriting its own draft is fine
});
test('Claude learns from what a person changed and what they threw away', async () => {
  const w = world(); w.O.setSetting('proof', 'Everything Powerlifting: visits from Google went from 292 to 889 a month.'); await w.call('read_business', { id: w.key }); await w.call('save_draft', { id: w.key, ...GOOD, body: GOOD.body + '\n\nOne client went from 292 to 889 visits a month.' });
  const first = msg(w); let b = await w.call('businesses_to_write', {}); assert.deepEqual(b.learn_from_edits, []); assert.match(b.our_past_work, /292/);
  saveDraft(w.O, first.id, { to: 'a@b.in', subject: 'Hi', body: 'Shorter. Call me on 98765 43210.' }, { id: 1 }); assert.equal(approve(w.O, first.id, { id: 1 }, { warningsAck: true }).error, undefined);
  b = await w.call('businesses_to_write', {}); assert.equal(b.learn_from_edits.length, 1); assert.match(b.learn_from_edits[0].you_wrote, /children sit/); assert.match(b.learn_from_edits[0].person_changed_it_to, /Shorter/); assert.doesNotMatch(JSON.stringify(b), /98765/);
  const two = seedLead(w, { name: 'Two', website: 'https://two.in' }); await w.call('read_business', { id: two }); await w.call('save_draft', { id: two, ...OTHERS[0], other_versions: [{ shape: 'fix_today', subject: 'x', body: GOOD.body }, OTHERS[1]], critique: 'x', quotes: GOOD.quotes, why: 'x' });
  skipDraft(w.O, msg(w).id, 'bad draft', { id: 1 }); assert.match((await w.call('businesses_to_write', {})).thrown_away[0], /How do most new parents/);
});
