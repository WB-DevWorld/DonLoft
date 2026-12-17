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

export type Block = string | string[]
export type Section = { id: string; heading: string; body: Block[] }
