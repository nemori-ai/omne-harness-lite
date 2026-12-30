import {
  askExtensions,
  type ExtensionsCallSource,
  type ExtensionsReading,
} from '@omne-harness/assets-tools'
import {
  createCategoryPoint,
  type BodyContract,
  type CategoryContribution,
  type CategoryView,
  type PackageReader,
} from '@omne-harness/assets'
import type { Entry, Registry } from '@omne-harness/dynamis'
import { parseJsonText } from './json.ts'
import {
  EXEMPLARS_POINT,
  pluginEffect,
  type ExemplarItem,
  type KnownPoint,
  type ToldByClient,
} from '@omne-harness/plugin-host-local'
import {
  admissionAt,
  askExtensionPoints,
  createRevisions,
  type Admission,
  type ClientTree,
  type ExtensionPointsCommandName,
  type ExtensionSight,
  type ProtocolShown,
} from '@omne-harness/plugin-tools'
import type { Shape } from '@omne-harness/shape'
import { carriedContracts } from './contracts.ts'
import { packageOfTexts } from './package-files.ts'

/** What the trees of one omne tell of themselves, for a tenant that holds nothing, written down as data. */
export type Snapshot = Readonly<{
  /** The commit of the omne the trees were read from. */
  commit: string
  registry: Registry
  runtime: string
  /** Whether a plugin may put on each point of the server. */
  admissions: Readonly<Record<string, Admission>>
  protocols: readonly ProtocolShown[]
  points: readonly KnownPoint[]
  ports: readonly string[]
  protocolKeys: readonly string[]
  /** What a person is asked to allow a plugin that needs a port, by the port. */
  consents: Readonly<Record<string, readonly string[]>>
  /** What the interface told of itself; without it no point of the interface is known. */
  client?: ClientTree & ToldByClient
}>

const TENANT = 'nobody'
const CATEGORIES_POINT = 'assets.categories'

type ToldCategory = Omit<CategoryContribution, 'contract' | 'effect'> &
  Readonly<{ contract: Readonly<{ category: string; shape?: Shape; layout?: unknown }> }>

const entriesOf = <I>({ registry }: Snapshot, point: string): readonly Entry<I>[] =>
  registry.placed.filter(entry => entry.point === point) as readonly Entry<I>[]

const NOT_HERE = 'its rules are not carried here'

/** A category whose own rules this kit does not carry: its shape is known, and nothing is judged by it. */
const shapeOnly = (told: ToldCategory['contract']): BodyContract =>
  ({
    category: told.category,
    schema: { kind: 'null' },
    ...(told.shape !== undefined && { shape: told.shape }),
    ...(told.layout !== undefined && {
      layout: { namespace: told.category, limits: {}, inspect: () => ({ ok: { kind: 'null' } }) },
    }),
    judge: () => ({ ok: true }),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
  }) as unknown as BodyContract

type Categories = Readonly<{ view: CategoryView; carried: ReadonlySet<string> }>

function categoriesOf(snapshot: Snapshot): Categories {
  const point = createCategoryPoint()
  const official = new Set(snapshot.points.map(({ name }) => name.slice(0, name.indexOf('.'))))
  const own = carriedContracts(point, host => official.has(host))
  const carried = new Set<string>()
  for (const { item } of entriesOf<ToldCategory>(snapshot, CATEGORIES_POINT)) {
    const contract = own.get(item.contract.category)
    if (contract !== undefined) carried.add(item.contract.category)
    point.contribute({
      point: item.point,
      display: item.display,
      contract: contract ?? shapeOnly(item.contract),
      ...(item.generalCreation !== undefined && { generalCreation: item.generalCreation }),
      ...(item.brings !== undefined && { brings: item.brings }),
      ...((item.contract.category === 'plugin' || item.contract.category === 'skin') && {
        effect: effectOf(snapshot),
      }),
    })
  }
  return { view: point, carried }
}

const clientsOf = ({ client }: Snapshot) => (client === undefined ? [] : [client])

const effectOf = (snapshot: Snapshot) =>
  pluginEffect({
    listed: async () => ({ kind: 'read', plugins: [] }),
    serverPoints: () => snapshot.points,
    serverPorts: () => snapshot.ports,
    serverProtocols: () => snapshot.protocolKeys,
    clients: () => clientsOf(snapshot),
    server: () => new Map(),
    consents: ({ server }) => [
      ...new Set((server?.needs ?? []).flatMap(need => snapshot.consents[need] ?? [])),
    ],
  })

const exemplarOf = (snapshot: Snapshot, name: string): PackageReader | undefined => {
  const files = entriesOf<ExemplarItem>(snapshot, EXEMPLARS_POINT).find(({ key }) => key === name)
    ?.item.files
  return files === undefined ? undefined : packageOfTexts(files)
}

/** An item read back from data: where a function stood, one stands that does nothing. */
function revived(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(revived)
  if ('$function' in value) return () => undefined
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, revived(each)]))
}

/** A registry read back from data: an entry is served by the instance that serves, not by a copy of it. */
function registryOf({ serving, placed, ...rest }: Registry): Registry {
  const named = new Map(serving.map(each => [`${each.fiber}#${String(each.generation)}`, each]))
  return {
    ...rest,
    serving,
    placed: placed.map(entry => {
      const { fiber, generation } = entry.instance
      const item = revived(entry.item)
      return {
        ...entry,
        item,
        instance: named.get(`${fiber}#${String(generation)}`) ?? entry.instance,
      }
    }),
  }
}

/** The questions of an author, answered from a snapshot by the functions that answer them in a running omne. */
export type Offline = Readonly<{
  commit: string
  categories: Categories
  points(command: ExtensionPointsCommandName, params: object): ReturnType<typeof askExtensionPoints>
  extensions(
    command: ExtensionsReading,
    params: object,
    directory?: PackageReader,
  ): ReturnType<typeof askExtensions>
  exemplar(name: string): Readonly<Record<string, string>> | undefined
  /** The version of each point, as `<version>.<revision>`. */
  versions: ReadonlyMap<string, string>
}>

export function offlineOf(written: Snapshot): Offline {
  const snapshot = { ...written, registry: registryOf(written.registry) }
  const categories = categoriesOf(snapshot)
  const { view } = categories
  const revisions = createRevisions({ process: snapshot.commit.slice(0, 10) })
  revisions.record(snapshot.registry)
  const shown = new Map(
    snapshot.protocols.map(each => [`${each.name}/v${String(each.major)}`, each]),
  )
  const sight: ExtensionSight = {
    scope: ['tenant', TENANT],
    server: () => snapshot.registry,
    clients: () => clientsOf(snapshot),
    revisions,
    admission: (side, name, rules, form) =>
      side === 'client'
        ? admissionAt(name, rules, form)
        : (snapshot.admissions[name] ?? { open: false, reason: `${name} is not a point here` }),
    protocol: (name, major) => shown.get(`${name}/v${String(major)}`) ?? 'not-found',
    protocols: () => [...shown.keys()],
    serverRuntime: () => snapshot.runtime,
    categories: () =>
      view.list(null).map(({ category, creation, display }) => ({
        category,
        creation,
        title: display.title,
        summary: display.summary,
        ...(display.when !== undefined && { when: display.when }),
      })),
  }
  const sourceWith = (directory: PackageReader | undefined): ExtensionsCallSource => {
    const absent = { kind: 'absent' } as const
    const management = { describe: async () => absent, list: async () => ({ kind: 'unavailable' }) }
    return {
      tenant: TENANT,
      principal: null,
      faces: () => ({ categories: view, management, publishing: {} }) as never,
      directory: async () => directory ?? 'absent',
      place: async () => ({ kind: 'unavailable' }) as never,
      impact: {
        of: async input =>
          (await view.effectOf(input.capability.category, null)?.impact.of(input)) ?? {
            kind: 'unavailable',
            reason: NOT_HERE,
          },
      },
      placement: { of: async () => ({ kind: 'unavailable', reason: NOT_HERE }) },
      settings: () => undefined,
      pluginData: () => undefined,
      exemplar: name => exemplarOf(snapshot, name),
      revision: () => revisions.current(),
    }
  }
  const versions = new Map([
    ...snapshot.points.flatMap(({ name, version }) =>
      version === undefined ? [] : [[name, version] as const],
    ),
    ...clientsOf(snapshot)
      .flatMap(({ points }) => points)
      .flatMap(({ name, contract }) =>
        contract === undefined
          ? []
          : [[name, `${String(contract.version)}.${String(contract.revision)}`] as const],
      ),
  ])
  return {
    versions,
    commit: snapshot.commit,
    categories,
    points: (command, params) => askExtensionPoints(sight, command, parseJsonText(params)),
    extensions: (command, params, directory) =>
      askExtensions(sourceWith(directory), command, parseJsonText(params)),
    exemplar: name =>
      entriesOf<ExemplarItem>(snapshot, EXEMPLARS_POINT).find(({ key }) => key === name)?.item
        .files,
  }
}
