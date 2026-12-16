import { fetchProposal } from '../lib/publicLookup.mjs'

const [, , provider, ...extra] = process.argv
if (!['aws', 'azure'].includes(provider) || extra.length) {
  console.error('Usage: node scripts/fetch-prices.mjs aws|azure')
  process.exitCode = 2
} else {
  try {
    const proposal = await fetchProposal(provider)
    console.log(JSON.stringify(proposal, null, 2))
  } catch (error) {
    console.error('No price proposal generated.', error.message)
    process.exitCode = 1
  }
}
