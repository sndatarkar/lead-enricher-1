// outreach/site.mjs — reads a business's website as plain text, with contact details taken out.
import dns from 'node:dns/promises';
import net from 'node:net';
import { htmlToText } from './text.mjs';

const PAGES = 3, HOME_CHARS = 5000, PAGE_CHARS = 2500, MAX_BYTES = 1_500_000, TIMEOUT = 12_000, HOPS = 4;
const USEFUL = /about|service|treatment|course|product|menu|work|portfolio|project|speciali|facilit|why/i;

// This PC, the home network and other private addresses. A listing must not lead us there.
const PRIVATE = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) PRIVATE.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) PRIVATE.addSubnet(a, n, 'ipv6');
const isPrivate = (ip) => !net.isIP(ip) || PRIVATE.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

const parse = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x : null; } catch { return null; } };
const bare = (h) => h.replace(/^www\./, '');

async function readHtml(start, { get, lookup }) {
  const signal = AbortSignal.timeout(TIMEOUT); let url = start;
  try {
    for (let i = 0; i <= HOPS; i++) {
      // ponytail: the name is looked up again by fetch, so a hostile DNS server could still switch answers. We only read pages, and hide contacts.
      const found = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true }); if (!found.length || found.some(a => isPrivate(a.address))) return null;
      const r = await get(url.href, { redirect: 'manual', signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LeadBot/1.0)', Accept: 'text/html' } });
      if (r.status >= 300 && r.status < 400) { url = parse(r.headers.get('location') || '', url); if (!url) return null; continue; }
      if (!r.ok || !(r.headers.get('content-type') || '').includes('text/html')) return null;
      const parts = []; let size = 0; for await (const c of r.body) { parts.push(c); size += c.length; if (size > MAX_BYTES) break; }
      return { url, html: Buffer.concat(parts).toString('utf8') };
    }
  } catch { /* slow, broken or blocked */ }
  return null;
}

const attr = (html, re) => htmlToText(html.match(re)?.[1] || '');
function textOf(html) {
  const head = [attr(html, /<title[^>]*>([^<]{1,300})/i), attr(html, /<meta[^>]+name=["']description["'][^>]+content="([^"]{1,500})"/i)].filter(Boolean).join('\n');
  return `${head}\n${htmlToText(html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' '))}`.trim();
}

// Phone numbers have 10 digits or more, or follow a word such as "Call"
export const hidePeople = (s, isPhone = (n) => n.replace(/\D/g, '').length >= 10) => String(s || '')
  .replace(/[\w.+-]+\s?(?:@|\[at\]|\(at\))\s?[\w-]+(?:\.[\w-]+)+/gi, '[email]')
  .replace(/\b(ph|phone|tel|telephone|call|mob|mobile|whatsapp|contact)\b([^\w\n]{0,6}(?:us|no|number|at|on)?[^\w\n]{0,6})\+?\d[\d \t()/-]{5,}\d/gi, '$1$2[phone]')
  .replace(/\+?\(?\d[\d \t().-]{7,}\d/g, (n) => (isPhone(n) ? '[phone]' : n));

// '' when nothing useful could be read, so nobody has to guess what the website says
export async function readSite(website, { get = fetch, lookup = dns.lookup } = {}) {
  const start = parse(website || ''); if (!start) return '';
  const home = await readHtml(start, { get, lookup }); if (!home) return '';
  const links = new Set();
  for (const [, href, label] of home.html.matchAll(/<a\b[^>]*\bhref=["']([^"'#]{1,300})[^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    const u = parse(href, home.url); if (!u || bare(u.hostname) !== bare(home.url.hostname) || /\.\w{2,4}$/.test(u.pathname) && !/\.(html?|php|aspx?)$/i.test(u.pathname)) continue;
    u.search = ''; u.hash = ''; if (u.href !== home.url.href && USEFUL.test(u.pathname + ' ' + htmlToText(label))) links.add(u.href);
    if (links.size === PAGES - 1) break;
  }
  const more = await Promise.all([...links].map(u => readHtml(new URL(u), { get, lookup })));
  return hidePeople([textOf(home.html).slice(0, HOME_CHARS), ...more.filter(Boolean).map(p => `--- ${p.url.pathname}\n${textOf(p.html).slice(0, PAGE_CHARS)}`)].join('\n\n')).trim();
}
