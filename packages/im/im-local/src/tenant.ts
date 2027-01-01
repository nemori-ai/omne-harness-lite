import { createHash } from 'node:crypto'
import type { AccountInUse, Accounts, Im, Providers } from '@omne-harness/im'
import type { ImProvider } from '@omne-harness/im-contract'
import { createAccountLink, type AccountLink, type LinkDeps } from './link.ts'

export type HeldAccounts = Accounts &
  Readonly<{
    /** Whether the tenant holds an account at all, from memory alone. */
    any(tenant: string): boolean
    /** Told of whenever an account, what is filled in for it, or a platform may have changed. */
    watch(tenant: string, changed: () => void): () => void
  }>
export type TenantDeps = LinkDeps &
  Readonly<{ im: Pick<Im, 'reconcile' | 'tidies'>; accounts: HeldAccounts; providers: Providers }>

const DAY_MS = 86_400_000
const printOf = ({ account, platform, options, keys, person }: AccountInUse): string =>
  createHash('sha256')
    .update(JSON.stringify([account, platform, options, keys, person]))
    .digest('hex')

/** What runs for one tenant on the one process that holds it. Without an account it reads nothing and keeps no timer. */
export function holdTenant(deps: TenantDeps, tenant: string) {
  const { im, accounts, providers, clock, timers, report } = deps
  type Linked = Readonly<{
    print: string
    provider: ImProvider | undefined
    link: AccountLink | null
  }>
  const links = new Map<string, Linked>()
  let isStopped = false
  let cancel = (): void => {}
  let again = (): void => {}
  /** Something was linked here, so something may still be owed, even where nothing is linked any more. */
  let mayOwe = false
  let working: Promise<void> = Promise.resolve()
  let isLooking = false
  let isAsked = false
  let tidied = -Infinity

  async function relinks(): Promise<void> {
    if (!accounts.any(tenant) && links.size === 0) return
    const read = await accounts.inUse(tenant)
    if (isStopped) return
    again()
    if (read.kind !== 'read') {
      again = timers.after(deps.policy.againMs, changed)
      return
    }
    const wanted = new Map(read.value.map(use => [use.account, use]))
    const of = Map.groupBy(read.value, ({ platform }) => platform)
    const isAlone = ({ platform }: AccountInUse): boolean => of.get(platform)?.length === 1
    const marked = (use: AccountInUse): string => `${printOf(use)}/${String(isAlone(use))}`
    for (const [account, { print, provider, link }] of links) {
      const use = wanted.get(account)
      const isSame =
        use !== undefined &&
        marked(use) === print &&
        providers.of(tenant, use.platform) === provider
      if (isSame) continue
      links.delete(account)
      await link?.close()
    }
    for (const [account, use] of wanted) {
      if (links.has(account)) continue
      const provider = providers.of(tenant, use.platform)
      const link =
        provider !== undefined && isAlone(use)
          ? createAccountLink(deps, tenant, use, {
              provider,
              isOfDeployment: providers.isOfDeployment(tenant, use.platform),
            })
          : null
      links.set(account, { print: marked(use), provider, link })
      mayOwe = true
      if (link !== null) continue
      const state = isAlone(use) ? 'fault' : 'collides'
      const faults = isAlone(use) ? [{ kind: 'taken-away', what: use.platform } as const] : []
      const standing = { state, faults, name: null, since: clock.now() } as const
      await im.notes(tenant, account, { standing })
    }
  }

  async function looks(): Promise<void> {
    if (!mayOwe) return
    const next = await im.reconcile(tenant)
    if (next === null) mayOwe = links.size > 0
    const now = Date.parse(clock.now())
    if (now - tidied > DAY_MS) {
      tidied = now
      await im.tidies(tenant)
    }
    if (isStopped || next === null) return
    cancel()
    // What could not be done just now is tried again in a moment, not at once.
    cancel = timers.after(Math.max(Date.parse(next) - now, 200), soon)
  }

  /** Looks after what is due once the work in hand is through; asked again meanwhile, it looks once more. */
  function soon(): void {
    isAsked = true
    if (isLooking || isStopped) return
    isLooking = true
    working = working.then(async () => {
      while (isAsked && !isStopped) {
        isAsked = false
        await looks().catch(report)
      }
      isLooking = false
    })
  }
  const changed = (): void => {
    working = working.then(() => (isStopped ? undefined : relinks())).catch(report)
    soon()
  }
  const unwatch = accounts.watch(tenant, changed)
  changed()

  return {
    soon,
    async stop(): Promise<void> {
      isStopped = true
      unwatch()
      cancel()
      again()
      await working
      await Promise.all([...links.values()].map(({ link }) => link?.close()))
      links.clear()
    },
  }
}
export type HeldTenant = ReturnType<typeof holdTenant>
