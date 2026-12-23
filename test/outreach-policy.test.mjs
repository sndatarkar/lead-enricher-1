import { test } from 'node:test';
import assert from 'node:assert';
import { dailyCap, inSendingHours, addWorkingDays, isUsableEmail, isMobile, composeBody } from '../outreach/policy.mjs';

test('dailyCap follows 20/40/70/100 by days sent', () => {
  assert.deepEqual([0, 2, 3, 6, 7, 10, 11, 99].map(dailyCap), [20, 20, 40, 40, 70, 70, 100, 100]);
});

const IST = (s) => Date.parse(s + '+05:30');
test('hours follow India time whatever the PC timezone', () => {
  const was = process.env.TZ;
  try {
    for (const tz of ['America/New_York', 'Asia/Kolkata', 'UTC']) {
      process.env.TZ = tz;
      const got = ['2026-12-21T09:59', '2026-12-21T10:00', '2026-12-21T17:59', '2026-12-21T18:00', '2026-12-20T12:00', '2026-12-19T12:00'].map(s => inSendingHours(IST(s)));
      assert.deepEqual(got, [false, true, true, false, false, true], tz); // Mon x4, Sunday, Saturday
    }
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  assert.equal(inSendingHours(IST('2026-12-21T09:30'), { days: [1], start: 9, end: 10 }), true);
});
test('working days skip Sunday and keep the time', () => {
  assert.equal(addWorkingDays(IST('2026-12-18T11:00'), 3), IST('2026-12-22T11:00')); // Fri -> Tue
  assert.equal(addWorkingDays(IST('2026-12-21T11:00'), 7), IST('2026-12-29T11:00')); // Mon -> Tue
});
test('junk addresses are not usable', () => {
  for (const bad of ['logo@2x.png', 'info@example.com', 'a@b', 'x@y.in\nBcc: z@z.in', 'a b@c.in', 'a@b@c.in', 'no-reply@clinic.in', 'noreply@clinic.in', 'you@yourdomain.com', '.a@c.in', 'a..b@c.in', 'a@-c.in', '<a@c.in>', 'a@c.in,b@c.in', '', null, 'x'.repeat(250) + '@c.in'])
    assert.equal(isUsableEmail(bad), false, String(bad));
  for (const good of ['dr@clinic.in', 'Dr.Rao+new@my-clinic.co.in', 'a@gmail.com']) assert.equal(isUsableEmail(good), true, good);
});
test('isMobile accepts Indian mobiles and refuses landlines', () => {
  for (const good of ['98765 43210', '+91 98765-43210', '919876543210', '098765 43210']) assert.equal(isMobile(good), true, good);
  for (const bad of ['0712-2345678', '07122345678', '7122345678', '12345', '5876543210', '', null, '+1 987 654 3210']) assert.equal(isMobile(bad), false, String(bad));
});
test('footer always has address and opt-out line, once', () => {
  const who = { senderName: 'Asha', legalName: 'Rajmudra Media', address: '1 Sample Road, Nagpur', signature: 'Asha\nRajmudra Media' };
  const text = composeBody('Hello\r\nthere\n\n', who);
  assert.ok(text.startsWith('Hello\nthere\n\nAsha')); assert.equal(text.split('1 Sample Road, Nagpur').length, 2); assert.equal(text.split('Reply STOP').length, 2);
  assert.equal(composeBody(text, who), text);
});
