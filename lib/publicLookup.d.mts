export type Catalog = 'aws' | 'azure'
export type Proposal = {
  schema: 'donloft.lookup.1'
  provider: Catalog
  source: string
  checked: string
  rates: { storage: number; write: number; read: number }
}
export function parseProposal(provider: Catalog, data: unknown, date?: Date): Proposal
export function fetchProposal(provider: Catalog): Promise<Proposal>
