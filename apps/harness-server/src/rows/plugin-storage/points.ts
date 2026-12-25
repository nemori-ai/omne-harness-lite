import { scopeOfLayer } from '@omne-harness/assets'
import {
  CATALOG,
  declare,
  deployment,
  empty,
  install,
  list,
  report,
  standingOf,
  type Contract,
  type Registry,
} from '@omne-harness/dynamis'
import {
  GUEST_FORMS_POINT,
  PORTS_POINT,
  type GuestForm,
  type PortCaller,
  type GuestFormItem,
  type PortItem,
} from '@omne-harness/plugin-host-local'
import {
  pluginOfFiber,
  type PortAnswer,
  type PortData,
  type PortFactory,
} from '@omne-harness/plugin-protocol'
import { shapeProblem } from '@omne-harness/shape'

export const POINTS_PORT = 'points'

type Read = () => Registry | undefined

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const invalid = (why: string): PortAnswer => ({ outcome: 'refused', reason: `invalid: ${why}` })
const notYours = (point: string, plugin: string): PortAnswer => ({
  outcome: 'refused',
  reason: `not-yours: ${point} is not a point this plugin declared; its points begin with ${plugin}.`,
})
const pluginOf = (fiber: string): string => pluginOfFiber(fiber) ?? fiber

async function readPoint(
  read: Read,
  { tenant, plugin }: PortCaller,
  input: PortData,
): Promise<PortAnswer> {
  if (!isRecord(input)) return invalid('the input is { point, key? }')
  const { point, key } = input
  if (typeof point !== 'string' || point === '') return invalid('point is the name of the point')
  if (key !== undefined && typeof key !== 'string') return invalid('key is a text')
  if (!point.startsWith(`${plugin}.`)) return notYours(point, plugin)
  const registry = read()
  if (registry === undefined)
    return { outcome: 'unavailable', reason: 'the registry is not there now' }
  const scope = scopeOfLayer('tenant', tenant)
  const standing = standingOf(registry, point, scope)
  const holders = standing.kind === 'declared' ? standing.holders : []
  if (holders.some(holder => pluginOf(holder.fiber) !== plugin)) return notYours(point, plugin)
  const listing = list(registry, point, key ?? null, scope)
  if (listing.kind !== 'read')
    return { outcome: 'unavailable', reason: `${listing.reason}: ${listing.detail}` }
  const items = listing.items.map(({ entry }) => ({
    key: entry.key,
    id: entry.id,
    data: entry.item as PortData,
    from: pluginOf(entry.instance.fiber),
  }))
  const conflicts = listing.conflicts.map(entries => ({
    key: entries[0]?.key ?? '',
    id: entries[0]?.id ?? '',
    from: [...new Set(entries.map(({ instance }) => pluginOf(instance.fiber)))].toSorted(),
  }))
  const refused = listing.filtered
    .filter(({ reason }) => reason !== 'overridden')
    .map(({ entry, reason, detail }) => ({
      key: entry.key,
      id: entry.id,
      from: pluginOf(entry.instance.fiber),
      why: `${reason}: ${detail}`,
    }))
  return { outcome: 'done', value: { items, conflicts, refused } }
}

/** The port `points`: the code of a plugin reads the points it declared, as the tenant that holds it sees them. */
export const pointsPort =
  (read: Read): PortFactory<PortCaller> =>
  caller => ({ read: input => readPoint(read, caller, input) })

export const pointsPortEntry = (read: Read) => ({
  point: PORTS_POINT,
  key: POINTS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${POINTS_PORT}@plugin-storage`,
  item: {
    make: pointsPort(read),
    methods: {
      read: {
        takes: {
          kind: 'object',
          fields: {
            point: {
              shape: { kind: 'text' },
              says: 'a point your plugin declared, its name beginning with your name',
            },
            key: { shape: { kind: 'text' }, optional: true },
          },
        },
        answers:
          'done with { items: [{ key, id, data, from }], conflicts: [{ key, id, from: [names] }], refused: [{ key, id, from, why }] }: items is what is placed on it now for your tenant, from the plugin that placed it; conflicts, the keys two plugins placed different items on, neither of which is among the items; refused, what was placed and does not count; the answer is refused with not-yours for a point your plugin did not declare; unavailable with the reason when it cannot be read, such as undeclared',
      },
    },
    example: '{"port": "points", "method": "read", "input": {"point": "notes.board"}}',
  } satisfies PortItem,
})

const PROBE = { fiber: 'plugin-declaration', generation: 1 } as const

/** Why the catalog would not count the contract, by its own judgment; undefined when it would. */
function contractProblem(contract: Readonly<Record<string, unknown>>): string | undefined {
  const placed = install(empty, PROBE, [declare(contract as Contract, [], { lock: false })])
  if (placed.kind !== 'installed') return placed.detail
  const [effect] = report(placed.registry, PROBE)
  return effect?.state === 'breach' ? effect.detail : undefined
}

export function officialHosts(registry: Registry): ReadonlySet<string> {
  const listing = list<Contract>(registry, CATALOG, null, deployment)
  const names = listing.kind === 'read' ? listing.items.map(({ entry }) => entry.key) : []
  return new Set([CATALOG, ...names].map(name => name.slice(0, name.indexOf('.'))))
}

/** How a plugin declares a point: named under the plugin, on a host no domain of the application holds, taking data. */
export function declarationForm(read: Read): GuestForm {
  return (given, { key, plugin }) => {
    if (!isRecord(given))
      throw new TypeError('the data is the contract of the point, as the member to copy shows')
    if (!key.startsWith(`${plugin}.`))
      throw new TypeError(
        `the point ${key} is not named under the plugin: its name begins with ${plugin}.`,
      )
    const registry = read()
    if (registry === undefined) throw new TypeError('the catalog cannot be read now')
    if (officialHosts(registry).has(plugin))
      throw new TypeError(
        `${plugin} is a host of the application: a plugin of that name declares no point`,
      )
    if (given['name'] !== key) throw new TypeError(`the name of the contract is not its key ${key}`)
    const problem = contractProblem(given)
    if (problem !== undefined) throw new TypeError(problem)
    if (String(given['arity']).startsWith('keyed') && shapeProblem(given['keyShape']) !== null)
      throw new TypeError(
        'keyShape is the shape of a key of the point, so that a key it does not take is refused before it is placed: such as { "kind": "pattern", "pattern": "^[a-z][a-z0-9-]*$", "says": "lower-case letters, digits and -" }',
      )
    if ((given['item'] as Contract['item']).kind !== 'data')
      throw new TypeError(
        'an item of a point a plugin declares is data: item.kind is data, for the code of the plugin reads it through the port points',
      )
    return given
  }
}

export const DECLARATION_GIVES =
  'the contract of the point, as data: its name is the key, <plugin>.<name>; item.kind is data. Another plugin puts on it with { point: <the name>, key, data }; your code reads it through the port points.'

export const DECLARATION_EXAMPLE =
  '{"point":"dynamis.points","key":"notes.sources","data":{"name":"notes.sources","title":"笔记的来源","tree":"server","arity":"keyed-one","keyFrom":null,"key":"the name of a source","keyShape":{"kind":"pattern","pattern":"^[a-z][a-z0-9-]*$","says":"lower-case letters, digits and -"},"gives":"nothing: an item is data","item":{"kind":"data","fields":{"url":"string"},"shape":{"kind":"object","fields":{"url":{"shape":{"kind":"text"}}}}},"trial":"Publish a member on notes.sources, then read it through the port points.","example":"{\\"point\\":\\"notes.sources\\",\\"key\\":\\"main\\",\\"data\\":{\\"url\\":\\"https://example.test/notes\\"}}","resolve":"conflict","binding":"run","onError":"a source that cannot be read is skipped","version":1,"revision":1,"keys":"private","conformance":null,"summary":"Where notes are read from: one item names one source."}}'

export const declarationFormEntry = (read: Read) => ({
  point: GUEST_FORMS_POINT,
  key: CATALOG,
  id: '',
  scope: [],
  rank: 0,
  digest: `${CATALOG}@plugin-storage`,
  item: {
    form: declarationForm(read),
    gives: DECLARATION_GIVES,
    example: DECLARATION_EXAMPLE,
    trial: 'Publish it, then OmneExtensionPoints show tells the point and what it now holds.',
  } satisfies GuestFormItem,
})
