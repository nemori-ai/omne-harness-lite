import {
  residentsNow,
  type ResidentReference,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

/** The sessions that hold a resident under this key now, one row each. */
export function residentReferences(
  { lifecycle, tenant, session, ...held }: WorkSnapshot,
  key: string,
): readonly ResidentReference[] {
  if (lifecycle === 'archived') return []
  const { residentKeys, residents } = residentsNow(held)
  return residentKeys.flatMap(pair => {
    const resident = residents.find(item => item.capability === pair.capability)
    return pair.key === key && resident !== undefined
      ? [{ tenant, session, capability: pair.capability, shape: resident.shape }]
      : []
  })
}
