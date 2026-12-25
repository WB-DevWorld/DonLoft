# Email DonLoft sends

DonLoft sends an invitation to the address it names, a notice that files arrived for a file request
when its owner asked for one, and two messages to someone who [closes their account](../closing-an-account.md#the-two-emails):
when the wait starts and when it is over. Everything else is in the app.

**It is off until `DONLOFT_SMTP_HOST` is set.** Until then an invitation still works: the owner
copies the link and sends it. Nothing is queued for later.

## Switch it on

DonLoft speaks SMTP, so any provider works and changing provider is a change of settings.

1. Open an account with a provider and verify the sending domain there (its DNS records for SPF and
   DKIM go in Cloudflare). Mail from an unverified domain is refused or lands in spam.
2. In Dokploy, open the app's Environment and set these. Keys go there only, never in Git or chat.

   | Setting | Meaning | With Resend |
   | --- | --- | --- |
   | `DONLOFT_SMTP_HOST` | the provider's SMTP server | `smtp.resend.com` |
   | `DONLOFT_SMTP_PORT` | default 587 | `587` |
   | `DONLOFT_SMTP_USER` | user name | `resend` |
   | `DONLOFT_SMTP_PASSWORD` | password or API key | the API key |
   | `DONLOFT_EMAIL_FROM` | sender, on the verified domain | `DonLoft <hello@donloft.com>` |

   Links use the site of the AccessLobby callback. `DONLOFT_SITE_URL` overrides it, and is needed
   with test sign-in. `DONLOFT_SMTP_TLS` is `starttls`, or `implicit` on ports 465 and 2465;
   DonLoft does not send without encryption.
3. Deploy, then send a test from the api container: `node dist/email-cli.js you@example.com`.
4. Put the provider's name in the privacy notice (`app/legal/privacy/page.tsx`, `[EMAIL PROVIDER]`).

Hetzner blocks outgoing ports 25 and 465 on new servers. Port 587 is open.

## How it behaves

- An email is written to the database with the change it belongs to and sent within seconds. A
  failure is tried again for about a day, then the panel says it could not be delivered.
- An invitation that was withdrawn, used or has expired meanwhile is not sent.
- Notices for one file request are gathered for 10 minutes. They name the request, not the files.
- At most 50 invitations a day for each workspace and 10 for each address, so DonLoft cannot be
  used to send spam. Over that, the link is still made and the owner sends it.
- Messages are plain text. Addresses, names and links are never logged. A sent message keeps no
  contents, and its record is removed after 30 days.
- `/metrics` shows the queue as `emails` ([monitoring](monitoring.md)).

While staging has its password gate, someone invited there needs that password as well.
