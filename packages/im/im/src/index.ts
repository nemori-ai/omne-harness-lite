import { createAccounts } from './accounts.ts'
import type { Deps } from './deps.ts'
import { createExchanges } from './exchanges.ts'
import { createGiving } from './giving.ts'
import { createHearing } from './hearing.ts'
import { createRegister, later } from './register.ts'
import { createSending } from './sending.ts'

/** The register of one deployment, for every tenant. */
export function createIm(deps: Deps) {
  const register = createRegister(deps)
  const accounts = createAccounts(deps)
  const hearing = createHearing(deps, register)
  const giving = createGiving(deps, register, hearing)
  const sending = createSending(deps, register, accounts, hearing)
  const exchanges = createExchanges(deps, register, accounts, sending)
  const { store, clock, limits, notices } = deps

  /** Does what a tenant is due for, and nothing else is looked at. Answers when to look again: null, not until something is written. */
  async function reconcile(tenant: string): Promise<string | null> {
    const owing = await store.owing(tenant, clock.now())
    if (owing.kind !== 'read') return clock.now()
    const { exchanges: due, sendings, notices: owed, next } = owing.value
    for (const id of due) await giving.looksAfter(tenant, id)
    for (const id of sendings) await sending.looksAfter(tenant, id)
    const settled: string[] = []
    for (const one of owed)
      if ((await notices.tell(tenant, one).catch(() => 'unknown' as const)) === 'settled')
        settled.push(one.id)
    if (settled.length > 0) await register.write(tenant, { settled })
    return due.length + sendings.length > 0 || settled.length < owed.length ? clock.now() : next
  }

  return {
    exchanges,
    hearing,
    accounts,
    reconcile,
    goingOn: (tenant: string, account: string) => store.goingOn(tenant, account, null),
    noteOf: (tenant: string, account: string) => store.account(tenant, account),
    tidies: (tenant: string) => store.forgets(tenant, later(clock.now(), -limits.keptMs)),
  }
}
export type Im = ReturnType<typeof createIm>
export type { Used, UsedAccounts } from './accounts.ts'
export type * from './answers.ts'
export type { Deps, ImLimits } from './deps.ts'
export type { Exchanges, Preview, Said, Target } from './exchanges.ts'
export { NotTaken, type HeardOn, type Hearing } from './hearing.ts'
export type * from './ports.ts'
export type * from './command.ts'
export type * from './records.ts'
export type * from './store.ts'
