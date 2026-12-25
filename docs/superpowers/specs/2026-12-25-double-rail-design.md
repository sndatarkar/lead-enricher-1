# Double rail: Leader, Mailer, Poster

Approved by the owner in chat on 25 December 2026.

**Why:** one app now holds more than one tool. The single side menu mixed finding leads, email and
admin, and there was no place for the next tool.

## What people see

| First rail | Second rail |
|---|---|
| Leader | Dashboard, Leads, Search, Backlinks (owner), and whether a search is running |
| Mailer | Emails, Replies, Settings (owner; moved from the bottom of the Dashboard) |
| Poster | One "Coming soon" page |
| People (owner), name, Sign out | None: they cover every tool |

- Clicking a tool opens its second rail and the last screen used there since the page was opened.
- Clicking the open tool hides the second rail; clicking again shows it.
- Mailer shows how many replies are waiting, whichever tool is open.
- On a narrow window the rails become two rows at the top.
- Old addresses such as `#emails` and `#leads` keep working.

## Not changing

Colours, stored data, routes, who may see what, and how emails are approved and sent. Poster itself
is a separate project with its own design.

## Approaches

1. **Group the existing screens in the page (chosen).** One list says which screens belong to which
   tool. No server change and every old link works.
2. A page per tool. Cleaner files, but shared code would be split or repeated, and unsaved email
   edits would be lost when switching.
3. A folding single menu. Smallest change, but it isn't the double rail that was asked for.

## Plan

All in `public/index.html`, plus the README's directions and one test.

1. Test in `test/ui-server.test.mjs`: every screen has a section, belongs to one tool (People to
   none) and can be reached; owner screens stay owner-only; email settings left the Dashboard.
2. `TOOLS` maps a tool to its screens. `route()` picks the tool, `paintRails()` draws both rails.
3. Move the email settings panel to its own screen and load it there.
4. Run all tests, then check as owner and as GTM Engineer, wide and narrow, in a browser.
