import type { CombinationRegistrationV2, RegisterResultV2, SqlStorage } from './types.ts'

export const REGISTER_ASKS = 3

/** Registers the combination, asking again while the outcome is unknown: the same content is the same registration. */
export async function registerKnown(
  storage: Pick<SqlStorage, 'registerCombination'>,
  registration: CombinationRegistrationV2,
  worthAsking: (diagnostic: string) => boolean = () => true,
): Promise<RegisterResultV2> {
  let result = await storage.registerCombination(registration)
  for (let asked = 1; asked < REGISTER_ASKS; asked += 1) {
    if (result.kind !== 'unknown' || !worthAsking(result.diagnostic ?? '')) return result
    result = await storage.registerCombination(registration)
  }
  return result
}

/** Why a combination is not registered, for the person who reads the log. */
export function registrationText(result: RegisterResultV2): string {
  if (result.kind === 'registered') return 'registered'
  const what = result.kind === 'unknown' ? 'outcome unknown' : `rejected: ${result.reason}`
  const { diagnostic } = result
  const said = result.kind === 'unknown' ? null : result.reason
  return diagnostic === null || diagnostic === said ? what : `${what} (${diagnostic})`
}
