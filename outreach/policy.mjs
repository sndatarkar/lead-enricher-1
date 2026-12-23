// outreach/policy.mjs — the rules for sending. Pure: no database, clock or network.

// Emails allowed in a day. Grows with days on which mail was really sent, so a new
// mailbox earns its reputation slowly even if the PC is off for a while.
export function dailyCap(sentDays) {
  if (sentDays <= 2) return 20;
  if (sentDays <= 6) return 40;
  if (sentDays <= 10) return 70;
  return 100;
}
