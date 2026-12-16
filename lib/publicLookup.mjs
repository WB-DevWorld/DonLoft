// No arbitrary endpoint input. These are public catalog reads for operator review.
const sources = Object.freeze({
  aws: 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-1/index.json',
  azure:
    'https://prices.azure.com/api/retail/prices?$filter=serviceName%20eq%20%27Storage%27%20and%20armRegionName%20eq%20%27westeurope%27%20and%20skuName%20eq%20%27Hot%20LRS%27',
})

function requireValue(ok, message) {
  if (!ok) throw Error(message)
}

function one(rows, label) {
  requireValue(rows.length === 1, 'Missing or ambiguous public price for ' + label + '.')
  return rows[0]
}

function current(start, end, now) {
  return Date.parse(start) <= now && (end == null || now <= Date.parse(end))
}

function price(raw, multiplier, label) {
  const scaled = raw * multiplier
  requireValue(
    Number.isFinite(raw) && raw > 0 && Number.isFinite(scaled),
    'Invalid USD public price for ' + label + '.',
  )
  return Number(scaled.toPrecision(14))
}

function ireland(catalog, now) {
  requireValue(
    catalog.offerCode === 'AmazonS3' && current(catalog.publicationDate, null, now),
    'Expected a published S3 price list.',
  )
  function meter(sku, usage, group) {
    const product = one(
      Object.values(catalog.products).filter(
        ({ attributes: a }) =>
          a.servicecode === 'AmazonS3' && a.regionCode === 'eu-west-1' && a.usagetype === usage,
      ),
      usage,
    )
    const a = product.attributes
    const capacity = !group
    const matches = capacity
      ? product.productFamily === 'Storage' &&
        a.storageClass === 'General Purpose' &&
        a.volumeType === 'Standard'
      : product.productFamily === 'API Request' && a.group === group
    requireValue(
      product.sku === sku && matches && a.operation === '',
      'Unexpected S3 SKU for ' + usage + '.',
    )
    const term = one(Object.values(catalog.terms.OnDemand[sku] ?? {}), usage)
    requireValue(
      term.sku === sku &&
        term.offerTermCode === 'JRTCKXETXF' &&
        current(term.effectiveDate, term.effectiveEndDate, now),
      'Check the S3 offer and effective dates.',
    )
    const d = one(
      Object.values(term.priceDimensions).filter((row) => row.beginRange === '0'),
      usage,
    )
    requireValue(
      d.unit === (capacity ? 'GB-Mo' : 'Requests') &&
        d.endRange === (capacity ? '51200' : 'Inf') &&
        Array.isArray(d.appliesTo) &&
        !d.appliesTo.length,
      'S3 tier or unit changed. Check the catalog manually.',
    )
    const usd = d.pricePerUnit.USD
    requireValue(typeof usd === 'string' && /^\d+(?:\.\d+)?$/.test(usd), 'Expected an S3 USD rate.')
    return price(Number(usd), capacity ? 1 : 1_000_000, usage)
  }
  return {
    storage: meter('4AJHPB29ZPVFADXP', 'EU-TimedStorage-ByteHrs'),
    write: meter('578M9UJHH6X5PZVC', 'EU-Requests-Tier1', 'S3-API-Tier1'),
    read: meter('ZCQD4CM637S7D8U5', 'EU-Requests-Tier2', 'S3-API-Tier2'),
  }
}

function westEurope(catalog, now) {
  requireValue(
    catalog.BillingCurrency === 'USD' &&
      Array.isArray(catalog.Items) &&
      catalog.NextPageLink === null,
    'Expected a complete single page of Azure USD prices.',
  )
  // Product name excludes ADLS, Files and hierarchical namespace offers with similar labels.
  const rows = catalog.Items.filter(
    (r) =>
      r.serviceName === 'Storage' &&
      r.armRegionName === 'westeurope' &&
      r.skuName === 'Hot LRS' &&
      r.productName === 'Blob Storage' &&
      r.type === 'Consumption' &&
      r.isPrimaryMeterRegion === true &&
      r.currencyCode === 'USD' &&
      current(r.effectiveStartDate, r.effectiveEndDate, now),
  )
  function meter(name, id, capacity = false) {
    const tiers = rows.filter((r) => r.meterName === name)
    const r = one(
      tiers.filter((r) => r.tierMinimumUnits === 0),
      name,
    )
    requireValue(
      tiers.every(
        (t) =>
          t.skuId === 'DZH318Z0BNZJ/008R' &&
          t.meterId === id &&
          t.unitOfMeasure === (capacity ? '1 GB/Month' : '10K'),
      ) &&
        (capacity
          ? Math.min(...tiers.map((t) => t.tierMinimumUnits).filter((n) => n !== 0)) === 51200
          : tiers.length === 1),
      'Azure meter, tier or unit changed. Check the catalog manually.',
    )
    return price(r.retailPrice, capacity ? 1 : 100, name)
  }
  return {
    storage: meter('Hot LRS Data Stored', '10e5ee74-8fd6-4972-909f-65a83f92f0ce', true),
    write: meter('Hot LRS Write Operations', '15adff7b-0dab-4c00-889d-caa6d4fb31bb'),
    read: meter('Hot Read Operations', '36c961e5-3c53-4481-b339-a10c6fe0f491'),
  }
}

function sourceFor(provider) {
  requireValue(provider === 'aws' || provider === 'azure', 'Choose aws or azure.')
  return sources[provider]
}

export function parseProposal(provider, catalog, date = new Date()) {
  const source = sourceFor(provider)
  const now = date.getTime()
  const rates = provider === 'aws' ? ireland(catalog, now) : westEurope(catalog, now)
  return {
    schema: 'donloft.lookup.1',
    provider,
    source,
    checked: date.toISOString().slice(0, 10),
    rates,
  }
}

export async function fetchProposal(provider) {
  const response = await fetch(sourceFor(provider), {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(45_000),
  })
  if (response.status !== 200 || !response.body)
    throw Error('Public catalog unavailable (HTTP ' + response.status + ').')
  const reader = response.body.getReader()
  const chunks = []
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 4 * 1024 * 1024) {
      await reader.cancel()
      throw Error('Public catalog larger than expected. Check the source manually.')
    }
    chunks.push(value)
  }
  return parseProposal(provider, JSON.parse(await new Blob(chunks).text()))
}
