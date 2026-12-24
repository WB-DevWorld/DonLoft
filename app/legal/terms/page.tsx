import type { Metadata } from 'next'
import { CLOSING_DAYS, LEGAL, type Section } from '../details'
import { LegalPage } from '../LegalPage'

export const metadata: Metadata = {
  title: 'Terms of service · DonLoft',
  description: 'The agreement between you and DonLoft for storing, sharing and publishing files.',
  alternates: { canonical: '/legal/terms/' },
}

const sections: Section[] = [
  {
    id: 'agreement',
    heading: 'This agreement',
    body: [
      `These terms are an agreement between you and ${LEGAL.company}, registered in ${LEGAL.country} ("DonLoft", "we", "us"). By using DonLoft you accept them. If you use DonLoft for an organization, you confirm you may accept them for it, and "you" includes that organization.`,
      'Our Privacy notice explains how we handle personal data and is part of these terms.',
    ],
  },
  {
    id: 'account',
    heading: 'Your account',
    body: [
      `You sign in to DonLoft with AccessLobby. You must be at least ${LEGAL.minimumAge} years old, give accurate details and keep your sign-in secure. You are responsible for what happens under your account; tell us straight away at ${LEGAL.supportEmail} if you think someone else is using it.`,
    ],
  },
  {
    id: 'content',
    heading: 'Your files stay yours',
    body: [
      'You keep all rights in the files you upload. You give us permission to store, copy, process and transmit them only as needed to run DonLoft for you, for example to keep versions, make previews you ask for, keep backups and deliver files to people you share them with. This permission ends when the files are deleted, except for copies in backups until those expire.',
      'You confirm you have the rights needed to upload and share your files.',
    ],
  },
  {
    id: 'sharing',
    heading: 'Sharing and publishing',
    body: [
      'You decide who can see your files. When you share or publish something, the people who receive it can view and download it within the access you give, and may keep copies. Withdrawing access stops new access but cannot recall copies already downloaded. Check what you share before you share it.',
    ],
  },
  {
    id: 'acceptable-use',
    heading: 'Acceptable use',
    body: [
      'Do not use DonLoft to:',
      [
        'break the law or infringe anyone’s rights, including copyright and privacy;',
        'store or share child sexual abuse material, terrorist content, or content that incites violence or harassment;',
        'distribute malware, phishing pages or spam;',
        'probe, overload or work around DonLoft’s security, limits or access controls;',
        'resell or offer DonLoft as a file host for others without our written agreement.',
      ],
      'We may remove content or limit an account that breaks these rules, and we report illegal content where the law requires.',
    ],
  },
  {
    id: 'storage',
    heading: 'Storage limits, plans and fees',
    body: [
      'Each account has a storage limit. Earlier versions and items in Trash count toward it until they are deleted. If you reach the limit, new uploads stop until you free space or move to a larger plan.',
      '[PLANS AND PRICING: describe the free allowance, paid plans, billing period, taxes, renewals, cancellation and refunds here once decided.]',
    ],
  },
  {
    id: 'deletion',
    heading: 'Trash, deletion and backups',
    body: [
      'Items you move to Trash can be restored for 30 days, unless the Storage page shows another time for your workspace. After that, or when you empty Trash, they are deleted permanently and cannot be recovered by you or by us, except from our short-term backups in a disaster.',
      'Earlier versions of a file stay until you delete them, or until they pass a limit the workspace’s owner has set. Deleted versions cannot be recovered.',
      'DonLoft keeps versions and backups to protect the service, but it is not a substitute for your own copies of irreplaceable files.',
    ],
  },
  {
    id: 'availability',
    heading: 'Availability and changes',
    body: [
      'We work to keep DonLoft available and your files safe, but the service may be interrupted for maintenance, upgrades or reasons outside our control. Features marked as previews or beta may change or end.',
      'We may change DonLoft over time. If we end a feature you rely on, or the whole service, we will give you reasonable notice and time to export your files.',
    ],
  },
  {
    id: 'export',
    heading: 'Taking your files with you',
    body: [
      `You can download your files at any time, or copy your whole workspace to storage of your own. When you ask us to close your account you have ${CLOSING_DAYS} days to do so before your files are deleted.`,
      `If we close your account, you will have at least ${CLOSING_DAYS} days to export your files before they are deleted, unless the closure is for a serious breach of these terms or the law requires otherwise.`,
    ],
  },
  {
    id: 'suspension',
    heading: 'Suspension and closing your account',
    body: [
      `You can stop using DonLoft and close your account at any time, in Settings. It closes ${CLOSING_DAYS} days after you ask. Until then nobody else can open your files, you can open and download them, and you can change your mind.`,
      'When it closes, the files in your own workspace, their earlier versions and what apps stored for you are deleted for good. Files you added to a team belong to the organization and stay there, without your name. A file we must keep by law or as evidence stays closed to everyone and is deleted when that ends.',
      'This closes your DonLoft account only. Your AccessLobby account, which you may use for other services, is not ours to close.',
      `If your AccessLobby account ends first, you can no longer sign in to DonLoft, and AccessLobby does not tell us. Your files stay here, and what you shared stays shared, until you ask us to close your DonLoft account: write to ${LEGAL.supportEmail}.`,
      'We may suspend or close an account that seriously or repeatedly breaks these terms, puts others at risk, or where the law requires it. Where we can, we will tell you why and give you a chance to respond first.',
    ],
  },
  {
    id: 'copyright',
    heading: 'Copyright and content complaints',
    body: [
      `If you believe content on DonLoft infringes your rights or is illegal, send a notice to ${LEGAL.copyrightEmail} with: who you are, the content (with its link), why it infringes or is illegal, and a statement that your notice is accurate. We review notices promptly and may remove or disable access to the content. The person who shared it can respond.`,
    ],
  },
  {
    id: 'warranty',
    heading: 'Our responsibility',
    body: [
      'DonLoft is provided "as is". To the extent the law allows, we do not promise that it will be uninterrupted or error-free, or that it suits a particular purpose.',
      '[LIABILITY CAP: to the extent the law allows, our total liability for any claim is limited to the greater of the fees you paid us in the 12 months before the claim or [AMOUNT], and we are not liable for indirect or consequential losses such as lost profits or data you could have kept elsewhere.]',
      'Nothing in these terms limits liability that cannot be limited by law, such as for fraud or for death or personal injury caused by negligence, or your rights as a consumer.',
    ],
  },
  {
    id: 'changes',
    heading: 'Changes to these terms',
    body: [
      'We may update these terms. For important changes we will tell you at least 30 days before they apply. If you keep using DonLoft after that, the new terms apply; if you disagree, you can export your files and close your account.',
    ],
  },
  {
    id: 'law',
    heading: 'Law and disputes',
    body: [
      `These terms are governed by the laws of ${LEGAL.country}, and its courts handle disputes, unless the law where you live as a consumer gives you the right to use your local courts and laws. Please contact us first; most problems can be solved quickly.`,
    ],
  },
  {
    id: 'contact',
    heading: 'Contact',
    body: [
      `${LEGAL.company}, ${LEGAL.address}. Support: ${LEGAL.supportEmail}. Privacy: ${LEGAL.privacyEmail}.`,
    ],
  },
]

export default function Terms() {
  return (
    <LegalPage
      title="Terms of service"
      intro="These terms explain what you can expect from DonLoft and what we expect from you when you store, share and publish files."
      sections={sections}
    />
  )
}
