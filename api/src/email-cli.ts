// Email settings check, run once after they change (docs/ops/email.md):
//   node dist/email-cli.js you@example.com     send one test message
import { randomUUID } from 'node:crypto'
import { loadConfig } from './config.ts'
import { normalizeEmail, smtpSender } from './email.ts'

const to = normalizeEmail(process.argv[2])
const { email, siteUrl } = loadConfig()
if (!to) throw new Error('Name the address to send a test message to.')
if (!email) throw new Error('Set DONLOFT_SMTP_HOST and the other email settings first.')
await smtpSender(email)({
  id: randomUUID(),
  to,
  subject: 'DonLoft email works',
  text: `This test message was sent by DonLoft at ${siteUrl}.\n`,
})
console.log(`${email.host} accepted the message. Check that it arrived, and not under spam.`)
