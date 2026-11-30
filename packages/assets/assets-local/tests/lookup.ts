import type { BodyContract, CategoryContracts } from '@omne-harness/assets'

export function lookupOf(...contracts: readonly BodyContract[]): CategoryContracts {
  return { lookup: category => contracts.find(contract => contract.category === category) }
}
