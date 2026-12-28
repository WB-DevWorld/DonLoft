// Words for abuse reports, blocks and audit records (docs/32-moderation.md).
import type { AuditRecord, ReportReason, TargetKind } from './api'

/** What a person reporting something chooses from. */
export const reasonChoices: [ReportReason, string][] = [
  ['malware', 'A virus or harmful software'],
  ['scam', 'A scam, or someone pretending to be another'],
  ['child_safety', 'Sexual content involving a child'],
  ['violence', 'Threats, hate or violence'],
  ['privacy', 'Someone’s private information'],
  ['copyright', 'Someone’s work, used without permission'],
  ['other', 'Something else'],
]
export const reasonWords = Object.fromEntries(reasonChoices) as Record<ReportReason, string>

export const viaWords = {
  public: 'Public page',
  review: 'Review link',
  gallery: 'Collection page',
  request: 'File request',
  shared: 'Shared with the reporter',
  delivery: 'Several files in one link',
  client: 'Client page',
}
export const targetWords: Record<TargetKind | 'workspace', string> = {
  file: 'file',
  collection: 'collection',
  request: 'file request',
  delivery: 'link with several files',
  client: 'client page',
  workspace: 'workspace',
}

/** What the owner is told unless staff write something else. */
export const ownerMessage = (kind: TargetKind | 'workspace', reason: ReportReason) => {
  const why: Record<ReportReason, string> = {
    malware: 'it seems to hold harmful software',
    scam: 'it seems to be used for a scam',
    child_safety: 'it seems to break our rules on child safety',
    violence: 'it seems to break our rules on threats, hate or violence',
    privacy: 'it seems to show someone’s private information',
    copyright: 'someone says it is their work, used without permission',
    other: 'it seems to break our terms',
  }
  return `We blocked this ${targetWords[kind]} because ${why[reason]}. Contact support if you think this is wrong.`
}

const actionWords: Record<string, string> = {
  'account.close': 'Asked to close a DonLoft account',
  'account.keep': 'Kept an account that was closing',
  'account.closed': 'Closed a DonLoft account after its waiting time',
  'grant.create': 'Shared a file with a person',
  'grant.revoke': 'Took a person’s access away',
  'invite.create': 'Made an invitation',
  'invite.claim': 'Accepted an invitation',
  'handoff.create': 'Gave a file to an app',
  'handoff.end': 'Ended an app’s access to a file',
  'team.create': 'Opened a team workspace',
  'team.settings': 'Changed a team’s rules',
  'team.member.allow': 'Let a member in, or changed what they may do',
  'team.member.remove': 'Took a member’s access away',
  'plan.save': 'Added or changed a plan',
  'plan.delete': 'Deleted a plan',
  'public-limit.save': 'Changed the daily limit for links and public pages',
  'plan.assign': 'Changed a workspace’s plan',
  'storage.rules': 'Changed the storage rules',
  'storage.move': 'Started moving stored files',
  'storage.stop': 'Stopped moving stored files',
  'storage.delete-damaged': 'Asked for a damaged copy to be deleted',
  'cost.save': 'Recorded a bill',
  'cost.remove': 'Removed a bill',
  'webhook.create': 'Added a webhook',
  'webhook.update': 'Changed a webhook',
  'webhook.delete': 'Removed a webhook',
  'webhook.rotate': 'Changed a webhook’s secret',
  'app.connect': 'Connected an app',
  'app.identity': 'Changed an app’s AccessLobby ID',
  'app.rename': 'Renamed an app',
  'app.on': 'Switched an app on',
  'app.off': 'Switched an app off',
  'app.space': 'Gave an app a separate storage',
  'report.open': 'Opened an abuse report',
  'report.dismiss': 'Closed a report without blocking',
  'takedown.create': 'Blocked something',
  'takedown.lift': 'Lifted a block',
  'hold.place': 'Kept a file from being deleted for good',
  'hold.release': 'Let a kept file be deleted again',
  'support.lookup': 'Looked something up for support',
  'audit.read': 'Read the audit records',
}
/** An action in words; one this version does not know keeps its own name. */
export const auditWords = (action: string) => actionWords[action] ?? action

/** Groups for the filter: the first part of an action's name. */
export const auditGroups: [string, string][] = [
  ['', 'Everything'],
  ['takedown', 'Blocks'],
  ['report', 'Abuse reports'],
  ['hold', 'Files kept as evidence'],
  ['support', 'Support lookups'],
  ['audit', 'Reading of these records'],
  ['grant', 'Sharing with people'],
  ['invite', 'Invitations'],
  ['handoff', 'Files given to apps'],
  ['team', 'Teams'],
  ['app', 'Connected apps'],
  ['webhook', 'Webhooks'],
  ['plan', 'Plans'],
  ['cost', 'Bills'],
]

/** Why it was done, from what the record keeps. */
export function auditReason({ detail }: Pick<AuditRecord, 'detail'>) {
  const text = (k: string) => (typeof detail[k] === 'string' ? (detail[k] as string) : '')
  const reason = reasonWords[text('reason') as ReportReason] ?? ''
  return [reason, text('note')].filter(Boolean).join('. ')
}

/** Why an upload stopped, for staff to repeat to a customer. */
export const uploadAdvice: Record<string, string> = {
  created: 'It was started, and no part of the file arrived.',
  uploading: 'Parts are still missing. The customer can choose the same file again.',
  verifying: 'All parts arrived and are being checked.',
  scanning: 'All parts arrived and are being checked.',
  ready: 'It finished.',
  rejected: 'The file that arrived differs from the one sent. Uploading it again usually helps.',
  expired: 'It was not finished in time and was cleaned up. It has to start again.',
  aborted: 'The customer cancelled it.',
  failed: 'Storage did not answer. Uploading it again usually helps.',
  conflict: 'The file changed while the new version was uploading. Upload it again.',
}
