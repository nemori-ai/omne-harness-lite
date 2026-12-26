import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { DesktopAccount } from '@omne-harness/computer'
import {
  combinationManifest,
  manifestDigest,
  type FactCommandV2,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { registerKnown, registrationText } from '@omne-harness/sql-contract/register'
import type { z } from 'zod'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import {
  COMPUTER_DOMAIN,
  keptSchema,
  takenSchema,
  WINDOW_ACCOUNT,
  type windowAccountFactSchema,
} from './window-account-material.ts'

async function registered(storage: Pick<SqlStorage, 'registerCombination'>) {
  const participants = [WINDOW_ACCOUNT.participant]
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants })
  if (manifest.kind !== 'manifest') throw new Error(JSON.stringify(manifest))
  const digest = manifestDigest(manifest.manifest)
  const combination = {
    combinationVersion: `harness-computer/${digest.slice(0, 16)}`,
    manifestDigest: digest,
  }
  const result = await registerKnown(storage, { ...COMPUTER_DOMAIN, ...combination, participants })
  if (result.kind !== 'registered') throw new Error(registrationText(result))
  return combination
}

type Facts = z.infer<typeof windowAccountFactSchema>

/** The account of one holder. Whatever keeps the storage from answering leaves a reading undone and a write not made. */
export function windowAccount(
  storage: () => SqlStorage | undefined,
  warn: (why: string) => void,
): DesktopAccount {
  let binding: ReturnType<typeof registered> | undefined
  let term: number | undefined
  async function commit(facts: Facts): Promise<unknown> {
    const store = storage()
    if (store === undefined) return undefined
    binding ??= registered(store)
    const command: FactCommandV2 = { participant: WINDOW_ACCOUNT.participant, facts }
    const result = await store.commit({
      identity: {
        ...COMPUTER_DOMAIN,
        operation: `computer.${facts.do}`,
        protocolVersion: '2',
        operationKey: randomUUID(),
        recall: 'never',
      },
      ...(await binding),
      commands: [command],
    })
    if (result.kind === 'committed') return result.responses[0]?.reply.response
    warn(`the account of the windows answered ${result.kind}`)
    return undefined
  }
  const asked = (facts: Facts) =>
    commit(facts).catch((error: unknown) => {
      binding = undefined
      warn(`the account of the windows failed: ${String(error)}`)
      return undefined
    })
  async function write(facts: (term: number) => Facts): Promise<boolean> {
    if (term === undefined) return false
    const kept = keptSchema.safeParse(await asked(facts(term)))
    return kept.success && kept.data.kept
  }
  return {
    async read() {
      const taken = takenSchema.safeParse(await asked({ do: 'take' }))
      if (!taken.success) return undefined
      term = taken.data.term
      const { windows, sides, locks, ways } = taken.data
      return {
        windows: Object.fromEntries(windows),
        sides: Object.fromEntries(sides),
        locks: Object.fromEntries(locks),
        ways,
      }
    },
    window: (window, owner) => write(at => ({ do: 'keep', term: at, window, owner })),
    side: (window, side) => write(at => ({ do: 'side', term: at, window, side })),
    lock: (lock, owed) => write(at => ({ do: 'lock', term: at, lock, owed: owed && [...owed] })),
    way: (way, touched) => write(at => ({ do: 'way', term: at, way, touched })),
  }
}

/** The storage of this tree, while it is there; one account for each who comes to hold the desktop. */
export function windowAccountsOf(ctx: Context): () => DesktopAccount {
  let storage: SqlStorage | undefined
  ctx.inject([storageKey], child => {
    child.effect(() => {
      storage = child.get(storageKey) as SqlStorage
      return () => (storage = undefined)
    }, 'computer.storage')
  })
  const warn = (why: string) => ctx.logger('computer').warn(why)
  return () => windowAccount(() => storage, warn)
}
