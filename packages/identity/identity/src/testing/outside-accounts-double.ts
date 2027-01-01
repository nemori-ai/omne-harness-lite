import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { compareInstants } from '@omne-harness/utc-instant'
import {
  DEFAULT_BINDING_TERMS,
  OUTSIDE_TEXT_LIMIT,
  bindingCodeIn,
  codeBinds,
  mintBindingCode,
  type BindingTerms,
  type OutsideAccounts,
} from '../outside-accounts.ts'
import { callerOver } from './caller-double.ts'
import {
  field,
  memberKey,
  readTime,
  storeDown,
  unavailable,
  type IdentityRecords,
  type Instance,
} from './records.ts'
import { addDuration } from './time.ts'

const DENIED = Object.freeze({ kind: 'denied' as const })
const NOT_BOUND = Object.freeze({ kind: 'not-bound' as const })

const textOf = (tenant: TenantId): string => {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new TypeError('a tenant of the double did not encode')
  return encoded.value
}
const pair = (left: string, right: string): string => JSON.stringify([left, right])
const named = (input: unknown, name: string): string | undefined => {
  const value = field(input, name)
  return typeof value === 'string' && value.length > 0 && value.length <= OUTSIDE_TEXT_LIMIT
    ? value
    : undefined
}

/** A membership that ended takes what was bound to its tenant identity, and the code that would bind. */
export function unbindAll(records: IdentityRecords, tenant: TenantId): void {
  for (const [key, held] of records.bindings)
    if (tenantEquals(held.tenant, tenant)) records.bindings.delete(key)
  records.codes.delete(textOf(tenant))
}

export function outsideAccountsOver(
  records: IdentityRecords,
  instance: Instance,
  terms: BindingTerms = DEFAULT_BINDING_TERMS,
): OutsideAccounts {
  const callerIn = callerOver(records, instance)
  const ownerOf = async (input: unknown) => {
    const time = await readTime(instance)
    if (time.kind !== 'read') return time
    const who = callerIn(input, time.instant, true)
    return who.kind === 'caller'
      ? { ...who, tenant: who.record.selection, key: textOf(who.record.selection) }
      : who
  }
  const holderOf = (platform: string, account: string) =>
    [...records.bindings.values()].find(
      held => held.platform === platform && held.account === account,
    )

  return Object.freeze<OutsideAccounts>({
    async begin(input) {
      const owner = await ownerOf(input)
      if (owner.kind !== 'caller') return owner
      const platform = named(input, 'platform')
      const held = records.memberships.get(memberKey(owner.tenant.organization, owner.account))
      if (platform === undefined || held?.state !== 'active') return DENIED
      const expiresAt = addDuration(owner.now, terms.codeLife)
      if (expiresAt === undefined) return unavailable('the code would end out of range')
      const code = mintBindingCode()
      records.codes.set(owner.key, {
        asked: input,
        tenant: owner.tenant,
        platform,
        code,
        expiresAt,
      })
      return Object.freeze({ kind: 'succeeded', code, expiresAt })
    },

    async complete(input) {
      const time = await readTime(instance)
      if (time.kind !== 'read') return time
      const down = storeDown(instance, 'accounts')
      if (down !== undefined) return down
      const [platform, account] = [named(input, 'platform'), named(input, 'account')]
      const code = bindingCodeIn(String(field(input, 'code')))
      if (platform === undefined || account === undefined || code === undefined) return NOT_BOUND
      const there = pair(platform, account)
      const tried = records.tries.get(there) ?? { wrong: 0, restUntil: undefined }
      const resting =
        tried.restUntil !== undefined && compareInstants(time.instant, tried.restUntil) < 0
      if (resting) return NOT_BOUND
      const stored = [...records.codes.values()].find(
        each =>
          each.code === code &&
          (instance.off.has('code-of-a-live-login') ||
            callerIn(each.asked, time.instant, false).kind === 'caller'),
      )
      const holder = holderOf(platform, account)
      const late =
        stored !== undefined &&
        !instance.off.has('code-short') &&
        compareInstants(time.instant, stored.expiresAt) >= 0
      const binds = codeBinds({
        code: stored && { tenant: textOf(stored.tenant), platform: stored.platform, late },
        platform,
        holder: holder && textOf(holder.tenant),
        resting,
      })
      if (stored === undefined || !binds) {
        const wrong = tried.wrong + 1
        records.tries.set(
          there,
          wrong < terms.tries
            ? { wrong, restUntil: undefined }
            : { wrong: 0, restUntil: addDuration(time.instant, terms.rest) },
        )
        return NOT_BOUND
      }
      const key = textOf(stored.tenant)
      records.bindings.set(pair(key, platform), {
        tenant: stored.tenant,
        platform,
        account,
        boundAt: time.instant,
      })
      if (!instance.off.has('code-once')) records.codes.delete(key)
      records.tries.delete(there)
      return Object.freeze({ kind: 'bound' })
    },

    async spoil(input) {
      const down = storeDown(instance, 'accounts')
      if (down !== undefined) return down
      const code = bindingCodeIn(String(field(input, 'code')))
      const held = [...records.codes].find(([, each]) => each.code === code)
      if (held === undefined) return Object.freeze({ kind: 'no-change' })
      if (!instance.off.has('code-spoiled')) records.codes.delete(held[0])
      return Object.freeze({ kind: 'spoiled' })
    },

    async recognize(input) {
      const down = storeDown(instance, 'accounts')
      if (down !== undefined) return down
      const found = holderOf(String(field(input, 'platform')), String(field(input, 'account')))
      return found === undefined
        ? NOT_BOUND
        : Object.freeze({ kind: 'bound', tenant: found.tenant })
    },

    async accountOf(input) {
      const down = storeDown(instance, 'accounts')
      if (down !== undefined) return down
      const encoded = tenantCodec.encode(field(input, 'tenant') as TenantId)
      const found = encoded.ok
        ? records.bindings.get(pair(encoded.value, String(field(input, 'platform'))))
        : undefined
      return found === undefined
        ? NOT_BOUND
        : Object.freeze({ kind: 'bound', account: found.account })
    },

    async list(input) {
      const owner = await ownerOf(input)
      if (owner.kind !== 'caller') return owner
      const accounts = [...records.bindings.values()]
        .filter(held => tenantEquals(held.tenant, owner.tenant))
        .map(({ platform, account, boundAt }) => Object.freeze({ platform, account, boundAt }))
        .sort((left, right) => (left.platform < right.platform ? -1 : 1))
      return Object.freeze({ kind: 'succeeded', accounts: Object.freeze(accounts) })
    },

    async remove(input) {
      const owner = await ownerOf(input)
      if (owner.kind !== 'caller') return owner
      if (records.codes.get(owner.key)?.platform === field(input, 'platform'))
        records.codes.delete(owner.key)
      const removed = records.bindings.delete(pair(owner.key, String(field(input, 'platform'))))
      return Object.freeze({ kind: removed ? 'succeeded' : 'no-change' })
    },
  })
}
