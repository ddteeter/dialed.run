# Inbound mail moves to a mailbox (D-210, #471)

Done by the owner on 2026-11-28. These lines replace the plan's
"Inbound mail" row, which describes Email Routing and a catch-all forward.

## 4. Email (Cloudflare Email Sending)

| step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | cites       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **Inbound mail**: every `@dialed.run` address is delivered to the LLC's mailbox at Fastmail (D-210), and the app names three (`src/lib/contracts/contact.ts`: `hello@` is the From line, `desk@` the appeal address and moderation Reply-To, `copyright@` the DMCA contact). In Fastmail, add `dialed.run` with a catch-all. In the zone's DNS: the two MX records Fastmail gives (`us1-smtp` and `us2-smtp.messagingengine.com`), its three DKIM CNAMEs (`fm1` to `fm3._domainkey`, DNS only), and the root SPF record `v=spf1 include:spf.messagingengine.com ?all`. **Email Routing stays off**: turning it off leaves its three root MX records and `cf2024-1._domainkey` behind, to delete by hand. Leave every `cf-bounce` record and `_dmarc` (`p=reject`) as they are: they are Email Sending's. Check: a message to each of the three arrives; a reply from `desk@` reads `signed-by: dialed.run` at the receiver; and an app email (a password reset) still reads `dkim=pass` with `s=cf-bounce` and `dmarc=pass`. | D-210, D-62 |

## 5. Third-party accounts

- **Fastmail**: the Standard plan, in the LLC's name, on US servers. A
  trial stops receiving mail when it ends unpaid, so it is paid before
  then. Its data protection agreement is the one the privacy policy's
  "Our mailbox" row relies on (`docs/legal/privacy-policy-sources.md`,
  "Owner's decisions of 2026-11-28").
