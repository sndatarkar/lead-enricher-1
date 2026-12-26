// prospects/reader.mjs — opens other people's web pages politely: robots.txt, one request at a time for each
// website, five seconds apart, an honest name, and never this PC or its network.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { isPrivate } from '../outreach/site.mjs';
import { htmlToText } from '../outreach/text.mjs';
import { hideDetails } from './findings.mjs';
import { isBookingPage, plainLink, websiteOf } from './website.mjs';

const NAME = 'MeeticulousProspects';
export const UA = `${NAME}/1.0 (Meeticulous; +https://meeticulous.com/contact)`;
const GAP = 5000, SLOWEST = 60_000, TIMEOUT = 15_000, MAX_BYTES = 1_500_000, HOPS = 4, DAY = 86400_000;

// The website said stop, or there is nothing more to read. `code` says why.
export class Stop extends Error { constructor(code, note, finding) { super(note); this.code = code; this.finding = finding; } }

// ---------- one request ----------
const refusal = () => Object.assign(new Error('This address is private, so it was not opened.'), { code: 'EPRIVATE' });
const UNPACK = { gzip: zlib.gunzipSync, 'x-gzip': zlib.gunzipSync, deflate: zlib.inflateSync, br: zlib.brotliDecompressSync };
// The address is checked at the moment of connecting, so a DNS answer that changes in between can't lead inside.
export function httpGet(href, { lookup = dns.lookup, refuse = isPrivate, timeout = TIMEOUT, max = MAX_BYTES } = {}) {
  const u = new URL(href), host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && refuse(host)) return Promise.reject(refusal());
  const guarded = (name, o, cb) => lookup(name, { ...o, all: true }, (e, found) => {
    if (e) return cb(e); const list = Array.isArray(found) ? found : [{ address: found, family: net.isIP(found) }];
    if (!list.length || list.some(a => refuse(a.address))) return cb(refusal());
    return o.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
  return new Promise((resolve, reject) => {
    // agent: false, so no connection made elsewhere in the app is used again here
    const req = (u.protocol === 'https:' ? https : http).request(u, { agent: false, lookup: guarded, signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': UA, Accept: 'text/html,text/plain;q=0.8', 'Accept-Encoding': 'identity' } }, (res) => {
      const parts = []; let size = 0;
      const done = () => {
        let body = Buffer.concat(parts).subarray(0, max); const unpack = UNPACK[String(res.headers['content-encoding'] || '').toLowerCase()];
        try { if (unpack) body = unpack(body, { maxOutputLength: max }); } catch { return reject(new Error('The page is too large or damaged.')); }
        resolve({ status: res.statusCode, headers: res.headers, body });
      };
      res.on('data', (c) => { parts.push(c); size += c.length; if (size >= max) { res.removeAllListeners('error'); res.on('error', () => {}); done(); res.destroy(); } });
      res.on('end', done); res.on('error', reject);
    });
    req.on('error', reject); req.end();
  });
}

// ---------- robots.txt ----------
// a rule with * and $, matched piece by piece so no rule can make it slow
function matches(rule, path) {
  const end = rule.endsWith('$'), parts = (end ? rule.slice(0, -1) : rule).split('*'); if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length; const last = parts.length - 1;
  for (let i = 1; i <= last; i++) { if (end && i === last) return path.length - parts[i].length >= at && path.endsWith(parts[i]); const found = path.indexOf(parts[i], at); if (found < 0) return false; at = found + parts[i].length; }
  return !end || at === path.length;
}
export function parseRobots(text) {
  const groups = []; let group = null, naming = false;
  for (const line of String(text).slice(0, 500_000).split(/\r\n?|\n/)) {
    const m = line.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i); if (!m) continue; const key = m[1].toLowerCase(), value = m[2];
    if (key === 'user-agent') { if (!naming) groups.push(group = { names: [], rules: [], delay: 0 }); group.names.push(value.toLowerCase()); naming = true; continue; }
    if (!group) continue; naming = false;
    if ((key === 'allow' || key === 'disallow') && value) group.rules.push({ allow: key === 'allow', path: value });
    if (key === 'crawl-delay' && Number(value) > 0) group.delay = Math.max(group.delay, Number(value) * 1000);
  }
  const ours = groups.filter(g => g.names.includes(NAME.toLowerCase())), mine = ours.length ? ours : groups.filter(g => g.names.includes('*')), rules = mine.flatMap(g => g.rules);
  return { delay: Math.max(0, ...mine.map(g => g.delay)), allowed(path) {
    let best = null; for (const r of rules) if ((!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) && matches(r.path, path)) best = r;
    return !best || best.allow;
  } };
}

// ---------- pages ----------
const bare = (h) => h.replace(/\.$/, '').replace(/^www\./, '');
const related = (a, b) => a === b || a.endsWith('.' + b) || b.endsWith('.' + a);
const LOGIN_PATH = /\/(?:log-?in|sign-?in|wp-login\.php)(?:\/|$)/i, CHALLENGE = /cf-chl|challenge-platform|_Incapsula_Resource|sgcaptcha|px-captcha/i;
function stopSign(r, html, url) {
  if (r.headers['cf-mitigated'] === 'challenge') return new Stop('captcha', 'The website asks visitors to prove they are human.');
  if (r.status === 429) return new Stop('slow', 'The website asked us to slow down (429).');
  const words = htmlToText(html), title = htmlToText(html.match(/<title[^>]{0,300}>([^<]{0,200})/i)?.[1] || '');
  if (/^(just a moment|one moment|attention required|are you a robot|verify you are human)/i.test(title) || (words.length < 600 && (CHALLENGE.test(html) || /captcha|request is being verified|verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|checking your browser/i.test(words)))) return new Stop('captcha', 'The website asks visitors to prove they are human.');
  if (r.status === 401 || r.status === 403) return new Stop('forbidden', `The website refused us (${r.status}).`);
  if (LOGIN_PATH.test(url.pathname) || (words.length < 800 && /<input[^>]{1,500}type=["']?password/i.test(html))) return new Stop('login', 'The website asks visitors to sign in.');
  return null;
}

export function makeReader({ get = httpGet, sleep = (ms) => new Promise(r => setTimeout(r, ms)), now = Date.now } = {}) {
  const lanes = new Map(), robots = new Map();
  // one at a time for each website, with a pause after every answer
  function ask(u) {
    const key = bare(u.hostname), lane = lanes.get(key) ?? { tail: Promise.resolve(), free: 0, gap: GAP }; lanes.set(key, lane);
    const mine = lane.tail.then(async () => { const wait = lane.free - now(); if (wait > 0) await sleep(wait); try { return await get(u.href); } finally { lane.free = now() + lane.gap; } });
    lane.tail = mine.catch(() => {}); return mine;
  }
  function check(u, site) {
    if (!/^https?:$/.test(u.protocol) || u.port || u.username) throw new Stop('private', 'The website sends visitors to an address we do not open.');
    const to = websiteOf(u.href);
    if (/(^|\.)calendly\.com$/i.test(u.hostname) && isBookingPage(u.href)) throw new Stop('moved', 'The website sends visitors to Calendly.', { kind: 'calendly', value: 'Link', page_url: site.url, quote: hideDetails(`The website sends visitors to ${plainLink(u.href)}`) });
    if (to.skip === 'invalid') throw new Stop('private', 'The website sends visitors to an address we do not open.');
    if ((to.skip && bare(u.hostname) !== site.host) || !related(bare(u.hostname), site.host)) throw new Stop('moved', 'The website sends visitors to another website.');
  }
  async function follow(u, site, before) {
    for (let i = 0; i <= HOPS; i++) {
      check(u, site); await before?.(u);
      const r = await ask(u); if (r.status < 300 || r.status > 399 || !r.headers.location) return { r, url: u };
      try { u = new URL(r.headers.location, u); u.hash = ''; } catch { throw new Stop('down', 'The website sends visitors to an address that does not work.'); }
      if (LOGIN_PATH.test(u.pathname)) throw new Stop('login', 'The website asks visitors to sign in.');
    }
    throw new Stop('moved', 'The website keeps sending visitors on.');
  }
  // read once a day for each address, also when two people on one shared host are being checked
  function rules(u, site) {
    const had = robots.get(u.origin); if (had && now() - had.at < DAY) return had.rules;
    if (robots.size > 5000) robots.clear();
    const asked = { at: now(), rules: readRules(u, site) }; robots.set(u.origin, asked); asked.rules.catch(() => robots.delete(u.origin)); return asked.rules;
  }
  async function readRules(u, site) {
    const { r } = await follow(new URL('/robots.txt', u), site), body = r.body.toString('utf8');
    const stop = r.status !== 200 && [401, 403, 429].includes(r.status) && stopSign(r, body, new URL(u.origin)); if (stop) throw stop;
    if (r.status >= 500 || r.status < 200) throw new Stop('robots', `The website's rules for visitors (robots.txt) could not be read (${r.status}).`);
    const found = parseRobots(r.status === 200 ? body : ''), lane = lanes.get(bare(u.hostname));
    lane.gap = Math.max(lane.gap, Math.min(found.delay, SLOWEST)); lane.free = Math.max(lane.free, now() + lane.gap);
    return found;
  }
  // { url, html }, or a Stop that says why not
  async function open(href, site) {
    const { r, url } = await follow(new URL(href), site, async (u) => {
      const say = await rules(u, site);
      if (say.delay > SLOWEST) throw new Stop('robots', "The website's robots.txt asks for longer waits than we can keep.");
      if (!say.allowed(u.pathname + u.search)) throw new Stop('robots', "The website's robots.txt asks programs not to read this page.");
    });
    const html = r.body.toString('utf8'), stop = stopSign(r, html, url); if (stop) throw stop;
    if (r.status !== 200) throw new Stop('down', `The page did not open (${r.status}).`);
    if (!String(r.headers['content-type'] || '').includes('html')) throw new Stop('down', 'The address is not a web page.');
    return { url: url.href, html };
  }
  return { open };
}

// ---------- which pages ----------
const PAGES = [['services', /\bservices?\b|treatments?|programs?\b|programmes?\b|offerings?\b|consultations?\b|what-(?:i|we)-(?:do|offer)|work-with/i], ['pricing', /\bpric(?:e|es|ing)\b|\bfees?\b|\brates\b|\bpackages?\b|\bplans?\b/i],
  ['book', /\bbook(?:ing)?\b|appointments?|\bschedule\b/i], ['about', /\babout\b|my-story|who-(?:i|we)/i], ['contact', /\bcontact\b|get-in-touch|reach-(?:me|us)/i]];
export const siteOf = (p) => ({ website: p.website, url: p.url, host: p.website.split('/')[0], shared: p.website.includes('/') });

// One page of each sort, linked from the homepage. On a shared host the other pages belong to other people.
export function linkedPages(home, site, want = PAGES.map(([name]) => name)) {
  if (site.shared) return [];
  const links = [], base = new URL(home.url);
  for (const m of home.html.matchAll(/<a\b([^>]{0,1000})>/gi)) {
    const href = m[1].match(/\bhref=["']([^"'#]{1,300})/i)?.[1], after = m.index + m[0].length, label = home.html.slice(after, after + 300).split(/<\/a/i)[0]; if (!href) continue;
    let u; try { u = new URL(href.replace(/&amp;/g, '&'), base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || bare(u.hostname) !== bare(base.hostname) || (/\.\w{2,5}$/.test(u.pathname) && !/\.(html?|php|aspx?)$/i.test(u.pathname))) continue;
    u.hash = ''; if (u.href !== base.href && !links.some(l => l.href === u.href)) links.push({ href: u.href, path: u.pathname, label: htmlToText(label) });
    if (links.length === 300) break;
  }
  const picked = [];
  for (const [name, re] of PAGES) { if (!want.includes(name)) continue; const left = links.filter(l => !picked.some(p => p.url === l.href)), l = left.find(x => re.test(x.path)) || left.find(x => re.test(x.label)); if (l) picked.push({ name, url: l.href }); }
  return picked;
}

// The homepage, at whichever address works
export async function openHome(reader, p) {
  const site = siteOf(p), first = []; if (!site.shared) { try { const s = new URL(p.source_url); if (related(bare(s.hostname), site.host) && bare(s.hostname) === site.host) first.push(s.origin + '/'); } catch { /* the file had no page address */ } }
  const tries = site.shared ? [p.url] : [...new Set([...first, `https://${site.host}/`, `https://www.${site.host}/`, `http://${site.host}/`])];
  for (const href of tries) {
    try { return await reader.open(href, site); }
    catch (e) { if (e instanceof Stop) throw e; if (e.code === 'EPRIVATE') throw new Stop('private', 'The website leads to a private address, so it was not opened.'); } // anything else: no answer here, so try the next
  }
  throw new Stop('down', 'The website did not open.');
}
