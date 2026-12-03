## Built for the deletion and email tail, part 2 (wave 25, design 326)

**D8's closed-account panel draws a link still in its send window** (#1469;
the owner, 2026-12-03). No board draws it. A deletion link that runs out
within the send window (10 minutes) of the page load is neither "sent a
week ago" nor expired: it is still being sent, or a sent link in its last
minutes, and the row cannot tell which. The panel shows Reopen only, as
for a sent link, and its status reads, in the existing bracket and line:

- tag: `Live until <time>`, a 24-hour time in UTC, as every Desk time;
- line: "Send again after it runs out."

No Send again pill: a press would be refused while the link is live.
