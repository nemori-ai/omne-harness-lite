import { tenantCodec, type Access } from '@omne-harness/legal-identity'
import {
  enabledView,
  gatherFacts,
  namedExtension,
  type ExtensionFacts,
} from '@omne-harness/loop-extension'
import type {
  BuiltinExtensions,
  EnabledExtensionsRead,
  EnabledExtensionsViews,
  ExtensionSources,
  NamedExtension,
  TenantExtensionSources,
} from '@omne-harness/loop-extension-contract'

const ATTEMPTS = 3

type Entry = {
  readonly sources: TenantExtensionSources
  readonly leave: () => void
  generation: number
  current: Promise<Computed> | null
}

type Computed = Readonly<{
  read: EnabledExtensionsRead
  /** What the view was computed from; null while that cannot be read. */
  facts: readonly ExtensionFacts[] | null
}>

const unavailable = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

// A change that arrives while the view is computed makes it compute again: the basis and the members are of one moment.
async function compute(entry: Entry): Promise<Computed> {
  const unread = (diagnostic: string) => ({ read: unavailable(diagnostic), facts: null })
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const { generation } = entry
    const basis = await entry.sources.basis().catch(() => undefined)
    if (basis === undefined) return unread('the revisions of the sources cannot be read')
    const facts = await gatherFacts(entry.sources)
    if (entry.generation !== generation) continue
    if (facts === 'unavailable') return unread('the holdings cannot be read')
    const view = enabledView(facts, basis)
    const read =
      view.kind === 'view' ? view : unavailable(`the extension ${view.capability} cannot be read`)
    return { read, facts }
  }
  return unread('the sources kept changing')
}

function open(sources: TenantExtensionSources): Entry {
  const entry: Entry = {
    sources,
    generation: 0,
    current: null,
    leave: sources.changes.subscribe(() => {
      entry.generation += 1
      entry.current = null
    }),
  }
  return entry
}

function reading(entry: Entry): Promise<Computed> {
  if (entry.current !== null) return entry.current
  const pending = compute(entry)
  entry.current = pending
  void pending.then(result => {
    if (result.read.kind !== 'view' && entry.current === pending) entry.current = null
  })
  return pending
}

const AWAY = 'the sources of the tenant are away'
const NOT_LET =
  'the plugin that brings it may not see what is in a session: allow that on the page of the plugin'

/** The code of a plugin stands at a point of Agent only with the leave of the person: without it, it would let everything by. */
async function letIn(
  named: Extract<NamedExtension, { kind: 'usable' }>,
  sources: TenantExtensionSources,
  lookup: (name: string) => ReturnType<BuiltinExtensions['lookup']>,
): Promise<NamedExtension> {
  const { implementation } = named.member.declaration
  if (implementation.kind !== 'builtin') return named
  const builtin = lookup(implementation.builtinName)
  if (builtin.kind === 'unavailable')
    return { kind: 'unavailable', diagnostic: 'the builtin implementations cannot be read' }
  if (builtin.kind !== 'registered')
    return { kind: 'unusable', reason: 'its builtin implementation is not there' }
  const { placedBy } = builtin
  const isLet = placedBy === undefined || (await sources.mayTakeContent?.(placedBy)) !== false
  return isLet ? named : { kind: 'unusable', reason: NOT_LET }
}

/** The views of the tenants, each cached until a signal of its own sources arrives. Only a readable view is kept. */
export function createEnabledExtensionsViews<P>(
  input: Readonly<{ sources: ExtensionSources<P>; builtins: Pick<BuiltinExtensions, 'lookup'> }>,
): EnabledExtensionsViews<P> & Readonly<{ close(): void }> {
  const entries = new Map<string, Entry>()
  let closed = false
  async function entryOf(access: Access<P>): Promise<Entry | string> {
    const tenant = tenantCodec.encode(access.tenant)
    const sources = closed ? undefined : await input.sources.of(access).catch(() => undefined)
    if (closed) return 'the views are closed'
    if (sources === undefined || !tenant.ok) return AWAY
    const known = entries.get(tenant.value)
    if (known?.sources === sources) return known
    known?.leave()
    const entry = open(sources)
    entries.set(tenant.value, entry)
    return entry
  }
  return {
    async read(access) {
      const entry = await entryOf(access)
      return typeof entry === 'string' ? unavailable(entry) : (await reading(entry)).read
    },
    async named(access, name) {
      const entry = await entryOf(access)
      if (typeof entry === 'string') return unavailable(entry)
      const { facts } = await reading(entry)
      if (facts === null) return unavailable('the holdings cannot be read')
      const named = namedExtension(facts.find(each => each.capability === name))
      if (named.kind !== 'usable') return named
      return letIn(named, entry.sources, builtin => input.builtins.lookup(builtin, access.tenant))
    },
    close() {
      closed = true
      for (const entry of entries.values()) entry.leave()
    },
  }
}
