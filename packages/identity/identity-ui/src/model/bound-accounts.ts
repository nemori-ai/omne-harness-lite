import type { IdentityProtocol } from '@omne-harness/identity-protocol'
import { encodeInstant } from '@omne-harness/utc-instant'
import type { ClientOf } from '@omne-harness/sdk/core'

export type BoundAccount = Readonly<{ platform: string; account: string }>
export type BoundAccountsState = Readonly<{
  read: 'loading' | 'read' | 'unavailable'
  accounts: readonly BoundAccount[]
  /** The code the person sends from the account to bind. It is here once, and nowhere else. */
  code: Readonly<{ platform: string; code: string; until: string }> | null
  /** What could not be done last, in words. */
  failed: string | null
}>
/** The accounts the person bound elsewhere, for whoever shows them: every place reads and changes the same. */
export type BoundAccounts = Readonly<{
  getState(): BoundAccountsState
  subscribe(listener: () => void): () => void
  read(): Promise<void>
  asks(platform: string): Promise<void>
  takesOff(platform: string): Promise<void>
}>
export type BoundAccountsPorts = Readonly<{
  client: Pick<
    ClientOf<IdentityProtocol>,
    'begin-account-binding' | 'list-bound-accounts' | 'remove-account-binding'
  >
  now?: () => number
  after?: (ms: number, fire: () => void) => () => void
}>

const LOOK_MS = 2_000
const NOTHING: BoundAccountsState = { read: 'loading', accounts: [], code: null, failed: null }
const timeout = (ms: number, fire: () => void): (() => void) => {
  const timer = setTimeout(fire, ms)
  return () => clearTimeout(timer)
}

export function createBoundAccounts({
  client,
  now = Date.now,
  after = timeout,
}: BoundAccountsPorts): BoundAccounts {
  let state = NOTHING
  let stop = (): void => {}
  const listeners = new Set<() => void>()
  const enter = (change: Partial<BoundAccountsState>): void => {
    state = { ...state, ...change }
    for (const listener of [...listeners]) listener()
  }

  async function read(): Promise<void> {
    const answer = await client['list-bound-accounts']({}).catch(() => undefined)
    if (answer?.outcome !== 'succeeded') return enter({ read: 'unavailable' })
    const accounts = answer.body.accounts.map(({ platform, account }) => ({ platform, account }))
    const { code } = state
    // A code is done with once something else than before is bound where it was asked for.
    const before = state.accounts.find(each => each.platform === code?.platform)?.account
    const bound = accounts.find(each => each.platform === code?.platform)?.account
    const isDone = code !== null && (bound !== before || now() >= Date.parse(code.until))
    enter({ read: 'read', accounts, ...(isDone ? { code: null } : {}) })
  }
  /** While a code is open, somebody who looks wants to see that it was taken. */
  function looks(): void {
    stop()
    if (state.code === null || listeners.size === 0) return
    stop = after(LOOK_MS, () => void read().then(looks))
  }

  return {
    getState: () => state,
    subscribe(listener) {
      const own = () => listener()
      listeners.add(own)
      if (listeners.size === 1) void read().then(looks)
      return () => {
        listeners.delete(own)
        if (listeners.size === 0) stop()
      }
    },
    read,
    async asks(platform) {
      const answer = await client['begin-account-binding']({ platform }).catch(() => undefined)
      if (answer?.outcome !== 'succeeded')
        return enter({ code: null, failed: '没拿到绑定码，请再点一次。' })
      const { code, expiresAt } = answer.body
      enter({ failed: null, code: { platform, code, until: encodeInstant(expiresAt) } })
      looks()
    },
    async takesOff(platform) {
      const answer = await client['remove-account-binding']({ platform }).catch(() => undefined)
      const isOff = answer?.outcome === 'succeeded' || answer?.outcome === 'no-change'
      enter({ failed: isOff ? null : '不知道解绑了没有，请看一眼这里还列着没有，再点一次。' })
      await read()
    },
  }
}
