import { randomInt } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import { parseDuration, type Duration, type Instant } from '@omne-harness/utc-instant'
import type {
  GovernanceActing,
  GovernanceBasisUnavailable,
  GovernanceDenied,
  GovernanceNoChange,
} from './governance.ts'

/** Who somebody is on another platform. `platform` holds the workspace there too; neither text is read here. */
export type OutsideAccount = Readonly<{ platform: string; account: string }>

export const OUTSIDE_TEXT_LIMIT = 256

export type BindingTerms = Readonly<{
  codeLife: Duration
  tries: number
  rest: Duration
}>

const seconds = (text: string): Duration => {
  const parsed = parseDuration(text)
  if (!parsed.ok) throw new TypeError(`not a duration: ${text}`)
  return parsed.value
}
export const DEFAULT_BINDING_TERMS: BindingTerms = Object.freeze({
  codeLife: seconds('PT300S'),
  tries: 5,
  rest: seconds('PT600S'),
})

const LETTERS = 'ACDEFGHJKMNPQRTUVWXY'
const DIGITS = '34679'
const ALPHABET = `${LETTERS}${DIGITS}`
const LENGTH = 8
const CODE = new RegExp(`^[${ALPHABET}]{${LENGTH}}$`, 'u')
const PIECES = new RegExp(
  `(?<![A-Z0-9])[${ALPHABET}](?:[ -]?[${ALPHABET}]){${LENGTH - 1}}(?![A-Z0-9])`,
  'gu',
)
const among = (letters: string, text: string): boolean =>
  [...text].some(each => letters.includes(each))

/** The code that a whole message is, or none. A code has a letter and a digit, so a word or a number is none. */
export function bindingCodeIn(text: string): string | undefined {
  const plain = text.trim().replace(/[\s-]/gu, '').toUpperCase()
  return CODE.test(plain) && among(LETTERS, plain) && among(DIGITS, plain) ? plain : undefined
}

/** What could be a code somewhere in a text, so that one said before others is known. */
export const bindingCodesWithin = (text: string): readonly string[] =>
  [...text.toUpperCase().matchAll(PIECES)].flatMap(([piece]) => bindingCodeIn(piece) ?? [])

export function mintBindingCode(): string {
  for (;;) {
    const code = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
    if (bindingCodeIn(code) !== undefined) return code
  }
}

/** A code stored for a tenant identity. One that was used or asked for anew is stored no longer. */
export type StoredCode = Readonly<{ tenant: string; platform: string; late: boolean }>

export function codeBinds(
  sent: Readonly<{
    code: StoredCode | undefined
    platform: string
    holder: string | undefined
    resting: boolean
  }>,
): boolean {
  const { code, platform, holder, resting } = sent
  return (
    !resting &&
    code !== undefined &&
    !code.late &&
    code.platform === platform &&
    (holder === undefined || holder === code.tenant)
  )
}

export type BeginBindingOutcome =
  | Readonly<{ kind: 'succeeded'; code: string; expiresAt: Instant }>
  | GovernanceDenied
  | GovernanceBasisUnavailable

export type CompleteBindingOutcome =
  | Readonly<{ kind: 'bound' }>
  | Readonly<{ kind: 'not-bound' }>
  | GovernanceBasisUnavailable

export type SpoilCodeOutcome =
  | Readonly<{ kind: 'spoiled' }>
  | GovernanceNoChange
  | GovernanceBasisUnavailable

export type OutsideRecognition =
  | Readonly<{ kind: 'bound'; tenant: TenantId }>
  | Readonly<{ kind: 'not-bound' }>
  | GovernanceBasisUnavailable

export type OutsideAccountReading =
  | Readonly<{ kind: 'bound'; account: string }>
  | Readonly<{ kind: 'not-bound' }>
  | GovernanceBasisUnavailable

export type BoundAccount = OutsideAccount & Readonly<{ boundAt: Instant }>

export type BoundAccountsOutcome =
  | Readonly<{ kind: 'succeeded'; accounts: readonly BoundAccount[] }>
  | GovernanceDenied
  | GovernanceBasisUnavailable

export type RemoveBindingOutcome =
  | Readonly<{ kind: 'succeeded' }>
  | GovernanceNoChange
  | GovernanceDenied
  | GovernanceBasisUnavailable

/** Which account on another platform is whose own (identity 「绑定的外部账号」). It is no login and no principal: nothing that logs in, recognizes a login or acts for a tenant reads it. */
export interface OutsideAccounts {
  begin(input: GovernanceActing & Readonly<{ platform: string }>): Promise<BeginBindingOutcome>
  complete(input: OutsideAccount & Readonly<{ code: string }>): Promise<CompleteBindingOutcome>
  /** Somebody else may have seen it: it binds nobody any more. */
  spoil(input: Readonly<{ code: string }>): Promise<SpoilCodeOutcome>
  recognize(input: OutsideAccount): Promise<OutsideRecognition>
  accountOf(input: Readonly<{ tenant: TenantId; platform: string }>): Promise<OutsideAccountReading>
  list(input: GovernanceActing): Promise<BoundAccountsOutcome>
  remove(input: GovernanceActing & Readonly<{ platform: string }>): Promise<RemoveBindingOutcome>
}
