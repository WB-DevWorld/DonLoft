const source = 'https://api.linode.com/v4/object-storage/types'
const region = 'de-fra-2'
const byteLimit = 128 * 1024

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Current API documents USD without a currency field. Reject explicit changes.
function usdOnly(value: Record<string, unknown>) {
  return !('currency' in value) || value.currency === 'USD'
}

function validUSD(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000_000
}

// Only the monthly fee for the Frankfurt subscription. This endpoint's
// transfer and overage units cannot safely populate our usage rates.
export function parseBase(data: unknown, now = new Date()) {
  if (
    !record(data) ||
    !usdOnly(data) ||
    !Array.isArray(data.data) ||
    data.page !== 1 ||
    data.pages !== 1 ||
    data.results !== data.data.length ||
    !data.data.every(record)
  ) {
    throw Error('Expected one complete Akamai catalog page.')
  }
  const plans = data.data.filter((p) => p.id === 'objectstorage')
  if (plans.length !== 1) throw Error('Missing or ambiguous Akamai storage subscription.')
  const plan = plans[0]
  if (
    !usdOnly(plan) ||
    plan.label !== 'Object Storage' ||
    !record(plan.price) ||
    !usdOnly(plan.price) ||
    !validUSD(plan.price.monthly) ||
    !Array.isArray(plan.region_prices) ||
    !plan.region_prices.every(
      (r: unknown) =>
        record(r) && typeof r.id === 'string' && /^[a-z0-9-]+$/.test(r.id) && usdOnly(r),
    )
  )
    throw Error('Unexpected Akamai plan. Review the price source manually.')
  const matches = plan.region_prices.filter((r: Record<string, unknown>) => r.id === region)
  if (matches.length > 1) throw Error('Ambiguous Frankfurt region price.')
  const minimum: unknown = matches.length ? matches[0].monthly : plan.price.monthly
  if (!validUSD(minimum)) throw Error('Invalid Akamai monthly price for Frankfurt.')
  return { minimum, source, checked: now.toISOString().slice(0, 10) }
}

export async function fetchBase(): Promise<{
  minimum: number
  source: string
  checked: string
}> {
  const response = await fetch(source, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  if (response.status !== 200 || !response.body) throw Error('Akamai prices are unavailable.')
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > byteLimit) {
      await reader.cancel()
      throw Error('Akamai catalog exceeds the review limit.')
    }
    chunks.push(value)
  }
  return parseBase(JSON.parse(await new Blob(chunks).text()))
}
