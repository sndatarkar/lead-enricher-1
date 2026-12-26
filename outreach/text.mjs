// outreach/text.mjs — its own file, so the Claude connector starts without loading the mail libraries.
// A to Z only: some letters, such as İ, grow longer in lower case, and every position after them would be wrong
export const smaller = (s) => s.replace(/[A-Z]+/g, x => x.toLowerCase());
// HTML to plain text in one pass, so no crafted email can make it slow. Quoted parts get "> ".
export function htmlToText(html) {
  const src = String(html || '').slice(0, 500_000), low = smaller(src);
  let out = '', i = 0, quoted = 0;
  const line = () => { out += '\n' + (quoted > 0 ? '> ' : ''); };
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    out += src.slice(i, lt < 0 ? src.length : lt).replace(/\s+/g, ' ');
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) { const end = src.indexOf('-->', lt); if (end < 0) break; i = end + 3; continue; }
    const gt = src.indexOf('>', lt); if (gt < 0) break;
    const [, slash, tag] = /^<(\/?)([a-z0-9]*)/.exec(low.slice(lt, lt + 20)) || [];
    i = gt + 1;
    if (!slash && ['script', 'style', 'head', 'title'].includes(tag)) { const end = low.indexOf(`</${tag}`, i); if (end < 0) break; i = end; continue; }
    if (tag === 'blockquote') { quoted = Math.max(0, quoted + (slash ? -1 : 1)); line(); }
    else if (['br', 'p', 'div', 'tr', 'li', 'hr', 'table', 'h1', 'h2', 'h3'].includes(tag)) line();
  }
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'" };
  return out.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (all, e) => {
    if (e[0] !== '#') return named[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  }).split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
