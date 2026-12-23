import type { Context, Fiber } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  ContextBlockKey,
  RegistrationChange,
  ScopeRef,
} from '@omne-harness/runtime-context-contract'
import {
  CONTRIBUTED_UNAVAILABLE,
  contributedBlock,
  contributedChanges,
  contributedValue,
  createSessionBlockPlugin,
  type ContributedSeats,
  type SessionBlockPluginInput,
} from '@omne-harness/session-adapters/cordis'
import type { SessionAccess, SessionId } from '@omne-harness/session-contract'
import type {
  SessionBlockWork,
  SessionContextBlock,
  StandingSessionBlock,
} from '@omne-harness/session-cordis-contract/cordis'

export type BlockStep = Readonly<{
  session: SessionId
  scope: ScopeRef
  work: SessionBlockWork
  seats: ContributedSeats
}>

export type TenantBlocksInput = Readonly<{
  tenant: TenantId
  principal: unknown
  coordinator: SessionBlockPluginInput<ContextBlockKey, unknown>['coordinator']
  standing(tenant: TenantId): readonly StandingSessionBlock[] | null
  /** Whether the key is a block of the release or of the tenant-level scope: one key has one declaration in a tenant. */
  taken(tenant: TenantId, key: ContextBlockKey): boolean
  warn(message: string): void
}>

type Plugin = ReturnType<typeof createSessionBlockPlugin<ContextBlockKey, unknown>>
type Mounted = Readonly<{ plugin: Plugin; fiber: Fiber; born: boolean }>

const readOf = (
  block: SessionContextBlock,
  access: SessionAccess<unknown>,
  work: SessionBlockWork,
) =>
  Promise.resolve()
    .then(() => block.read(access, work))
    .catch(() => undefined)

/** The producers of the blocks one tenant sees on `session.context-blocks`, mounted and taken down as the point changes. */
export function createTenantBlocks(ctx: Context, input: TenantBlocksInput) {
  const { tenant } = input
  const mounted = new Map<ContextBlockKey, Mounted>()
  const refused = new Set<ContextBlockKey>()
  let turn: Promise<unknown> = Promise.resolve()

  function free(key: ContextBlockKey): boolean {
    const taken = input.taken(tenant, key)
    if (!taken) refused.delete(key)
    else if (!refused.has(key)) {
      refused.add(key)
      input.warn(`the session block ${key} does not count: the key is declared elsewhere`)
    }
    return !taken
  }

  const wanted = () =>
    input.standing(tenant)?.filter(({ key, block }) => isBorn(block) || free(key))

  /** Asks whoever holds the key at that moment, so a new version of a contributor needs no new producer. */
  async function told(
    key: ContextBlockKey,
    access: SessionAccess<unknown>,
    work: SessionBlockWork,
  ) {
    const now = input.standing(tenant)?.find(each => each.key === key)
    if (now === undefined) return { unavailable: CONTRIBUTED_UNAVAILABLE.unreadable }
    return now.block === 'conflict'
      ? { unavailable: CONTRIBUTED_UNAVAILABLE.conflict }
      : contributedValue(await readOf(now.block, access, work))
  }

  async function mount({ key, block }: StandingSessionBlock): Promise<boolean> {
    const born = isBorn(block)
    const plugin = createSessionBlockPlugin<ContextBlockKey, unknown>({
      name: `session-block:${key}`,
      block: born ? block.born : contributedBlock(key),
      tenant,
      principal: input.principal,
      coordinator: input.coordinator,
      value: (access, work) => (born ? readOf(block, access, work) : told(key, access, work)),
    })
    const fiber = ctx.plugin(plugin)
    try {
      await fiber
      mounted.set(key, { plugin, fiber, born })
      return true
    } catch {
      input.warn(`the producer of the session block ${key} could not start`)
      await fiber.dispose()
      return false
    }
  }

  /** Mounts what the tenant sees and is not mounted, takes down what it no longer sees; answers whether every block of the release stands. */
  async function reconcile(): Promise<boolean> {
    const now = wanted()
    if (now === undefined) return [...mounted.values()].some(each => each.born)
    const keys = new Set(now.map(each => each.key))
    for (const [key, { fiber }] of mounted)
      if (!keys.has(key)) {
        mounted.delete(key)
        await fiber.dispose()
      }
    let standing = true
    for (const each of now)
      if (!mounted.has(each.key) && !(await mount(each)) && isBorn(each.block)) standing = false
    return standing
  }

  function ensure(): Promise<boolean> {
    const next = turn.then(reconcile)
    turn = next.catch(() => undefined)
    return next
  }

  async function settle(step: BlockStep): Promise<readonly RegistrationChange[]> {
    await ensure()
    const { session, scope, work, seats } = step
    const added: ContextBlockKey[] = []
    for (const [key, { plugin, born }] of mounted)
      if (born || seats.held.has(key)) await plugin.settle(session, work)
      else if ((await plugin.observe(session, work)) !== null) added.push(key)
    const gone = [...seats.held].filter(key => !mounted.has(key))
    return contributedChanges({ tenant, scope, seats, gone, added: added.sort() })
  }

  return {
    ensure,
    settle,
    async dispose() {
      await turn
      const held = [...mounted.values()]
      mounted.clear()
      await Promise.all(held.map(({ fiber }) => fiber.dispose()))
    },
  }
}

const isBorn = (
  block: StandingSessionBlock['block'],
): block is SessionContextBlock & Required<Pick<SessionContextBlock, 'born'>> =>
  block !== 'conflict' && block.born !== undefined
