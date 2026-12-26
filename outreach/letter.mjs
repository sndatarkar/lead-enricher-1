// outreach/letter.mjs — the designed version of an email: header, letter, signature, footer.
// Always sent together with the plain text, which says the same. Tables and inline styles,
// because Gmail and Outlook ignore most other layout.
import fs from 'node:fs';
import { emailParts, composeBody } from './policy.mjs';

const INK = '#1E120C', SOFT = '#5B4A41', ORANGE = '#FE5100', LINK = '#C23400', CREAM = '#FFF8EE', LINE = '#EADFD2';
const STRIP = [ORANGE, '#FFB800', '#E8186D', '#008A7B'];
const FONT = 'font-family:Poppins,Arial,Helvetica,sans-serif;', TEXT = `${FONT}font-size:16px;line-height:26px;color:${INK};`;
// Apple Mail and some others load it. Gmail doesn't load fonts, so there it shows as Arial unless Poppins is on the device.
export const POPPINS = '<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap" rel="stylesheet"><!--<![endif]-->';
export const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

// Inside the email rather than on a website, so they show without "display images"
const picture = (name) => ({ filename: `${name}.png`, cid: `${name}@letter`, contentType: 'image/png', contentDisposition: 'inline', content: fs.readFileSync(new URL(`./brand/${name}.png`, import.meta.url)) });
// Must read on white and on dark: phones in dark mode turn the background dark but leave pictures alone
const PICTURES = [picture('logo'), picture('seal')];

const esc = (s) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`).replace(/&#38;/g, '&amp;').replace(/&#60;/g, '&lt;').replace(/&#62;/g, '&gt;');
export const lines = (s) => esc(s).replace(/\n/g, '<br>');
// Web addresses can be tapped. [words](https://...) shows only the words; the plain text puts the address after them.
const NAMED = /\[([^\][\n]{1,80})\]\((https:\/\/[^\s<>"'`()]+)\)/g;
const URL_IN_TEXT = new RegExp(`${NAMED.source}|(https:\\/\\/[^\\s<>"'\`]*[^\\s<>"'\`.,;:!?)\\]])`, 'g');
export function linked(s, color = LINK) {
  let out = '', at = 0;
  for (const m of s.matchAll(URL_IN_TEXT)) { out += lines(s.slice(at, m.index)) + `<a href="${esc(m[2] || m[3])}" style="color:${color};text-decoration:underline">${esc(m[1] || m[3])}</a>`; at = m.index + m[0].length; }
  return out + lines(s.slice(at));
}
export const row = (style, inside) => `<tr><td align="left" style="${style}">${inside}</td></tr>`;
const img = (name, w, h, alt) => `<img src="cid:${name}@letter" width="${w}" height="${h}" alt="${esc(alt)}" style="display:block;border:0">`;
const bar = (color, w, h) => `<td width="${w}" height="${h}" style="background:${color};font-size:0;line-height:${h}px">&nbsp;</td>`;

function contact(s) {
  const href = /^\+?[\d ()-]{8,20}$/.test(s) ? 'tel:' + s.replace(/[^\d+]/g, '') : /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(s) ? 'mailto:' + s : /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s) ? 'https://' + s : '';
  return href && `<a href="${href}" style="color:${href.startsWith('tel:') ? INK : LINK};text-decoration:none">${esc(s)}</a>`;
}

// "Thanks," (a first line ending in a comma), then the name, then anything else
function signatureHtml(signature, business) {
  const all = signature.split('\n').map(s => s.trim()).filter(Boolean), bye = all.length > 1 && all[0].endsWith(',') ? all.shift() : '', [name = '', ...rest] = all;
  const details = rest.map(s => s.split(/,\s+/).map(part => contact(part) || `<b style="color:${LINK}">${esc(part)}</b>`).join(', ')).join('<br>');
  return (bye ? `<p style="margin:0 0 10px;${TEXT}">${esc(bye)}</p>` : '')
    + `<table ${TABLE} style="margin:0 0 16px"><tr>${STRIP.map(c => bar(c, 55, 3)).join('')}</tr></table>`
    // Side by side where there is room, otherwise the seal drops below. No media query: the Gmail app can ignore those.
    // Outlook on Windows can't do this, so it gets a plain two-column table.
    + `<!--[if mso]><table ${TABLE}><tr><td width="460" valign="middle"><![endif]-->`
    + `<div style="display:inline-block;width:100%;max-width:460px;vertical-align:middle;${FONT}font-size:14px;line-height:22px;color:${SOFT}"><b style="font-size:17px;line-height:26px;color:${INK}">${esc(name)}</b>${details && '<br>' + details}</div>`
    + '<!--[if mso]></td><td width="84" valign="middle"><![endif]-->'
    + `<div style="display:inline-block;width:84px;padding:14px 0;vertical-align:middle">${img('seal', 84, 84, business)}</div>`
    + '<!--[if mso]></td></tr></table><![endif]-->';
}

export function composeEmail(body, who) {
  const { letter, signature, business, address, optOut } = emailParts(body, who);
  const paragraphs = letter.split(/\n{2,}/).map(s => `<p style="margin:0 0 18px;${TEXT}">${linked(s)}</p>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${POPPINS}</head><body style="margin:0;padding:0;background:#ffffff">`
    + `<table ${TABLE} width="100%" align="left" style="width:100%;max-width:600px;background:#ffffff">`
    + row(`padding:16px 24px 18px;border-bottom:1px solid ${LINE}`, img('logo', 40, 40, business))
    + row('padding:26px 24px 0', paragraphs)
    + row('padding:8px 24px 28px', signatureHtml(signature, business))
    + row(`background:${CREAM};border-top:1px solid ${LINE};padding:16px 24px 18px;${FONT}font-size:12px;line-height:19px;color:${SOFT}`, `<b style="color:${INK}">${esc(business)}</b><br>${lines(address)}<br>${esc(optOut)}`)
    + '</table></body></html>';
  return { text: composeBody(String(body ?? '').replace(NAMED, '$1 ($2)'), who), html, attachments: PICTURES };
}
