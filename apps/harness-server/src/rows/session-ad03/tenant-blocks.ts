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
  /** Whether it is known that nobody puts the key: false while someone who may put it has not been read, is not loaded or could not be. */
  withdrawn(tenant: TenantId, key: ContextBlockKey): boolean
  warn(message: string): void
}>

type Plugin = ReturnType<typeof createSessionBlockPlugin<ContextBlockKey, unknown>>
type Mounted = Readonly<{ plugin: Plugin; fiber: Fiber; born: boolean }>
type Keys = ReadonlySet<ContextBlockKey>
/** `on`: the keys that count on the point. `gone`: the registered ones known to be withdrawn. `unserved`: the registered ones left without a producer. */
type Reconciled = Readonly<{ stands: boolean; on: Keys; gone: Keys; unserved: Keys }>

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
  const unstarted = new Set<ContextBlockKey>()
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

  /** What counts for the tenant, by key; undefined while the point cannot be read. */
  function counted(): Map<ContextBlockKey, StandingSessionBlock['block'] | undefined> | undefined {
    const now = input.standing(tenant)?.filter(({ key, block }) => isBorn(block) || free(key))
    return now && new Map(now.map(({ key, block }) => [key, block]))
  }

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

  /** Mounts the producer of a key; a block not on the point now is one that cannot be read, until it is there. */
  async function mount(
    key: ContextBlockKey,
    block: StandingSessionBlock['block'] | undefined,
  ): Promise<void> {
    const born = block !== undefined && isBorn(block)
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
      unstarted.delete(key)
    } catch {
      if (!unstarted.has(key))
        input.warn(`the producer of the session block ${key} could not start`)
      unstarted.add(key)
      await fiber.dispose()
    }
  }

  /** Mounts what counts for the tenant or is registered in the scope, and takes down only what is known to be withdrawn. */
  async function reconcile(held: Keys): Promise<Reconciled> {
    const now = counted()
    const isGone = (key: ContextBlockKey) =>
      now !== undefined &&
      !now.has(key) &&
      (input.taken(tenant, key) || input.withdrawn(tenant, key))
    const gone = new Set([...mounted.keys(), ...held].filter(isGone))
    for (const key of gone) {
      const leaving = mounted.get(key)
      mounted.delete(key)
      await leaving?.fiber.dispose()
    }
    const wanted = new Map(now)
    for (const key of held) if (!gone.has(key) && !wanted.has(key)) wanted.set(key, undefined)
    for (const [key, block] of wanted) if (!mounted.has(key)) await mount(key, block)
    const born = [...(now ?? [])].filter(([, block]) => block !== undefined && isBorn(block))
    return {
      stands:
        now === undefined
          ? [...mounted.values()].some(each => each.born)
          : born.every(([key]) => mounted.has(key)),
      on: new Set(now?.keys()),
      gone,
      unserved: new Set([...held].filter(key => !gone.has(key) && !mounted.has(key))),
    }
  }

  function inTurn(held: Keys): Promise<Reconciled> {
    const next = turn.then(() => reconcile(held))
    turn = next.catch(() => undefined)
    return next
  }

  async function settle(step: BlockStep): Promise<readonly RegistrationChange[]> {
    const { session, scope, work, seats } = step
    const { on, gone: withdrawn, unserved } = await inTurn(seats.held)
    // A registered key without a declaration refuses the whole read of the model: say which one it is.
    if (unserved.size > 0)
      throw new Error(`no producer stands for the session block ${[...unserved].join(', ')}`)
    const added: ContextBlockKey[] = []
    for (const [key, { plugin, born }] of mounted)
      if (born || seats.held.has(key)) await plugin.settle(session, work)
      else if (on.has(key) && (await plugin.observe(session, work)) !== null) added.push(key)
    const gone = [...seats.held].filter(key => withdrawn.has(key))
    return contributedChanges({ tenant, scope, seats, gone, added: added.sort() })
  }

  return {
    /** Whether every block of the release stands. */
    ensure: async (): Promise<boolean> => (await inTurn(new Set())).stands,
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
