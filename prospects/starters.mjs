// prospects/starters.mjs — the three templates the app comes with. Prices and fees follow the approved wording of
// 25 December 2026. Check meeticulous.com/pricing when they change.
export const STARTERS = [
  { name: 'First email', number: 1, subject: 'How clients pay for your {{service}}', body: `Hello {{first_name}},

I was reading your website. Clients pick a time for your {{service}} on Calendly, and then {{payment_step}}.

That leaves you matching payments to bookings by hand.

I work on Meeticulous. Your client picks a time and pays {{price}} by UPI, card or netbanking in the same step. The slot is confirmed after the payment goes through, not before.

Starter is free, and takes 9% of each paid appointment. With your PAN on file, that covers the payment charge, GST, TDS and TCS.

Would this save you any work?` },
  { name: 'What it costs', number: 2, subject: 'Who Meeticulous is wrong for', body: `Hello {{first_name}},

One thing I left out last time: if most of your calls are free, Calendly already does that well, and you should keep it.

Meeticulous helps when each {{service}} is paid. If a client cancels less than 6 hours before, or doesn't turn up, you are still paid. The refund rules are the same for every host: https://meeticulous.com/refund

If your bookings are above about ₹1,530 a month, yearly Pro costs less than Starter. It is ₹1,199 a year, with 0% commission on appointments with Pro. The payment charge and tax come off the payout.

Do you mostly take paid calls or free ones?` },
  { name: 'Last email', number: 3, subject: 'A last note about your bookings', body: `Hello {{first_name}},

This is my last email, so here is something you can use without us.

Ask for the payment first and hold the time second. One line on your booking page is enough: "Your {{service}} is confirmed once the payment arrives."

If you want that to happen by itself later, reply to this email and I will help you set it up.` },
];
