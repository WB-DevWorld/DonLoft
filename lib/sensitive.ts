// Files and folders marked as identity, money or legal documents (docs/sensitive-files.md).
export type Sensitivity = 'identity' | 'money' | 'legal'
/** With `folder`, the mark is on that folder above the item. */
export type Sensitive = { kind: Sensitivity; folder?: string }

export const KINDS: Record<Sensitivity, { name: string; examples: string }> = {
  identity: {
    name: 'Identity document',
    examples: 'Passports, ID cards, and papers that prove who someone or a business is',
  },
  money: {
    name: 'Money document',
    examples: 'Bank, payment, salary and tax papers',
  },
  legal: {
    name: 'Legal document',
    examples: 'Contracts, court papers and evidence in a dispute',
  },
}
/** Such as "Money document, because it is in “Bank”". */
export const markOf = (x: { sensitive?: Sensitive }) =>
  x.sensitive
    ? KINDS[x.sensitive.kind].name +
      (x.sensitive.folder ? ', because it is in “' + x.sensitive.folder + '”' : '')
    : ''
/** The longest that people can have such a file at a time, and an app. */
export const MAX_SHARE_DAYS = 30
export const HANDOFF_DAYS = 7
