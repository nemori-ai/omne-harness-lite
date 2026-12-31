import type { AccountAccess, ImOutcome, ImProvider } from '@omne-harness/im-contract'
import { refused, UNAVAILABLE } from './answers.ts'
import type { Deps } from './deps.ts'
import type { AccountInUse } from './ports.ts'

export type Used = Readonly<{ use: AccountInUse; provider: ImProvider; access: AccountAccess }>
/** The calls of this moment end by themselves; nobody takes them back halfway. */
const NEVER = new AbortController().signal

/** Which account is spoken with. Two of one platform are used neither: nobody could tell which one a colleague meant. */
export function createAccounts({ accounts, providers }: Pick<Deps, 'accounts' | 'providers'>) {
  async function usable(tenant: string): Promise<ImOutcome<readonly Used[]>> {
    const read = await accounts.inUse(tenant).catch(() => UNAVAILABLE)
    if (read.kind !== 'read') return UNAVAILABLE
    if (read.value.length === 0) return refused({ kind: 'no-account' })
    const alone = [...Map.groupBy(read.value, ({ platform }) => platform).values()]
      .filter(same => same.length === 1)
      .flat()
    if (alone.length === 0) return refused({ kind: 'accounts-collide' })
    // The assistant names itself by the person it speaks for: without a name it says nothing.
    const named = alone.filter(({ person }) => person !== '')
    if (named.length === 0) return refused({ kind: 'no-account' })
    const used = named.flatMap((use): Used[] => {
      const provider = providers.of(tenant, use.platform)
      const { account, options, keys } = use
      return provider === undefined
        ? []
        : [{ use, provider, access: { account, options, keys, signal: NEVER } }]
    })
    return used.length === 0 ? UNAVAILABLE : { kind: 'done', value: used }
  }
  return {
    usable,
    /** The one an exchange is on, or, where there is none yet, the first there is. */
    async of(tenant: string, account: string | null): Promise<ImOutcome<Used>> {
      const all = await usable(tenant)
      if (all.kind !== 'done') return all
      const found = all.value.find(({ use }) => account === null || use.account === account)
      return found === undefined ? refused({ kind: 'no-account' }) : { kind: 'done', value: found }
    },
  }
}
export type UsedAccounts = ReturnType<typeof createAccounts>
