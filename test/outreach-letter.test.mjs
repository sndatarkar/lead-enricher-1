import { test } from 'node:test';
import assert from 'node:assert';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { composeEmail } from '../outreach/letter.mjs';
import { composeBody } from '../outreach/policy.mjs';
import { htmlToText } from '../outreach/mailer.mjs';
import { isStop } from '../outreach/inbox.mjs';

const WHO = { senderName: 'Asha', legalName: 'Rajmudra Media', address: '1 Sample Road\nNagpur', signature: 'Dhanyavaad,\nAsha Rao\nFounder\n+91 98765 43210\nasha@rajmudra.example\nrajmudra.example' };
const words = (s) => s.replace(/\s+/g, ' ').trim();

test('the letter says the same as the plain text, once', () => {
  const { text, html } = composeEmail('Hello,\n\nLine one\nline two', WHO), seen = words(htmlToText(html));
  assert.equal(text, composeBody('Hello,\n\nLine one\nline two', WHO));
  for (const part of ['Hello,', 'Line one line two', 'Dhanyavaad,', 'Asha Rao', 'Founder', '1 Sample Road', "Reply STOP and we won't email you again."]) assert.equal(seen.split(part).length, 2, part);
  assert.equal(words(htmlToText(composeEmail(text, WHO).html)), seen); // a body that already has the footer
});
test('text from a draft or the settings cannot become code', () => {
  const { html } = composeEmail('<script>x</script> A & B "q"', { ...WHO, address: '<b>1</b>', signature: 'A\n"onload=x@b.in' });
  assert.doesNotMatch(html, /<script|<b>1|"onload/); assert.match(html, /&lt;script&gt;x&lt;\/script&gt; A &amp; B/);
});
test('phone, email and website in the signature can be tapped', () => {
  const { html } = composeEmail('Hi', WHO);
  for (const href of ['tel:+919876543210', 'mailto:asha@rajmudra.example', 'https://rajmudra.example']) assert.ok(html.includes(`href="${href}"`), href);
});
test('without a signature the sender name signs the letter', () => assert.match(htmlToText(composeEmail('Hi', { ...WHO, signature: '' }).html), /Asha/));
test('the pictures travel inside the email, not from a website', async () => {
  const { text, html, attachments } = composeEmail('Hi', WHO);
  const { message } = await nodemailer.createTransport({ streamTransport: true, buffer: true, disableFileAccess: true, disableUrlAccess: true }).sendMail({ from: 'a@b.in', to: 'c@d.in', subject: 'x', text, html, attachments });
  const mail = await simpleParser(message, { skipImageLinks: true });
  assert.doesNotMatch(html, /src="http|url\(/); assert.equal(mail.attachments.length, 2);
  for (const a of mail.attachments) { assert.equal(a.related, true); assert.equal(a.contentType, 'image/png'); assert.ok(html.includes(`src="cid:${a.cid}"`)); }
  assert.ok(message.length < 100_000, `${message.length} bytes`); // Gmail cuts off long emails
});
test('a reply that quotes our letter is not read as an opt-out', () => assert.equal(isStop('Yes, please send it.\n\n' + htmlToText(composeEmail('Hi', WHO).html)), false));
test('every piece of text asks for Poppins first', () => {
  const fonts = [...composeEmail('Hi', WHO).html.matchAll(/font-family:([^,;]+)/g)].map(m => m[1]); assert.ok(fonts.length > 3); assert.deepEqual([...new Set(fonts)], ['Poppins']);
});
test('the seal comes after the signature, so on a phone it drops below it', () => { const { html } = composeEmail('Hi', WHO); assert.ok(html.indexOf('cid:seal@letter') > html.indexOf('https://rajmudra.example')); });
test('the letter opens with the logo, and both pictures have a see-through background', () => {
  const { html, attachments } = composeEmail('Hi', WHO);
  assert.match(html, /<body[^>]*><table[^>]*><tr><td[^>]*><img src="cid:logo@letter"/);
  for (const a of attachments) assert.equal(a.content[25], 6, a.filename); // PNG colour type 6: has transparency
});
test('a role and a website can share one line, and the website can still be tapped', () => {
  const { html } = composeEmail('Hi', { ...WHO, signature: 'Dhanyavaad,\nAsha Rao\nFounder, Owner, rajmudra.example\n+91 98765 43210' });
  assert.match(htmlToText(html), /Founder, Owner, rajmudra\.example\s*\n/); assert.ok(html.includes('href="https://rajmudra.example"')); assert.ok(html.includes('href="tel:+919876543210"'));
});
test('a web address in the letter can be tapped, and cannot smuggle in code', () => {
  const { html, text } = composeEmail('Pick a time here: https://calls.example.in/asha?a=1&b=2.\n\n"https://x.in/"onclick=x" <b>', WHO);
  assert.ok(html.includes('href="https://calls.example.in/asha?a=1&amp;b=2"')); assert.match(html, /b=2<\/a>\./); assert.doesNotMatch(html, /"onclick|<b>\s*<\/p>/); assert.match(text, /asha\?a=1&b=2\./);
  const s = composeEmail('To go through these, [schedule it here](https://calls.example.in/asha).', WHO); assert.match(s.html, /these, <a href="https:\/\/calls\.example\.in\/asha"[^>]*>schedule it here<\/a>\./); assert.doesNotMatch(htmlToText(s.html), /calls\.example/); assert.match(s.text, /these, schedule it here \(https:\/\/calls\.example\.in\/asha\)\./);
  assert.doesNotMatch(composeEmail('[x](javascript:alert(1))', WHO).html, /href="javascript/);
});
