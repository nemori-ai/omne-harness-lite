import {
  OUTSIDE_TEXT_LIMIT,
  bindingCodeIn,
  mintBindingCode,
  type BindingTerms,
  type OutsideAccounts,
} from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ReadResult } from '@omne-harness/sql-contract'
import { encodeInstant, parseDuration, parseInstant, type Instant } from '@omne-harness/utc-instant'
import { addDuration } from './deadline.ts'
import { sha256Hex } from './identifiers.ts'
import { readReason, unavailable, type TimeBasis, type Unavailable } from './result.ts'
import {
  CLOCK_EARLIER_THAN_RECORD,
  HANDLERS,
  OPERATIONS,
  instantOrderKey,
  isRecord,
  isText,
  type ActingFacts,
  type GovernanceFacts,
  type GovernanceReply,
  type OutsideQuery,
} from './worker/schema.ts'

const DENIED = Object.freeze({ kind: 'denied' as const })
const NOT_BOUND = Object.freeze({ kind: 'not-bound' as const })
const BOUND = Object.freeze({ kind: 'bound' as const })
const back = parseDuration('-PT86400S')
if (!back.ok) throw new TypeError('a day did not parse')
const A_DAY_BACK = back.value

type Owner = Readonly<{ kind: 'owner'; now: Instant; facts: ActingFacts }>
type Deps = Readonly<{
  terms: BindingTerms
  stopped(): boolean
  readTime(): Promise<TimeBasis>
  ownerOf(request: unknown): Promise<Owner | typeof DENIED | Unavailable>
  write(
    operation: string,
    facts: GovernanceFacts,
  ): Promise<Readonly<{ kind: 'written'; reply: GovernanceReply }> | Unavailable>
  read(handler: string, input: OutsideQuery, party: string): Promise<ReadResult>
  malformed(): never
}>

const named = (input: unknown, name: string): string | undefined => {
  const value = isRecord(input) ? input[name] : undefined
  return isText(value) && value !== '' && value.length <= OUTSIDE_TEXT_LIMIT ? value : undefined
}
const tenantText = (value: unknown): string | undefined => {
  try {
    const encoded = tenantCodec.encode(value as TenantId)
    return encoded.ok ? encoded.value : undefined
  } catch {
    return undefined
  }
}

export function outsideAccountsOver(deps: Deps): OutsideAccounts {
  const { terms, write } = deps

  const query = async (input: OutsideQuery, party: string) => {
    if (deps.stopped()) return unavailable('provider-stopped')
    const found = await deps.read(HANDLERS.outside, input, party)
    if (found.kind !== 'read') return unavailable(`bound-accounts-unavailable:${readReason(found)}`)
    const output = found.output
    if (!isRecord(output) || !isText(output['outcome'])) return unavailable('bound-malformed')
    return output['outcome'] === CLOCK_EARLIER_THAN_RECORD
      ? unavailable(CLOCK_EARLIER_THAN_RECORD)
      : ({ kind: 'answered', output } as const)
  }
  const found = async (input: OutsideQuery, party: string) => {
    const answered = await query(input, party)
    if (answered.kind !== 'answered') return answered
    const held = answered.output['found']
    if (held === null) return NOT_BOUND
    return isText(held) ? { kind: 'found' as const, held } : unavailable('bound-malformed')
  }

  return Object.freeze<OutsideAccounts>({
    async begin(input) {
      const owner = await deps.ownerOf(input)
      if (owner.kind !== 'owner') return owner
      const platform = named(input, 'platform')
      if (platform === undefined) return DENIED
      const expiresAt = addDuration(owner.now, terms.codeLife)
      if (expiresAt === undefined) return unavailable('deadline-out-of-range')
      const code = mintBindingCode()
      const written = await write(OPERATIONS.beginBinding, {
        kind: 'begin-binding',
        ...owner.facts,
        platform,
        codeDigest: sha256Hex(code),
        expiresAt: encodeInstant(expiresAt),
      })
      if (written.kind !== 'written') return written
      if (written.reply.outcome === 'denied') return DENIED
      if (written.reply.outcome !== 'succeeded') return deps.malformed()
      return Object.freeze({ kind: 'succeeded', code, expiresAt })
    },

    async complete(input) {
      if (deps.stopped()) return unavailable('provider-stopped')
      const time = await deps.readTime()
      if (time.kind !== 'read') return time
      const [platform, outside] = [named(input, 'platform'), named(input, 'account')]
      const code = bindingCodeIn(named(input, 'code') ?? '')
      if (platform === undefined || outside === undefined || code === undefined) return NOT_BOUND
      const restUntil = addDuration(time.instant, terms.rest)
      const forget = addDuration(time.instant, A_DAY_BACK)
      if (restUntil === undefined || forget === undefined)
        return unavailable('deadline-out-of-range')
      const boundAt = encodeInstant(time.instant)
      const written = await write(OPERATIONS.completeBinding, {
        kind: 'complete-binding',
        platform,
        outside,
        codeDigest: sha256Hex(code),
        nowKey: instantOrderKey(boundAt),
        boundAt,
        tries: String(terms.tries),
        restUntil: encodeInstant(restUntil),
        forgetKey: instantOrderKey(encodeInstant(forget)),
      })
      if (written.kind !== 'written') return written
      if (written.reply.outcome === 'bound') return BOUND
      return written.reply.outcome === 'not-bound' ? NOT_BOUND : deps.malformed()
    },

    async spoil(input) {
      const code = bindingCodeIn(named(input, 'code') ?? '')
      if (code === undefined) return Object.freeze({ kind: 'no-change' })
      if (deps.stopped()) return unavailable('provider-stopped')
      const facts = { kind: 'spoil-code', codeDigest: sha256Hex(code) } as const
      const written = await write(OPERATIONS.spoilCode, facts)
      if (written.kind !== 'written') return written
      const { outcome } = written.reply
      return outcome === 'spoiled' || outcome === 'no-change'
        ? Object.freeze({ kind: outcome })
        : deps.malformed()
    },

    async recognize(input) {
      const [platform, outside] = [named(input, 'platform'), named(input, 'account')]
      if (platform === undefined || outside === undefined) return NOT_BOUND
      const read = await found({ query: 'holder-of', platform, outside }, platform)
      if (read.kind !== 'found') return read
      const tenant = tenantCodec.parse(read.held)
      return tenant.ok
        ? Object.freeze({ kind: 'bound', tenant: tenant.value })
        : unavailable('bound-malformed')
    },

    async accountOf(input) {
      const platform = named(input, 'platform')
      const tenant = tenantText(input.tenant)
      if (platform === undefined || tenant === undefined) return NOT_BOUND
      const read = await found({ query: 'account-of-tenant', tenantText: tenant, platform }, tenant)
      return read.kind === 'found' ? Object.freeze({ kind: 'bound', account: read.held }) : read
    },

    async list(input) {
      const owner = await deps.ownerOf(input)
      if (owner.kind !== 'owner') return owner
      const answered = await query({ query: 'bound', ...owner.facts }, owner.facts.actingTenant)
      if (answered.kind !== 'answered') return answered
      if (answered.output['outcome'] === 'denied') return DENIED
      const rows = answered.output['accounts']
      if (!Array.isArray(rows)) return unavailable('bound-malformed')
      const accounts = rows.flatMap((row: unknown) => {
        const [platform, account] = [named(row, 'platform'), named(row, 'account')]
        const boundAt = parseInstant(named(row, 'boundAt') ?? '')
        return platform === undefined || account === undefined || !boundAt.ok
          ? []
          : [Object.freeze({ platform, account, boundAt: boundAt.value })]
      })
      return accounts.length === rows.length
        ? Object.freeze({ kind: 'succeeded', accounts: Object.freeze(accounts) })
        : unavailable('bound-malformed')
    },

    async remove(input) {
      const owner = await deps.ownerOf(input)
      if (owner.kind !== 'owner') return owner
      const platform = named(input, 'platform')
      if (platform === undefined) return DENIED
      const written = await write(OPERATIONS.removeBinding, {
        kind: 'remove-binding',
        ...owner.facts,
        platform,
      })
      if (written.kind !== 'written') return written
      const { outcome } = written.reply
      if (outcome === 'succeeded' || outcome === 'no-change')
        return Object.freeze({ kind: outcome })
      return outcome === 'denied' ? DENIED : deps.malformed()
    },
  })
}
