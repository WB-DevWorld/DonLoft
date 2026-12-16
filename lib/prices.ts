export const researchDate = '2026-12-16'
export type Plan =
  | 'b2'
  | 'ovh'
  | 'r2'
  | 'ia'
  | 'e2'
  | 'hetzner'
  | 'wasabi'
  | 'spaces'
  | 'scaleway'
  | 'aws'
  | 'azure'
  | 'gcs'
export type Tariff = {
  id: Plan
  name: string
  region: string
  source: string
  note: string
  currency: 'USD' | 'EUR'
  unit: 'GB' | 'GiB'
  hourly?: boolean
  bandwidthUnit?: 'GB'
  provisional?: boolean
  rates: {
    storage: number
    next?: number
    large?: number
    future?: number
    read: number
    write: number
    egress: number
    e2?: number
    e3?: number
    e4?: number
    minimum?: number
    free?: number
    included?: number
    multiple?: number
    freeReads?: number
    freeWrites?: number
    retrieval?: number
    days?: number
    event?: number
    floorHour?: number
  }
}
export type Rates = Tariff['rates']
export type Meter = keyof Rates
export const plans: Tariff[] = [
  {
    id: 'b2',
    name: 'Backblaze B2',
    region: 'EU Central · PAYG',
    currency: 'USD',
    unit: 'GB',
    source: 'https://www.backblaze.com/cloud-storage/pricing',
    rates: { storage: 0.00695, egress: 0.01, read: 0, write: 0, free: 10, multiple: 3, event: 0.4 },
    note: '30-day storage. Count Class D events after daily allowances. Confirm branded service terms and partner paths in writing.',
  },
  {
    id: 'ovh',
    name: 'OVHcloud',
    region: 'Paris · Standard 3-AZ',
    currency: 'EUR',
    unit: 'GiB',
    hourly: true,
    source: 'https://www.ovhcloud.com/fr/public-cloud/prices/',
    rates: {
      storage: 0.00001917,
      next: 0.00001712,
      large: 0.00001506,
      egress: 0,
      read: 0,
      write: 0,
    },
    note: 'Marginal charges change at 37,376,000 and 373,760,000 GiB-hours. Confirm region, availability and commercial eligibility.',
  },
  {
    id: 'r2',
    name: 'Cloudflare R2',
    region: 'Standard · PAYG',
    currency: 'USD',
    unit: 'GB',
    source: 'https://developers.cloudflare.com/r2/pricing/',
    rates: {
      storage: 0.015,
      future: 0.0185,
      egress: 0,
      read: 0.36,
      write: 4.5,
      free: 10,
      freeReads: 10,
      freeWrites: 1,
    },
    note: 'Use average daily peaks. New or renewed PAYG from 1 Jan 2027 uses the higher rate. Existing subscribers switch 15 Mar 2027. Compare full periods, excluding contract terms.',
  },
  {
    id: 'ia',
    name: 'Cloudflare R2 IA',
    region: 'Infrequent Access',
    currency: 'USD',
    unit: 'GB',
    source: 'https://developers.cloudflare.com/r2/pricing/',
    rates: { storage: 0.01, egress: 0, read: 0.9, write: 9, retrieval: 0.01, days: 30 },
    note: 'No free tier. Reads and copies trigger retrieval charges. Round storage, retrieval and each million-operation block up separately.',
  },
  {
    id: 'e2',
    name: 'IDrive e2',
    region: 'EU · PAYG',
    currency: 'USD',
    unit: 'GB',
    source: 'https://www.idrive.com/s3-storage-e2/pricing',
    rates: { storage: 0.006, egress: 0.01, read: 0, write: 0, minimum: 6, multiple: 3 },
    note: '1 TB minimum at list rates. Seek partner terms for third-party distribution before considering this route.',
  },
  {
    id: 'hetzner',
    name: 'Hetzner',
    region: 'Germany · Object Storage',
    currency: 'EUR',
    unit: 'GB',
    hourly: true,
    source: 'https://www.hetzner.com/storage/object-storage/',
    rates: {
      storage: 0.0000087,
      egress: 0.001,
      read: 0,
      write: 0,
      minimum: 6.49,
      floorHour: 0.0104,
      free: 1000,
      included: 1.5,
    },
    note: 'Full active month. Monthly cap covers 1 TB-hour per hour plus 1.5 GB outbound per hour. Enter billable storage with the 64 kB per-object minimum.',
  },
  {
    id: 'wasabi',
    name: 'Wasabi',
    region: 'Europe · PAYG',
    currency: 'USD',
    unit: 'GiB',
    source: 'https://wasabi.com/pricing/faq',
    rates: {
      storage: 7.99 / 1024,
      egress: 0,
      read: 0,
      write: 0,
      minimum: 7.99,
      days: 90,
      multiple: 1,
    },
    note: '1 TiB floor on active storage. Enter billable volume including 4 KB object minimum. Check API policy. Outbound above active storage requires provider review.',
  },
  {
    id: 'spaces',
    name: 'DigitalOcean',
    region: 'Spaces Standard · EU',
    currency: 'USD',
    unit: 'GiB',
    source: 'https://docs.digitalocean.com/products/spaces/details/pricing/',
    rates: {
      storage: 0.02,
      egress: 0.01,
      read: 0,
      write: 0,
      minimum: 5,
      free: 250,
      included: 1024,
    },
    note: 'Full subscription. Model uses an independent CDN. With the built-in CDN, include additional edge-to-viewer bytes in extra outbound.',
  },
  {
    id: 'scaleway',
    name: 'Scaleway',
    region: 'Paris · Standard Multi-AZ',
    currency: 'EUR',
    unit: 'GB',
    hourly: true,
    source: 'https://www.scaleway.com/en/pricing/storage/',
    rates: { storage: 0.000022, egress: 0.01, read: 0, write: 0, included: 75 },
    note: 'Hourly storage is prorated here. Started GB-hour rounding may differ. Monthly egress allowance is shared. API requests included. Verify public delivery and jurisdiction terms.',
  },
  {
    id: 'aws',
    name: 'Amazon S3',
    region: 'Ireland · Standard',
    currency: 'USD',
    unit: 'GiB',
    source: 'https://aws.amazon.com/s3/pricing/',
    rates: {
      storage: 0.023,
      next: 0.022,
      large: 0.021,
      egress: 0.09,
      e2: 0.085,
      e3: 0.07,
      e4: 0.05,
      read: 0.4,
      write: 5,
      included: 100,
    },
    note: 'First 50 / next 450 TiB. Internet tier widths 10 / 40 / 100 TiB then remainder. The initial allowance is shared across services. Excludes KMS and acceleration.',
  },
  {
    id: 'azure',
    name: 'Azure Blob',
    region: 'West Europe · Hot LRS',
    currency: 'USD',
    unit: 'GiB',
    bandwidthUnit: 'GB',
    source: 'https://azure.microsoft.com/en-us/pricing/details/storage/blobs/',
    rates: {
      storage: 0.0196,
      next: 0.018816,
      large: 0.018032,
      egress: 0.087,
      e2: 0.083,
      e3: 0.07,
      e4: 0.05,
      read: 0.43,
      write: 5.4,
      included: 100,
    },
    note: 'Single data center. Quote ZRS for zone redundancy. Storage first 50 / next 450 TiB. Premium internet tier widths 10 / 40 / 100 / 350 TB. Reconcile bandwidth above 10,100 GB with invoice tiers. Recheck January 2027.',
  },
  {
    id: 'gcs',
    name: 'Google Cloud',
    region: 'Belgium · Regional Standard',
    currency: 'USD',
    unit: 'GiB',
    source: 'https://cloud.google.com/storage/pricing',
    provisional: true,
    rates: { storage: 0.02, egress: 0.12, e2: 0.11, e3: 0.08, read: 0.4, write: 5 },
    note: 'Check Belgium SKU before use. Flat namespace. Internet to Ghana or Nigeria. Tiers change at 10 and 150 TiB. No US allowance.',
  },
]
export function labels(p: Tariff): Record<Meter, string> {
  const u = p.unit + (p.hourly ? '·h' : '·month')
  const gb = p.bandwidthUnit || p.unit
  return {
    storage: 'Storage / ' + u,
    next: 'Tier 2 / ' + u,
    large: 'Tier 3 / ' + u,
    future: '2027 rate / GB·month',
    egress: 'Outbound / ' + gb,
    e2: 'Outbound 2 / ' + gb,
    e3: 'Outbound 3 / ' + gb,
    e4: 'Outbound 4 / ' + gb,
    write: 'Writes / million',
    read: 'Reads / million',
    minimum: p.id === 'hetzner' ? 'Base cap / month' : 'Base or floor / month',
    floorHour: 'Base / hour',
    days: 'Minimum days',
    free: 'Included ' + p.unit,
    included: 'Included outbound ' + gb + (p.id === 'hetzner' ? ' / h' : ''),
    multiple: p.id === 'wasabi' ? 'Policy limit × storage' : 'Free outbound × storage',
    freeReads: 'Free reads (M)',
    freeWrites: 'Free writes (M)',
    retrieval: 'Retrieval / GB',
    event: 'Class D / million',
  }
}
export const meters = (p: Tariff) => Object.keys(p.rates) as Meter[]
export const schedule = (existing: boolean) => (existing ? '2027-03-15' : '2027-01-01')
export const base = (id: Plan) => plans.find((p) => p.id === id)!
export function validDate(day: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    !isNaN(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  )
}
export function checkRates(id: Plan, r: Rates) {
  const all = meters(base(id))
  if (
    Object.keys(r).length !== all.length ||
    !all.every((k) => {
      const v = r[k]
      return (
        v !== undefined &&
        Number.isFinite(v) &&
        v >= 0 &&
        v <= 1e6 &&
        (k !== 'days' || Number.isInteger(v))
      )
    })
  )
    throw Error('Enter a non-negative value for each meter. Days must be whole numbers.')
}
export type Revision = {
  id: Plan
  rates: Rates
  source: string
  reason: string
  checked: string
  at: string
}
export function checkRevision(rev: Revision, today: string) {
  const { id, source, reason, checked, at, rates } = rev
  const orig = base(id)
  if (
    !orig ||
    typeof source !== 'string' ||
    typeof checked !== 'string' ||
    typeof at !== 'string' ||
    typeof reason !== 'string' ||
    reason.trim().length < 4 ||
    reason.length > 300 ||
    !validDate(checked) ||
    checked > today ||
    !Number.isFinite(Date.parse(at))
  )
    throw Error('Provide a verification date through today and a reason of 4–300 characters.')
  const url = new URL(source)
  const hosts = [
    new URL(orig.source).hostname,
    ...(id === 'aws'
      ? ['pricing.us-east-1.amazonaws.com']
      : id === 'azure'
        ? ['prices.azure.com']
        : []),
  ]
  if (
    url.protocol !== 'https:' ||
    !hosts.includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    source.length > 800
  )
    throw Error('Use a public HTTPS price page on the original provider host.')
  checkRates(id, rates)
}
export function importProposal(obj: unknown, today: string) {
  const data = obj as {
    schema: string
    provider: Plan
    rates: Rates
    source: string
    checked: string
  }
  if (
    !data ||
    data.schema !== 'donloft.lookup.1' ||
    !['aws', 'azure'].includes(data.provider) ||
    !data.rates ||
    Object.keys(data.rates).length !== 3 ||
    Object.values(data.rates).some((v) => !Number.isFinite(v) || v <= 0) ||
    Object.keys(data.rates).some((k) => !['storage', 'write', 'read'].includes(k))
  )
    throw Error('Choose an AWS or Azure donloft.lookup.1 proposal.')
  const rev = {
    id: data.provider,
    source: data.source,
    checked: data.checked,
    reason: 'Public API · verify remaining meters',
    rates: { ...base(data.provider).rates, ...data.rates },
    at: new Date().toISOString(),
  }
  checkRevision(rev, today)
  return { ...rev, proposed: data.rates }
}
