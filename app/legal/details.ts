/**
 * Company details used by the Terms and Privacy pages. Replace every bracketed placeholder
 * before launch, then set DRAFT to false once the texts have been approved.
 */
export const LEGAL = {
  company: '[COMPANY LEGAL NAME]',
  country: '[COUNTRY OF REGISTRATION]',
  address: '[REGISTERED ADDRESS]',
  privacyEmail: '[PRIVACY EMAIL]',
  supportEmail: '[SUPPORT EMAIL]',
  copyrightEmail: '[COPYRIGHT NOTICES EMAIL]',
  regulator: '[DATA PROTECTION AUTHORITY]',
  minimumAge: '[16]',
  effective: '[EFFECTIVE DATE]',
}
export const DRAFT = true

/** Days between asking to close an account and its end. The server's own number is
 * ACCOUNT_CLOSING_DAYS in api/src/config.ts; api/tests/account.test.ts keeps the two equal. */
export const CLOSING_DAYS = 30
/** Days a copy of the database can last: 14 on the server, this many away from it
 * (docs/ops/production.md). */
export const BACKUP_DAYS = 90
/** Days the storage provider still holds a deleted file, set by deploy/production/storage-setup.mjs. */
export const KEPT_DELETED_DAYS = 30

export type Block = string | string[]
export type Section = { id: string; heading: string; body: Block[] }
