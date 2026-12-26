// prospects/letter.mjs — the Meeticulous email: a small wordmark, plain left-aligned text, the signature, and the
// address with a way out. The same simple letter as Rajmudra Media's, in Meeticulous colours.
import { emailParts, composeBody } from '../outreach/policy.mjs';
import { linked, lines, POPPINS, row, TABLE } from '../outreach/letter.mjs';

const INK = '#2B1218', SOFT = '#7D6B70', LINK = '#960D32', LINE = '#F1DCE1';
const FONT = 'font-family:Poppins,Arial,Helvetica,sans-serif;', TEXT = `${FONT}font-size:16px;line-height:26px;color:${INK};`;
const LOGO = 'https://meeticulous.com/images/email/meeticulous-wordmark-full-color.png'; // the one Meeticulous's own emails use

export function composeLetter(body, who) {
  const p = emailParts(body, who), paragraph = (s) => `<p style="margin:0 0 18px;${TEXT}">${linked(s, LINK)}</p>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${POPPINS}</head><body style="margin:0;padding:0;background:#ffffff">`
    + `<table ${TABLE} width="100%" align="left" style="width:100%;max-width:600px;background:#ffffff">`
    + row('padding:16px 0 22px', `<img src="${LOGO}" width="163" height="26" alt="Meeticulous" style="display:block;border:0">`)
    + row('padding:0', [...p.letter.split(/\n{2,}/), p.signature].map(paragraph).join(''))
    + row(`border-top:1px solid ${LINE};padding:14px 0 18px;${FONT}font-size:12px;line-height:19px;color:${SOFT}`, `${lines(p.business)}<br>${lines(p.address)}<br>${lines(p.optOut)}`)
    + '</table></body></html>';
  return { text: composeBody(body, who), html };
}
