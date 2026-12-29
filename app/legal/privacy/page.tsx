import type { Metadata } from 'next'
import { BACKUP_DAYS, KEPT_DELETED_DAYS, CLOSING_DAYS, LEGAL, type Section } from '../details'
import { LegalPage } from '../LegalPage'

export const metadata: Metadata = {
  title: 'Privacy notice · DonLoft',
  description:
    'What DonLoft collects, why, who helps run the service, how long data is kept and your rights.',
  alternates: { canonical: '/legal/privacy/' },
}

const sections: Section[] = [
  {
    id: 'who',
    heading: 'Who we are',
    body: [
      `DonLoft is run by ${LEGAL.company}, registered in ${LEGAL.country} at ${LEGAL.address} ("we", "us"). We are the controller of the personal data described in this notice.`,
      `For anything about your data, write to ${LEGAL.privacyEmail}. We answer within 30 days, sooner where the law requires.`,
    ],
  },
  {
    id: 'what',
    heading: 'What we collect',
    body: [
      'We collect only what we need to run your storage:',
      [
        'Your account identifier from AccessLobby, the sign-in service DonLoft uses. With your permission AccessLobby can also share your name and email address. We never see your AccessLobby password.',
        'The files you upload and their details: names, folders, sizes, file types, checksums, versions and the times you changed them.',
        'Sharing records: who you shared an item with, what they may do and when the access ends. An invitation holds the email address you send it to. When you ask for access, the people who can give it see your name, your email address and your message.',
        'For files shared with you: a random number for each browser that opened them, so the owner can see whether a withdrawn file has been let go. It is removed when you sign out.',
        'Storage usage, so we can apply your storage limit.',
        'Security and service records: sign-in sessions, the IP address and browser of each request, errors and an audit trail of important actions, such as deleting a file or changing access.',
        'When you open a file that is marked as an identity, money or legal document: that you did, and when. The people who manage that workspace can see it.',
        'When a review link was first opened, but not by whom. From this and the sharing records we count, for all of DonLoft together, how many people send files each week and how much of it is opened or answered. These totals name no file and no person.',
        'When you approve a file or ask for changes through a link: the name and message you type, and when. The sender sees them, and anyone with the same link sees your name and answer.',
        'What you tell us when you contact support.',
        'Reports of harmful or unlawful content: what was reported and why, anything you add, and an email address if you give one. The owner is not told who reported it.',
      ],
      'We do not sell your data, show advertising or use third-party analytics or tracking.',
    ],
  },
  {
    id: 'files',
    heading: 'Your files',
    body: [
      'Your files belong to you. We store them to keep them available to you and to the people you share them with. We do not look at their contents, except where you ask us to (for example in a support request), where automated checks need to process them to keep the service safe (for example scanning for malware or making a preview you asked for), where someone reports a file that you made public or shared with them, or where the law requires it. Support staff can see the type, size and state of a file, not its name or contents; a report also shows its name.',
      'People you share files with can see and download them within the access you give, and can keep copies they downloaded. Withdrawing access stops new access; it cannot recall earlier downloads.',
    ],
  },
  {
    id: 'why',
    heading: 'Why we use it, and on what basis',
    body: [
      [
        'To provide DonLoft under our Terms: storing, versioning, sharing and deleting your files, and applying storage limits (necessary for our contract with you).',
        'To keep DonLoft secure and working: preventing abuse, investigating problems and keeping backups (our legitimate interest in a safe, reliable service).',
        'To meet legal obligations, such as answering lawful requests or keeping records the law requires.',
        'To contact you about your account or important changes to the service (contract and legitimate interest). We send marketing only if you agree, and you can stop it at any time.',
      ],
    ],
  },
  {
    id: 'cookies',
    heading: 'Cookies and storage in your browser',
    body: [
      'DonLoft uses one essential cookie to keep you signed in, plus a matching anti-forgery check. They are needed for the service to work, so they do not require consent. The sign-in cookie ends when you sign out or after a few hours without use.',
      'When you open a file through a link, DonLoft may keep up to three small cookies for that link only: that you gave its password (12 hours), that your visit was counted (1 hour), and that your download was counted (1 hour, or 24 hours for a link with several files). The person who sent the link sees how often it was opened and downloaded, and when. They do not say who you are, and neither does what the sender sees.',
      'When a public page is opened, DonLoft adds one to that page’s count for the day, and the page’s owner can see the count. It does not record who opened it.',
      'The DonLoft app also keeps a copy of the app itself in your browser so it opens quickly and offline.' +
        (process.env.NEXT_PUBLIC_API_URL
          ? ''
          : ' The local preview stores sample files in your browser only; clearing your browser data removes them.'),
    ],
  },
  {
    id: 'who-helps',
    heading: 'Who helps us run DonLoft',
    body: [
      'We use a few service providers. They process data only on our instructions and under data-protection terms:',
      [
        'AccessLobby, for sign-in and your account identity.',
        'Hetzner Online GmbH (Germany), which hosts our servers and database.',
        'Cloudflare, which delivers the website and protects it from attacks.',
        'Backblaze, which stores the files you upload (encrypted at rest).',
        '[EMAIL PROVIDER], which delivers the emails DonLoft sends: invitations, notices you ask for, and messages about closing your account.',
      ],
      'We may also disclose data when the law requires it, to protect people from harm, or as part of a merger or sale of the business, in which case this notice continues to protect your data.',
    ],
  },
  {
    id: 'transfers',
    heading: 'Where your data is processed',
    body: [
      `Our servers are in the European Union. Some providers may process data in other countries. Where data leaves ${LEGAL.country} or the European Economic Area, we rely on the safeguards the law requires, such as adequacy decisions or standard contractual clauses.`,
    ],
  },
  {
    id: 'retention',
    heading: 'How long we keep data',
    body: [
      [
        'Files and their versions: until you delete them. The owner of a workspace can also set a limit on how long earlier versions stay.',
        'Items in Trash: deleted for good 30 days after you trash them, unless the Storage page shows another time, or sooner if you empty Trash.',
        `Deleted files: for up to ${KEPT_DELETED_DAYS} more days our storage provider keeps them locked away, so that we can undo a serious mistake or an attack. Nobody can open them in DonLoft during that time.`,
        'Temporary files an app stores in its own space: until the time the app set.',
        `Database backups: 14 days on our server, and up to ${BACKUP_DAYS} days in a protected copy elsewhere. They hold records, such as names of files and who could open them, not the files. If we ever restore one, accounts that were closed stay closed.`,
        'Sign-in sessions: until you sign out or they expire.',
        'Reports of harmful content: the details, contact address and link until 180 days after we decide. We keep the reason and the decision.',
        'Security logs: up to [90] days, longer only while we investigate an incident.',
        `Your account: until you close it. It ends ${CLOSING_DAYS} days after you ask; until then you can change your mind. Then we delete your name, your sign-in link to AccessLobby and the files in your own workspace. Files you added to a team stay with the organization, without your name.`,
        `If your AccessLobby account ends, we are not told, and your DonLoft account stays until you ask us to close it. Write to ${LEGAL.privacyEmail}.`,
        'Files we must keep by law or as evidence: until that ends, closed to everyone, also when your account has closed.',
        'The record of important actions, such as sharing a file or closing an account: it has no end date. It holds no names of people or files. After your account closes it shows a random number that no longer leads to you.',
      ],
    ],
  },
  {
    id: 'security',
    heading: 'How we protect it',
    body: [
      'Connections use HTTPS. Every uploaded part is checked against its fingerprint (SHA-256), files are kept with a storage provider that encrypts them at rest, access is checked on every request, and staff access is limited to what their work needs. No system is perfectly secure; if a breach affects your data we will tell you and the authorities as the law requires.',
    ],
  },
  {
    id: 'rights',
    heading: 'Your rights',
    body: [
      'Depending on where you live (for example under the EU and UK GDPR or the Ghana Data Protection Act, 2012), you can:',
      [
        'get a copy of your personal data, and export your files;',
        'correct data that is wrong;',
        'have your data deleted: close your account in Settings, or ask us;',
        'object to, or ask us to limit, some uses;',
        'receive data you gave us in a portable format;',
        'withdraw consent you gave, without affecting earlier use.',
      ],
      `Write to ${LEGAL.privacyEmail}, also if you can no longer sign in. We may need to confirm your identity first. You can also complain to ${LEGAL.regulator} or the data protection authority where you live.`,
    ],
  },
  {
    id: 'children',
    heading: 'Children',
    body: [
      `DonLoft is not meant for children under ${LEGAL.minimumAge}. If you think a child has given us data, contact us and we will delete it.`,
    ],
  },
  {
    id: 'changes',
    heading: 'Changes to this notice',
    body: [
      'If we change this notice, we will update the date above. For important changes we will tell you in DonLoft or by email before they take effect.',
    ],
  },
]

export default function Privacy() {
  return (
    <LegalPage
      title="Privacy notice"
      intro="This notice explains what personal data DonLoft collects when you store, share and publish files, why we use it, who helps us and the choices you have."
      sections={sections}
    />
  )
}
