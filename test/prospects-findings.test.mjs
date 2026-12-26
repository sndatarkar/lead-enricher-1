// What the app reads from a website, and what it must never keep. Every website and person here is invented.
import { test } from 'node:test';
import assert from 'node:assert';
import { emailsIn, footerOf } from '../prospects/contacts.mjs';
import { linkedPages } from '../prospects/reader.mjs';
import { cityOf, findings, hideDetails, suggests } from '../prospects/findings.mjs';

const page = (body, url = 'https://asha.example/') => ({ url, html: `<html><head><title>Asha</title></head><body>${body}</body></html>` });
const kinds = (list) => list.map(f => `${f.kind}:${f.value}`), of = (html, kind) => findings([page(html)]).filter(f => f.kind === kind);

test('an empty page gives nothing, so everything stays Unknown', () => { assert.deepEqual(findings([page('<p>Welcome to my page</p>')]), []); assert.equal(suggests([]), false); });
test('a personal Calendly link or widget is found, with the page and the words of the link', () => {
  const [f] = of('<a href="https://calendly.com/asha-sample/30min?email=x@y.example">Book a call</a>', 'calendly');
  assert.deepEqual(f, { kind: 'calendly', value: 'Link', page_url: 'https://asha.example/', quote: 'Book a call: https://calendly.com/asha-sample/30min' });
  assert.equal(of('<div class="calendly-inline-widget" data-url="https://calendly.com/asha-sample"></div>', 'calendly')[0].value, 'Embedded');
  assert.equal(of(`<script>Calendly.initInlineWidget({url:'https:\\/\\/calendly.com\\/asha-sample'})</script>`, 'calendly')[0].value, 'Embedded');
});
test('a website with many Calendly links shows three', () => { const many = Array.from({ length: 9 }, (_, i) => `<a href="https://calendly.com/asha/${i}">Book</a>`).join(''); assert.equal(of(many + '<a href="http://calendly.com/asha/0">Book</a>', 'calendly').length, 3); assert.equal(of('<a href="https://calendly.com/asha">Book</a><a href="http://www.calendly.com/asha/">Reserve</a>', 'calendly').length, 1); });
test("Calendly's own pages, its script on its own, and links in comments prove nothing", () => {
  for (const h of ['<a href="https://calendly.com/pricing">x</a>', '<script src="https://assets.calendly.com/assets/external/widget.js"></script>', '<!-- <a href="https://calendly.com/asha-sample">x</a> -->', 'I love calendly.com']) assert.deepEqual(of(h, 'calendly'), [], h);
});
test('prices in rupees are found, but not turnover or other currencies', () => {
  for (const [h, v] of [['Session ₹1,500 for 45 minutes', '₹1,500'], ['Rs. 999 only', 'Rs. 999'], ['Fee: INR 2500', 'INR 2500'], ['Pay 1,200/- per visit', '1,200/-'], ['only 800 rupees', '800 rupees']]) assert.equal(of(`<p>${h}</p>`, 'price')[0]?.value, v, h);
  for (const h of ['We raised ₹5 crore', '₹2 lakh saved', '$50 a session', 'over 1500 clients', 'Hrs 24']) assert.deepEqual(of(`<p>${h}</p>`, 'price'), [], h);
});
test('signs of India: phone, GSTIN, city and address. The number itself is never kept', () => {
  const f = findings([page('<p>Call +91 98765 43210</p><a href="tel:+919876543210">Call</a><p>GSTIN: 27ABCDE1234F1Z5</p><p>12 MG Road, Pune 411001</p>')]).filter(x => x.kind === 'india');
  assert.deepEqual(f.map(x => x.value).sort(), ['+91 number', 'Address', 'GSTIN', 'Pune']); assert.doesNotMatch(JSON.stringify(f), /98765|ABCDE|1234F/);
  assert.equal(of('<script type="application/ld+json">{"addressCountry":"IN"}</script>', 'india')[0].value, 'Address');
  for (const h of ['Made with love in India', '+1 415 555 0100', 'Computer 411001']) assert.deepEqual(of(`<p>${h}</p>`, 'india'), [], h);
});
test('the city is filled in only when there is no doubt', () => {
  const city = (h) => cityOf(findings([page(h)])); assert.equal(city('<p>12 MG Road, Pune 411001. Clients in Mumbai and Delhi</p>'), 'Pune'); assert.equal(city('<p>Sessions in Nagpur</p>'), 'Nagpur'); assert.equal(city('<p>Clients from Mumbai and Delhi</p>'), null); assert.equal(city('<p>Hello</p>'), null);
  assert.equal(city('<p>Yoga in Bangalore</p>'), 'Bengaluru');
});
test('ways to pay are found, without the payment address', () => {
  const v = (h) => of(h, 'payment').map(f => f.value); assert.deepEqual(v('<p>Pay by UPI to asha@okbank or Google Pay, then send a screenshot of the payment.</p>'), ['UPI', 'GPay', 'Screenshot']);
  assert.deepEqual(v('<p>Bank transfer (NEFT). Account number 123456789012</p>'), ['Bank transfer']); assert.deepEqual(v('<script src="https://checkout.razorpay.com/v1/checkout.js"></script>'), ['Razorpay']); assert.deepEqual(v('<p>See a screenshot of my app. The group upi is small</p>'), []);
  assert.doesNotMatch(JSON.stringify(of('<p>UPI: asha@okbank, 9876543210@ybl</p><p>NEFT: account 123456789012</p>', 'payment')), /okbank|ybl|98765|12345/);
});
test('one person or a team, only from clear words', () => {
  const v = (h) => of(h, 'people').map(f => f.value); assert.deepEqual(v("<p>Hi, I'm Asha, a career coach.</p>"), ['One person']); assert.deepEqual(v('<h2>Meet the team</h2>'), ['Team']); assert.deepEqual(v("<p>\"I'm so happy with the sessions\" said a client</p>"), []);
});
test('contact details are taken out of every quote', () => {
  const s = hideDetails('a@b.example, a (at) b (dot) example, a [at] b.example, asha at mail dot example, asha@okbank, +91-98765-43210, 9876543210, 022 2345 6789 0, ९८७६५४३२१०, ABCDE1234F, 27ABCDE1234F1Z5, a/c 123456789');
  assert.doesNotMatch(s, /@|b\.example|mail dot|okbank|98765|2345|९८७|ABCDE|123456789/); assert.equal(hideDetails('₹1,500 for 45 minutes on 24 December 2026'), '₹1,500 for 45 minutes on 24 December 2026');
  const [f] = of(`<p>${'x '.repeat(20)}₹1,500 mail long.name.of.asha@asha-coach-and-friends.example now</p>`, 'price'); assert.doesNotMatch(f.quote, /asha|friends/, 'a detail at the edge of a quote is not left half shown'); assert.ok(f.quote.length <= 200);
});
test('Fits is suggested only when Calendly, rupee prices and India were all found', () => {
  const all = [{ kind: 'calendly' }, { kind: 'price' }, { kind: 'india' }]; assert.equal(suggests(all), true); for (const f of all) assert.equal(suggests(all.filter(x => x !== f)), false);
});
test('the same thing on several pages is kept once', () => {
  const two = findings([page('<p>₹500</p>'), page('<p>₹500</p>', 'https://asha.example/pricing')]); assert.deepEqual(kinds(two), ['price:₹500']);
});
test('no crafted page can keep the app busy', () => { // counted in processor time, so a busy PC doesn't fail it
  const home = (html) => linkedPages({ url: 'https://asha.example/', html }, { host: 'asha.example', shared: false });
  for (const s of ['<a href="', '<a href="x', '<a href="x">', '₹1 ', 'a@', '1 ', '1(', 'I am a ', 'screenshot ', 'a', 'a.', 'a at ', 'Pune ', '<!--', '<script', '<script>', '<title', '<meta name="description" ', '"addressCountry":{', 'https://calendly.com/', '<div class="footer', '<input ']) {
    const html = s.repeat(Math.floor(400_000 / s.length)), from = process.cpuUsage(); findings([{ url: 'https://asha.example/', html }]); home(html); emailsIn(html); footerOf(html); const { user, system } = process.cpuUsage(from); assert.ok(user + system < 3_000_000, `${s} took ${Math.round((user + system) / 1000)} ms`);
  }
});
test('details written in unusual ways are hidden too', () => {
  for (const s of ['98765&#160;43210', '98765–43210', '98765<br>43210', '98765/43210', '98765 • 43210', '987\u200b6543210', '+91–98765‑43210', '022–2345 6789', 'asha at letterbox.example', 'asha @ letterbox . example', 'asha＠letterbox.example', 'as\u200bha@letterbox.example', 'asha&#64;letterbox&#46;example']) {
    const [f] = of(`<p>₹500 for a call ${s} thanks</p>`, 'price'); assert.equal(f.value, '₹500', s); assert.doesNotMatch(f.quote, /987|43210|2345|6789|letterbox/, s);
  }
  assert.equal(of('<p>₹600 / 900 / 1200 a month</p>', 'price')[0].value, '₹600'); assert.equal(of('<p>Baner, Pune 411001<br>98765 43210</p>', 'india').some(f => f.value === 'Address'), true);
  assert.doesNotMatch(JSON.stringify(of('<a href="https://calendly.com/9876543210">Call</a><a href="https://calendly.com/asha/asha@letterbox.example">Call</a>', 'calendly')), /98765|@/);
});
test('letters that change length in lower case do not move what is cut out', () => assert.deepEqual(findings([page('İ'.repeat(60) + '<script>₹500 Pune</script><p>Hi</p>')]), []));
