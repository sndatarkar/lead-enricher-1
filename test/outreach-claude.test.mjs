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
import { endingFor, makeClaudeTools } from '../outreach/claude.mjs';
import { readSite, hidePeople } from '../outreach/site.mjs';
import { readEmail, saveDraft, skipDraft, listEmails } from '../outreach/drafts.mjs';
import { approve } from '../outreach/queue.mjs';

const SITE = 'Smile Dental. We let children sit in the chair before any treatment. Open since 1998. Email [email] or call [phone].';
const SELL = '\n\nWe are Sample Media, based in Nagpur, and we could put that line where a new parent sees it first.\n\nDo new parents ask you about it?';
const BODY = 'Hello,\n\nYour website says you let children sit in the chair before any treatment. That line is near the bottom of the page.\n\nIt probably means most nervous parents never read it, and your phone stays quiet when it could have rung.' + SELL;
const OTHERS = [
  { shape: 'honest_question', subject: 'Before the treatment', body: 'Hello,\n\nChildren sit in your chair before any treatment, according to your website. I had not seen a clinic say that.\n\nI am guessing parents only learn it once they arrive, so the ones who are unsure choose somewhere else. At Sample Media, based in Nagpur, we help clinics put such things where people look first.\n\nDo parents mention it when they call you?' },
  { shape: 'customer_moment', subject: 'A nervous parent', body: 'Hello,\n\nSomeone who has a frightened child wants to know one thing: whether the dentist is patient. Your website answers it, because children sit in the chair before any treatment.\n\nThat person usually looks at the first screen and leaves. Sample Media, based in Nagpur, moves lines like yours to where they are read.\n\nWould that help you?' }];
const SEGMENT = { tier: 'segment', insight: 'Parents call to ask the same things', scores: { specific: 0, relevant: 2, recent: 0, safe: 3 }, quotes: [], assumed_problem: 'The desk answers the same calls all day', critique: 'x', shape: 'honest_question', subject: 'The same calls', alternate_subject: 'Your front desk',
  body: 'Hello,\n\nMost dental clinics answer the same few calls all day: the timings, the cost, whether a child will be seen.\n\nEach call is short, but together they usually take an hour from the person at your desk. At Sample Media, based in Nagpur, we put those answers where people find them before they dial.\n\nDoes this happen at your clinic too?',
  other_versions: [{ shape: 'customer_moment', subject: 'Before they dial', body: 'Hello,\n\nSomeone who has a toothache at night wants two answers: are you open tomorrow, and can they come. If they cannot find out, they probably try the next clinic on the list, and you never know they looked.\n\nSample Media, based in Nagpur, helps clinics answer that before the phone rings.\n\nDo you hear this from your patients?' },
    { shape: 'fix_today', subject: 'Your voicemail message', body: 'Hello,\n\nA small thing that helps many clinics: record a message with the timings for people who call after hours. Without it, a caller often assumes you are closed for good and tries another place.\n\nYou can do that yourself today. The rest of that work is what Sample Media, based in Nagpur, does for clinics.\n\nDo you already have one?' }] };
const Q = 'let children sit in the chair before any treatment';
const NOTES = [
  { note: 'Move the line about children sitting in the chair to the top of your first page. It is the first thing a worried parent wants to know.', quote: Q },
  { note: 'Say how long you have been open beside your name. People choosing a dentist look for that before they look at treatments.', quote: 'Open since 1998' },
  { note: 'Put the chair visit in your Google listing too, in the same words. Many parents will read that and never open the website.', quote: Q }];
const INVITE = 'If you want to see where that line could go, [schedule it here] and we can look at your page together.';
const GOOD = { invite: INVITE, notes: NOTES, tier: 'personal', insight: 'Children sit in the chair first', scores: { specific: 3, relevant: 2, recent: 1, safe: 3 }, alternate_subject: 'Nervous children', shape: 'hidden_strength', other_versions: OTHERS, critique: 'Starts with their own idea and asks for one word back.', subject: 'The chair first', body: BODY, quotes: ['let children sit in the chair before any treatment'], assumed_problem: 'Parents never read it and call someone else' };
const ASK = '\n\nDo new parents ask you about it?', mid = (x) => BODY.replace(ASK, ' ' + x + ASK); // the question stays last
function world({ site = SITE, ending = 'question' } = {}) {
  const w = makeWorld(); w.O.setSetting('identity', { senderName: 'Asha', legalName: 'Sample Media', address: '1 Sample Road' }); w.O.setSetting('services', 'Websites\nSEO');
  let k = 0; while (endingFor('smile' + k) !== ending) k++;
  w.key = seedLead(w, { key: 'smile' + k, name: 'Smile Dental', category: 'Dental clinic', locality: 'Sadar', email: 'secret@smile.in', phone: '98765 43210', website: 'https://smile.in', rating: 4.6, review_count: 38, tw_score: 9 });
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
  assert.deepEqual(readEmail(w.O, m.id).claude, { quotes: GOOD.quotes, why: GOOD.assumed_problem, critique: GOOD.critique, versions: OTHERS, tier: 'personal', insight: GOOD.insight, score: 9, alternate: 'Nervous children', notes: NOTES, ending: 'question' }); assert.equal(listEmails(w.O, 'draft').rows.length, 1);
  assert.equal((await w.call('save_draft', { id: w.key, ...GOOD, subject: 'Second try now' })).error, undefined); assert.equal(msg(w).subject, 'Second try now'); assert.equal(listEmails(w.O, 'draft').rows.length, 1);
});
test('made-up things are refused', async () => {
  const w = world(); assert.match((await w.call('save_draft', { id: w.key, ...GOOD })).error, /read_business/); await w.call('read_business', { id: w.key });
  const bad = async (o) => { const r = await w.call('save_draft', { id: w.key, ...GOOD, ...o }); assert.ok(r.error, JSON.stringify(o)); return r.error; };
  assert.match(await bad({ quotes: ['we have the best lasers'] }), /quote/i); await bad({ quotes: [] }); await bad({ quotes: ['the'] });
  assert.match(await bad({ body: mid('It costs 4999.') }), /4999/); assert.match(await bad({ body: mid('See www.x.com') }), /link/); assert.match(await bad({ body: mid('[name]') }), /Fill in/); await bad({ body: 'Too short.' }); assert.match(await bad({ body: mid('word '.repeat(30)) }), /words/); await bad({ body: BODY + '\n\nRegards,\nAsha' }); for (const subject of ['', 'Teeth', 'One two three four five', 'Re: your clinic']) await bad({ subject }); await bad({ alternate_subject: 'x' });
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 0);
  assert.equal((await w.call('save_draft', { id: w.key, ...GOOD, body: mid('Open since 1998.') })).error, undefined); assert.equal(approve(w.O, msg(w).id, { id: 1 }).error, undefined); // 1998 is on the website
});
test('a website that cannot be read is never guessed at', async () => {
  const w = world({ site: '' }), r = await w.call('read_business', { id: w.key }); assert.match(r.website_text, /could not/i); assert.match((await w.call('save_draft', { id: w.key, ...GOOD, quotes: [] })).error, /segment/i); assert.equal((await w.call('save_draft', { id: w.key, ...SEGMENT })).error, undefined);
  w.db.prepare(`UPDATE gmaps_leads SET website='' WHERE key=?`).run(w.key); await w.call('read_business', { id: w.key }); assert.equal((await w.call('save_draft', { id: w.key, ...GOOD, quotes: [] })).error, undefined); // no website: the listing is enough
});
test('words a person wrote are never overwritten, and approved or blocked businesses are left alone', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); await w.call('save_draft', { id: w.key, ...GOOD }); const { id } = msg(w);
  saveDraft(w.O, id, { to: 'a@b.in', subject: 'Mine', body: 'My words' }, { id: 1 }); assert.ok((await w.call('save_draft', { id: w.key, ...GOOD })).error); assert.equal(msg(w).body, 'My words');
  approve(w.O, id, { id: 1 }); assert.ok((await w.call('save_draft', { id: w.key, ...GOOD })).error); assert.ok((await w.call('read_business', { id: 'nobody' })).error);
});
test('Claude has no way to approve or send', () => assert.deepEqual(world().tools.list.map(t => t.name), ['businesses_to_write', 'read_business', 'save_draft', 'followups_to_write', 'save_followup']));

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
  assert.equal((await ask(2, 'tools/list')).result.tools.length, 5); const r = (await ask(3, 'tools/call', { name: 'businesses_to_write', arguments: {} })).result; assert.match(r.content[0].text, /Ten Clinic/); assert.ok(!r.isError);
  assert.equal((await ask(4, 'tools/call', { name: 'read_business', arguments: { id: 'x' } })).result.isError, true); assert.equal((await ask(5, 'tools/call', { name: 'approve', arguments: {} })).error.code, -32602);
  const done = new Promise(r => c.once('exit', r)); c.stdin.end(); await done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); // closes with the Claude app
});

test('three real versions are asked for, and each one is checked', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); const bad = async (o) => { const r = await w.call('save_draft', { id: w.key, ...GOOD, ...o }); assert.ok(r.error, JSON.stringify(o)); return r.error; };
  assert.match(await bad({ other_versions: [] }), /two other versions/i); await bad({ other_versions: [OTHERS[0], OTHERS[0]] }); await bad({ other_versions: [OTHERS[0], { ...OTHERS[1], shape: 'hidden_strength' }] }); await bad({ shape: 'poem' }); await bad({ critique: '' });
  assert.match(await bad({ other_versions: [OTHERS[0], { ...OTHERS[1], body: OTHERS[1].body.replace('\n\nWould', ' It costs 4999.\n\nWould') }] }), /version 3.*4999/i); assert.equal((await w.call('save_draft', { id: w.key, ...GOOD })).error, undefined);
});
test('words that sound like marketing or a machine are refused', async () => {
  const w = world(); await w.call('read_business', { id: w.key });
  for (const x of ['It is great!', 'A seamless website.', 'This will elevate your clinic.', 'It works \u2014 every time.', 'I hope this finds you well.', 'Just following up on this.']) assert.match((await w.call('save_draft', { id: w.key, ...GOOD, body: mid(x) })).error, /marketing/, x);
});
test('two emails in a row never share a shape or a sentence', async () => {
  const w = world(), like = (n) => { let k = 0; while (endingFor(n + k) !== 'question') k++; return n + k; }, other = seedLead(w, { key: like('two'), name: 'Two', website: 'https://two.in' }); for (const id of [w.key, other]) await w.call('read_business', { id }); await w.call('save_draft', { id: w.key, ...GOOD });
  assert.match((await w.call('save_draft', { id: other, ...GOOD })).error, /shape/i);
  const swapped = { ...GOOD, ...OTHERS[0], other_versions: [{ shape: 'hidden_strength', subject: GOOD.subject, body: GOOD.body }, OTHERS[1]], critique: 'x' };
  assert.equal((await w.call('save_draft', { id: other, ...swapped })).error, undefined);
  const third = seedLead(w, { key: like('three'), name: 'Three', website: 'https://three.in' }); await w.call('read_business', { id: third }); assert.match((await w.call('save_draft', { id: third, ...GOOD })).error, /same sentence/i);
  assert.equal((await w.call('save_draft', { id: w.key, ...GOOD })).error, undefined); // rewriting its own draft is fine
});
test('Claude learns from what a person changed and what they threw away', async () => {
  const w = world(); w.O.setSetting('proof', 'Everything Powerlifting: visits from Google went from 292 to 889 a month.'); await w.call('read_business', { id: w.key }); await w.call('save_draft', { id: w.key, ...GOOD, body: mid('A client went from 292 to 889 visits.') });
  const first = msg(w); let b = await w.call('businesses_to_write', {}); assert.deepEqual(b.learn_from_edits, []); assert.match(b.our_past_work, /292/);
  saveDraft(w.O, first.id, { to: 'a@b.in', subject: 'Hi', body: 'Shorter. Call me on 98765 43210.' }, { id: 1 }); assert.equal(approve(w.O, first.id, { id: 1 }, { warningsAck: true }).error, undefined);
  b = await w.call('businesses_to_write', {}); assert.equal(b.learn_from_edits.length, 1); assert.match(b.learn_from_edits[0].you_wrote, /children sit/); assert.match(b.learn_from_edits[0].person_changed_it_to, /Shorter/); assert.doesNotMatch(JSON.stringify(b), /98765/);
  let k = 0; while (endingFor('t' + k) !== 'question') k++; const two = seedLead(w, { key: 't' + k, name: 'Two', website: 'https://two.in' }); await w.call('read_business', { id: two }); await w.call('save_draft', { id: two, ...GOOD, ...OTHERS[0], other_versions: [{ shape: 'fix_today', subject: 'The chair first', body: GOOD.body }, OTHERS[1]] });
  skipDraft(w.O, msg(w).id, 'bad draft', { id: 1 }); assert.match((await w.call('businesses_to_write', {})).thrown_away[0], /Children sit in your chair/);
});

test('only an insight that scores well is used, otherwise the email is about their line of business', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); const save = async (o) => (await w.call('save_draft', { id: w.key, ...GOOD, ...o })).error;
  for (const scores of [{ specific: 1, relevant: 2, recent: 1, safe: 2 }, { specific: 3, relevant: 0, recent: 3, safe: 3 }, { specific: 3, relevant: 3, recent: 3, safe: 0 }]) assert.match(await save({ scores }), /segment/);
  assert.ok(await save({ scores: { specific: 9, relevant: 9, recent: 9, safe: 9 } })); assert.ok(await save({ scores: undefined })); assert.ok(await save({ tier: 'best' })); assert.ok(await save({ insight: ' ' })); assert.ok(await save({ assumed_problem: '' }));
  assert.match((await w.call('save_draft', { id: w.key, ...SEGMENT, body: SEGMENT.body.replace('Each call', 'I saw your website. Each call') })).error, /words|imply/);
  assert.match((await w.call('save_draft', { id: w.key, ...SEGMENT, body: SEGMENT.body.replace('at your clinic', 'on your website') })).error, /imply/);
  assert.equal((await w.call('save_draft', { id: w.key, ...SEGMENT })).error, undefined); assert.equal(readEmail(w.O, msg(w).id).claude.tier, 'segment');
});
test('one ask, a guess worded as a guess, more about them, and nothing promised that does not exist', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); const save = async (body) => (await w.call('save_draft', { id: w.key, ...GOOD, body })).error;
  assert.match(await save(mid('Is that so?')), /one question/); assert.match(await save(BODY.replace(ASK, '')), /one question/);
  assert.match(await save(BODY.replace('It probably means', 'It means')), /guess/); assert.match(await save(mid('I can send a mockup.')), /nothing ready/); assert.match(await save(BODY.replace('Do new parents ask you about it?', 'Can I send you a free sample?')), /nothing ready/);
  assert.match(await save(BODY.replace('your phone stays quiet when it could have rung', 'we fix it with our team and our tools, and our plan')), /more about us/);
  assert.equal(await save(mid('"When do milk teeth fall?" is there too.')), undefined); // a question quoted from their website is not our question
});

test('three notes come with every personal email, each proved by their website', async () => {
  const w = world(); assert.equal((await w.call('read_business', { id: w.key })).ending, 'question'); const bad = async (notes) => { const r = await w.call('save_draft', { id: w.key, ...GOOD, notes }); assert.ok(r.error, JSON.stringify(notes)); return r.error; };
  assert.match(await bad([]), /three notes/); await bad(undefined); await bad(NOTES.slice(0, 2)); assert.match(await bad([NOTES[0], NOTES[1], { ...NOTES[2], quote: 'we have the best lasers' }]), /note 3.*word for word/i);
  for (const note of ['Too short.', NOTES[2].note + ' It costs 4999.', NOTES[2].note + ' See www.x.com', NOTES[2].note + ' Call 98765 43210.', 'Your first page is broken, so ask somebody to repair it before more parents see it.', NOTES[0].note]) await bad([NOTES[0], NOTES[1], { ...NOTES[2], note }]);
  assert.equal((await w.call('save_draft', { id: w.key, ...SEGMENT, notes: [] })).error, undefined); // nothing was studied, so there is nothing to note
});
const OFFERED = (v) => ({ ...v, body: v.body.replace(/\n\n[^\n]*\?$/, '\n\nI wrote down three things I would change. Want me to send them?') });
test('half the businesses are offered the notes, and the offer is only made when the notes exist', async () => {
  const n = Array.from({ length: 400 }, (_, i) => endingFor('ChIJ' + i * 7919)).filter(e => e === 'offer_notes').length; assert.ok(n > 160 && n < 240, String(n)); assert.equal(endingFor('abc'), endingFor('abc'));
  const w = world({ ending: 'offer_notes' }); assert.equal((await w.call('read_business', { id: w.key })).ending, 'offer_notes');
  assert.match((await w.call('save_draft', { id: w.key, ...GOOD })).error, /offer/i);
  const yes = { ...OFFERED(GOOD), other_versions: OTHERS.map(OFFERED) }; assert.equal((await w.call('save_draft', { id: w.key, ...yes })).error, undefined); assert.equal(readEmail(w.O, msg(w).id).claude.ending, 'offer_notes');
  const q = world(); await q.call('read_business', { id: q.key }); assert.match((await q.call('save_draft', { id: q.key, ...yes })).error, /question/i); // the other half stays a fair comparison
  const none = world({ ending: 'offer_notes', site: '' }); assert.equal((await none.call('read_business', { id: none.key })).ending, 'question'); assert.equal((await none.call('save_draft', { id: none.key, ...SEGMENT })).error, undefined);
});
test('the line that offers a call fits the business and marks the words to click', async () => {
  const w = world(); await w.call('read_business', { id: w.key }); const save = async (invite) => (await w.call('save_draft', { id: w.key, ...GOOD, invite })).error;
  for (const x of [undefined, '', '[schedule it here]', INVITE.replace(/[[\]]/g, ''), INVITE + ' [Again].', INVITE.replace('page', 'page at www.x.com'), INVITE.replace('page', 'page for 4999'), 'Unlock your potential when you [schedule it here] with our team today.']) assert.match(await save(x), /invite/, x);
  assert.equal(await save(INVITE), undefined); assert.equal(JSON.parse(w.db.prepare('SELECT facts_json f FROM analyses ORDER BY id DESC').get().f).invite, INVITE);
});
test('nothing is based on a video or photo, because Claude reads only the words', async () => {
  const w = world({ site: SITE + ' Watch our clinic video tour. See the photo gallery of smiles.' }); await w.call('read_business', { id: w.key }); const save = async (o) => (await w.call('save_draft', { id: w.key, ...GOOD, ...o })).error;
  assert.match(await save({ quotes: ['Watch our clinic video tour'] }), /not seen/); assert.match(await save({ notes: [NOTES[0], NOTES[1], { note: NOTES[2].note, quote: 'the photo gallery of smiles' }] }), /note 3.*not seen/i);
  assert.equal(await save({ notes: [NOTES[0], NOTES[1], { note: 'Show the chair visit in one short video at the top, because a parent believes what they can see for themselves.', quote: Q }] }), undefined); // suggesting a new one is fine
});
