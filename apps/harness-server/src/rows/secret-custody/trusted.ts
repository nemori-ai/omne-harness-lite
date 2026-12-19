import {
  CUSTODIAN_SECRET_MAX_LENGTH,
  parseSecretText,
  type SecretCustodyManagement,
  type SecretCustodyUse,
} from '@omne-harness/settings'

/** What a trusted custodian of this server uses of the secret custody. */
export type TrustedCustody = Pick<SecretCustodyManagement, 'bind' | 'unbind' | 'list'> &
  Pick<SecretCustodyUse, 'use'>

// The custody trims a secret and refuses control characters. A value is kept as the person typed it, so it
// goes in as a JSON string: the quotes stop the trim and every control character is escaped.
export const custodyTextOf = (text: string) =>
  parseSecretText(JSON.stringify(text).replaceAll('\u007f', '\\u007f'), CUSTODIAN_SECRET_MAX_LENGTH)

export function textOfCustody(stored: string): string | undefined {
  try {
    const text: unknown = JSON.parse(stored)
    return typeof text === 'string' ? text : undefined
  } catch {
    return undefined
  }
}

// The custody is taken at each call. While it is away nothing was done; a call that threw may have done its work.
export function attemptOn(custody: () => TrustedCustody | undefined) {
  return <T, Away, Thrown = Away>(
    work: (store: TrustedCustody) => T,
    away: Away,
    thrown: Away | Thrown = away,
  ): T | Away | Thrown => {
    const store = custody()
    if (store === undefined) return away
    try {
      return work(store)
    } catch {
      return thrown
    }
  }
}
