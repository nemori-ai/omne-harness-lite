import { createAccounts } from './accounts.ts'
import { createAsking } from './asking.ts'
import { briefReader, createBriefs } from './briefs.ts'
import type { Deps } from './deps.ts'
import { createDrafts } from './drafts.ts'
import { createExchanges } from './exchanges.ts'
import { createFates } from './fates.ts'
import { createGiving } from './giving.ts'
import { createHearing } from './hearing.ts'
import { createJobs } from './jobs.ts'
import { createOpening } from './opening.ts'
import { createRegister, later } from './register.ts'
import type { AccountNote, Owed } from './records.ts'
import { createTelling } from './telling.ts'
import { createSending } from './sending.ts'

/** The register of one deployment, for every tenant. */
export function createIm(deps: Deps) {
  const register = createRegister(deps)
  const accounts = createAccounts(deps)
  const hearing = createHearing(deps, register)
  const opening = createOpening(deps, register, hearing, briefReader(deps.store))
  const drafts = createDrafts(deps, register)
  const giving = createGiving(deps, register, hearing, opening, drafts, accounts)
  const fates = createFates(deps, register)
  const asking = createAsking(deps, register, accounts, hearing, fates)
  const sending = createSending(deps, register, accounts, hearing, fates, asking)
  const jobs = createJobs(deps, register, briefReader(deps.store))
  const exchanges = createExchanges(deps, register, accounts, sending, hearing, jobs.face)
  const { store, clock, limits } = deps
  const tells = createTelling(deps, accounts)

  /** Does what a tenant is due for, and nothing else is looked at. Answers when to look again: null, not until something is written. */
  async function reconcile(tenant: string): Promise<string | null> {
    const owing = await store.owing(tenant, clock.now())
    if (owing.kind !== 'read') return clock.now()
    const { exchanges: due, sendings, jobs: making, notices: owed, next } = owing.value
    for (const id of making) await jobs.looksAfter(tenant, id)
    for (const id of due) await giving.looksAfter(tenant, id)
    for (const id of sendings) await sending.looksAfter(tenant, id)
    const settled = await tells(tenant, owed)
    if (settled.length > 0) await register.write(tenant, { settled })
    return due.length + sendings.length + making.length > 0 || settled.length < owed.length
      ? clock.now()
      : next
  }

  return {
    exchanges,
    briefs: createBriefs(deps, hearing),
    hearing,
    accounts,
    reconcile,
    goingOn: (tenant: string, account: string) => store.goingOn(tenant, account, null),
    noteOf: (tenant: string, account: string) => store.account(tenant, account),
    notes: (tenant: string, id: string, note: Partial<AccountNote>, owes: readonly Owed[] = []) =>
      register.write(tenant, { account: { id, note }, owes }),
    async tidies(tenant: string): Promise<void> {
      await store.forgets(tenant, later(clock.now(), -limits.keptMs))
      await jobs.tidies(tenant)
      const answering = await store.answering(tenant)
      for (const session of answering.kind === 'read' ? answering.value : []) {
        const stands = await deps.talks.stands(tenant, session).catch(() => null)
        if (stands?.kind === 'read' && stands.value === 'archived')
          await opening.isGone(tenant, session)
      }
    },
  }
}
export type Im = ReturnType<typeof createIm>
export type { Used, UsedAccounts } from './accounts.ts'
export type { Deps, ImLimits } from './deps.ts'
export type { HeardOn, Hearing } from './hearing.ts'
export { NotTaken } from './heeding.ts'
export type * from './ports.ts'
export type * from './person.ts'
export type * from './command.ts'
export type * from './records.ts'
export type * from './shown-card.ts'
export type * from './store.ts'
