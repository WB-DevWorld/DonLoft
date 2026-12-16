import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseProposal, fetchProposal } from '../lib/publicLookup.mjs'

const now = new Date('2026-12-16T22:00:00Z')
const then = '2026-12-01T00:00:00Z'
const later = '2027-03-01T00:00:00Z'
const capacity = '4AJHPB29ZPVFADXP'
const write = '578M9UJHH6X5PZVC'
const read = 'ZCQD4CM637S7D8U5'

// Deliberately different from list prices so a stale hard-coded rate cannot pass.
function awsCatalog() {
  const product = (sku: string, usagetype: string, group = '') => ({
    sku,
    productFamily: group ? 'API Request' : 'Storage',
    attributes: {
      servicecode: 'AmazonS3',
      regionCode: 'eu-west-1',
      operation: '',
      usagetype,
      group,
      storageClass: 'General Purpose',
      volumeType: 'Standard',
    },
  })
  const terms = (sku: string, USD: string) => ({
    term: {
      sku,
      offerTermCode: 'JRTCKXETXF',
      effectiveDate: then,
      priceDimensions: {
        first: {
          beginRange: '0',
          endRange: sku === capacity ? '51200' : 'Inf',
          unit: sku === capacity ? 'GB-Mo' : 'Requests',
          appliesTo: [],
          pricePerUnit: { USD },
        },
      },
    },
  })
  return {
    offerCode: 'AmazonS3',
    publicationDate: then,
    products: {
      [capacity]: product(capacity, 'EU-TimedStorage-ByteHrs'),
      [write]: product(write, 'EU-Requests-Tier1', 'S3-API-Tier1'),
      [read]: product(read, 'EU-Requests-Tier2', 'S3-API-Tier2'),
    },
    terms: {
      OnDemand: {
        [capacity]: terms(capacity, '0.013'),
        [write]: terms(write, '0.00000420'),
        [read]: terms(read, '0.00000033'),
      },
    },
  }
}

function azureCatalog() {
  const meter = (
    meterName: string,
    meterId: string,
    retailPrice: number,
    tierMinimumUnits = 0,
  ) => ({
    meterName,
    meterId,
    retailPrice,
    tierMinimumUnits,
    productName: 'Blob Storage',
    serviceName: 'Storage',
    skuName: 'Hot LRS',
    skuId: 'DZH318Z0BNZJ/008R',
    type: 'Consumption',
    isPrimaryMeterRegion: true,
    currencyCode: 'USD',
    armRegionName: 'westeurope',
    effectiveStartDate: then,
    effectiveEndDate: later,
    unitOfMeasure: meterName.endsWith('Stored') ? '1 GB/Month' : '10K',
  })
  const stored = meter('Hot LRS Data Stored', '10e5ee74-8fd6-4972-909f-65a83f92f0ce', 0.017)
  const get = meter('Hot Read Operations', '36c961e5-3c53-4481-b339-a10c6fe0f491', 0.0048)
  return {
    BillingCurrency: 'USD',
    NextPageLink: null as string | null,
    Items: [
      stored,
      meter('Hot LRS Write Operations', '15adff7b-0dab-4c00-889d-caa6d4fb31bb', 0.053),
      get,
      { ...stored, tierMinimumUnits: 51200, retailPrice: 0.016 },
      { ...get, productName: 'Files v2', retailPrice: 1000 },
      { ...get, isPrimaryMeterRegion: false, retailPrice: 1000 },
      { ...get, effectiveStartDate: later, retailPrice: 1000 },
    ],
  }
}

test('AWS checks the specific S3 price dimensions, converts each request to USD per million', () => {
  const catalog = awsCatalog()
  const first = catalog.terms.OnDemand[capacity].term.priceDimensions.first
  Object.assign(catalog.terms.OnDemand[capacity].term.priceDimensions, {
    second: { ...first, beginRange: '51200', pricePerUnit: { USD: '0.01' } },
  })
  const proposal = parseProposal('aws', catalog, now)
  assert.equal(proposal.schema, 'donloft.lookup.1')
  assert.equal(proposal.provider, 'aws')
  assert.equal(proposal.checked, '2026-12-16')
  assert.equal(
    proposal.source,
    'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-1/index.json',
  )
  assert.deepEqual(proposal.rates, { storage: 0.013, write: 4.2, read: 0.33 })
})

test('AWS refuses future terms, ambiguous matches, invalid rates and changes in region, tier or units', () => {
  const modifications: ((c: ReturnType<typeof awsCatalog>) => void)[] = [
    (c) => (c.publicationDate = later),
    (c) => (c.terms.OnDemand[write].term.effectiveDate = later),
    (c) => (c.products[read].attributes.regionCode = 'eu-west-2'),
    (c) => (c.products[capacity].attributes.volumeType = 'Intelligent-Tiering'),
    (c) => (c.products[read].sku = 'other'),
    (c) => Object.assign(c.products, { extra: { ...c.products[write], sku: 'another' } }),
    (c) =>
      Object.assign(c.terms.OnDemand[read].term.priceDimensions, {
        another: c.terms.OnDemand[read].term.priceDimensions.first,
      }),
    (c) => (c.terms.OnDemand[capacity].term.priceDimensions.first.endRange = '102400'),
    (c) => (c.terms.OnDemand[write].term.priceDimensions.first.unit = '10K'),
    (c) => (c.terms.OnDemand[read].term.priceDimensions.first.pricePerUnit.USD = '0'),
    (c) => (c.terms.OnDemand[read].term.priceDimensions.first.pricePerUnit.USD = 'Infinity'),
  ]
  for (const mutate of modifications) {
    const c = awsCatalog()
    mutate(c)
    assert.throws(() => parseProposal('aws', c, now))
  }
})

test('Azure matches primary Blob Storage Hot LRS with active dates and converts 10K requests to a million', () => {
  const proposal = parseProposal('azure', azureCatalog(), now)
  assert.equal(proposal.provider, 'azure')
  assert.equal(new URL(proposal.source).hostname, 'prices.azure.com')
  assert.deepEqual(proposal.rates, { storage: 0.017, write: 5.3, read: 0.48 })
})

test('Azure rejects stale, incomplete, ambiguous, malformed and non-matching tiers or meters', () => {
  const modifications: ((c: ReturnType<typeof azureCatalog>) => void)[] = [
    (c) => (c.NextPageLink = 'https://example.org'),
    (c) => c.Items.push({ ...c.Items[0] }),
    (c) => (c.Items[2].effectiveEndDate = then),
    (c) => (c.Items[2].meterId = 'new'),
    (c) => (c.Items[3].tierMinimumUnits = 102400),
    (c) => (c.Items[1].currencyCode = 'EUR'),
    (c) => (c.Items[1].skuName = 'Hot ZRS'),
    (c) => (c.Items[1].armRegionName = 'northeurope'),
    (c) => (c.Items[2].unitOfMeasure = '100'),
    (c) => (c.Items[2].retailPrice = -1),
    (c) => (c.Items[0].retailPrice = Number.NaN),
  ]
  for (const mutate of modifications) {
    const c = azureCatalog()
    mutate(c)
    assert.throws(() => parseProposal('azure', c, now))
  }
})

test('Catalog fetches never use caller URLs, credentials, redirects, or a failed response', async (t) => {
  const mock = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('unavailable', { status: 503 }),
  )
  await assert.rejects(fetchProposal('https://example.org' as 'aws'), /Choose/)
  assert.equal(mock.mock.callCount(), 0)
  await assert.rejects(fetchProposal('aws'), /503/)
  const [url, init] = mock.mock.calls[0].arguments
  assert.equal(new URL(String(url)).host, 'pricing.us-east-1.amazonaws.com')
  assert.equal(init?.credentials, 'omit')
  assert.equal(init?.referrerPolicy, 'no-referrer')
  assert.equal(init?.redirect, 'error')
  assert.equal(init?.cache, 'no-store')
})
