import { misfit, misfitText, type FunctionShape } from '@omne-harness/shape'

type GuestFn = (...args: never[]) => unknown
import {
  callerBound,
  genericItem,
  guestItem,
  itemFault,
  reportingTo,
  wrapGuest,
  type Failure,
  type Reporting,
  judgeMember,
  MANIFEST_FILE,
  memberDigest,
  optionalFault,
  reasonText,
  type Absent,
  type Aside,
  type PointRules,
  type Bound,
  pointsThere,
  type Member,
  type ModuleMember,
  type Outcome,
  type PackageFile,
  type Target,
  type Wanted,
} from '@omne-harness/plugin-protocol'
import { CATALOG } from '@omne-harness/dynamis'
import { declaredPoints } from './declared-points.ts'
import { placedAt, type PlacedData } from './placed.ts'

export type ServerEntry = Readonly<{
  point: string
  key: string
  id: string
  scope: readonly string[]
  rank: number
  digest: string
  item: unknown
}>

export type Alongside = Readonly<{ point: string; key: string; id: string; item: unknown }>

/** What a point of the server tree is to a plugin: how a member of it is written and when, or that a category owns it. */
export type ServerPoint =
  | Readonly<{ kind: 'point'; rules: PointRules }>
  | (Readonly<{
      kind: 'category'
      category: string
      place(at: string): unknown
      alongside?(key: string, data: unknown): readonly Alongside[] | Promise<readonly Alongside[]>
    }> &
      (Readonly<{ takes: 'data' | 'directory' }> | Readonly<{ takes: 'none'; why: string }>))

export type AskedCall = Readonly<{ tool: string; command: string; arguments: unknown }>
export type BindPorts = (principal: unknown, call?: string, asked?: AskedCall) => Bound

export type GuestContext = Readonly<{
  key: string
  plugin: string
  bind: BindPorts
  /** What this version asks for on the server: ports by name, and where it reaches out. */
  asks?: Pick<Wanted, 'needs' | 'outbound'>
  placed?: (point: string) => readonly PlacedData[]
  within?: <T>(run: () => T) => T
  reporting?: Reporting
}>

/** What the owner of a point makes of what the code of a plugin gave: the item the point holds. It throws on what it cannot take. */
export type GuestForm = (made: unknown, context: GuestContext) => unknown

export type Needed =
  | Readonly<{ kind: 'adopted'; bind: BindPorts }>
  | Readonly<{ kind: 'missing'; names: readonly string[] }>

export type ServerInstallPorts = Readonly<{
  /** The scope of the tenant that holds the plugin. The loader stamps it; a manifest cannot write one. */
  scope: readonly string[]
  point(name: string): ServerPoint | undefined
  guestForm(point: string): GuestForm | undefined
  needs(names: readonly string[]): Needed
  load(file: PackageFile): Promise<unknown>
  /** Puts the entries as this plugin; the answer takes them back. It rejects when the registry refuses them. */
  put(entries: readonly ServerEntry[]): Promise<() => unknown>
  lockedBy?(point: string, key: string, id: string): string | undefined
  official?(host: string): boolean
  within?<T>(run: () => T): T
  told?(failure: Failure): void
  now?(): string
}>

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
const failed = (reason: string): Outcome => ({ kind: 'failed', reason })

type Pending = Readonly<{
  member: ModuleMember
  file: PackageFile
  form: GuestForm | undefined
  rules: PointRules
}>

type Step =
  | Readonly<{
      kind: 'item'
      item: unknown
      also?: readonly Alongside[] | Promise<readonly Alongside[]>
    }>
  | Readonly<{ kind: 'code'; pending: Pending }>
  | Readonly<{ kind: 'formed'; data: unknown; form: GuestForm; rules: PointRules }>
  | Readonly<{ kind: 'absent'; absent: Absent }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'aside' }>

const ASIDE: Step = Object.freeze({ kind: 'aside' })

const refused = (reason: string): Step => ({ kind: 'refused', reason })

const dataAt = (index: number): string => `${MANIFEST_FILE}#/server/members/${index}/data`

function placed(place: (at: string) => unknown, at: string): Step {
  try {
    return { kind: 'item', item: place(at) }
  } catch (error) {
    return refused(reasonOf(error))
  }
}

export const targetOf = (point: Extract<ServerPoint, { kind: 'category' }>): Target =>
  point.takes === 'none'
    ? { kind: 'category', takes: 'none', why: point.why }
    : { kind: 'category', takes: point.takes }

function dataStep(member: Member, form: GuestForm | undefined, rules?: PointRules): Step {
  const data = 'data' in member ? member.data : undefined
  return form === undefined || rules === undefined
    ? { kind: 'item', item: data }
    : { kind: 'formed', data, form, rules }
}

function stepOf(
  ports: ServerInstallPorts,
  member: Member,
  index: number,
  files: readonly PackageFile[],
): Step {
  const point = ports.point(member.point)
  const form = point?.kind === 'point' ? ports.guestForm(member.point) : undefined
  const judged = judgeMember(
    point === undefined
      ? { kind: 'absent' }
      : point.kind === 'category'
        ? targetOf(point)
        : { kind: 'point', rules: point.rules, form: form !== undefined },
    member,
  )
  if (judged.kind === 'not')
    return judged.reason.kind === 'absent'
      ? { kind: 'absent', absent: judged.reason.absent }
      : refused(reasonText(judged.reason))
  if (point?.kind === 'category') {
    const step = placed(point.place, 'directory' in member ? member.directory : dataAt(index))
    if (step.kind !== 'item' || !('data' in member) || point.alongside === undefined) return step
    try {
      return { ...step, also: point.alongside(member.key, member.data) }
    } catch (error) {
      return refused(reasonOf(error))
    }
  }
  if (point === undefined || !('module' in member))
    return dataStep(member, form, point?.kind === 'point' ? point.rules : undefined)
  const file = files.find(each => each.path === member.module)
  if (file === undefined) return refused(`the package has no file ${member.module}`)
  return { kind: 'code', pending: { member, file, form, rules: point.rules } }
}

const lockedStep = (lock: string): Step =>
  refused(
    `the key is locked by ${lock}: an entry of the deployment holds it and a tenant cannot replace it`,
  )

/** The code of a plugin is handed the ports alone: no context, no service, nothing of the host. */
const HOST = Object.freeze({ ports: Object.freeze({}) })

const nowOf = (ports: ServerInstallPorts): (() => string) =>
  ports.now ??
  (() =>
    /* wall-clock: observation-time -- when a guest call went wrong, by the clock of the host */ new Date().toISOString())

function guestContext(
  ports: ServerInstallPorts,
  member: Member,
  version: string,
  { name: plugin, members, needs, outbound }: Wanted,
  bind: GuestContext['bind'],
): GuestContext {
  const within = ports.within === undefined ? undefined : ports.within.bind(ports)
  const placed = (point: string) => placedAt(members, point)
  const reporting =
    ports.told === undefined
      ? undefined
      : reportingTo(
          { point: member.point, key: member.key, id: member.id ?? '' },
          version,
          nowOf(ports),
          ports.told,
        )
  return {
    key: member.key,
    plugin,
    bind,
    asks: { needs, ...(outbound !== undefined && { outbound }) },
    placed,
    ...(within !== undefined && { within }),
    ...(reporting !== undefined && { reporting }),
  }
}

function formedBy(
  { form, data }: Extract<Step, { kind: 'formed' }>,
  context: GuestContext,
): Readonly<{ item: unknown }> | string {
  try {
    return { item: form(data, context) }
  } catch (error) {
    return `the point refused the data: ${reasonOf(error)}`
  }
}

function guestWrapperOf(ports: ServerInstallPorts, member: ModuleMember, version: string) {
  const { told } = ports
  if (told === undefined)
    return (_at: readonly (string | number)[], _shape: FunctionShape, fn: GuestFn) => fn
  const spot = { point: member.point, key: member.key, id: member.id ?? '' }
  const now = nowOf(ports)
  return (at: readonly (string | number)[], fnShape: FunctionShape, fn: GuestFn) =>
    wrapGuest(
      { member: spot, version, now, record: told },
      at,
      answered => {
        const bad = misfit(fnShape.gives, answered)
        return bad === null ? null : misfitText(bad)
      },
      fn as (...args: never[]) => unknown,
    ) as GuestFn
}

async function madeBy(
  ports: ServerInstallPorts,
  pending: Pending,
  context: GuestContext,
): Promise<unknown> {
  const { member, file, form, rules } = pending
  const { within, bind } = context
  const traced = <T>(run: () => T): T => (within === undefined ? run() : within(run))
  const loaded = await traced(() => ports.load(file)).catch((error: unknown) => {
    throw new Error(`${file.path} could not be loaded: ${reasonOf(error)}`)
  })
  const made = (loaded as Readonly<Record<string, unknown>> | null)?.[member.export]
  if (typeof made !== 'function')
    throw new Error(`${file.path} exports no function named ${member.export}`)
  let given: unknown
  try {
    given = await traced(() => (made as (host: typeof HOST) => unknown)(HOST))
  } catch (error) {
    throw new Error(`${member.export} threw: ${reasonOf(error)}`)
  }
  if (form === undefined) {
    if (rules.item.shape !== undefined) {
      const read = guestItem(rules, given, guestWrapperOf(ports, member, file.digest))
      if ('failure' in read) throw new Error(misfitText(read.failure))
      return callerBound(read.ok, rules.caller, bind)
    }
    const made = genericItem(rules, given, member)
    if ('kind' in made) throw new Error(reasonText(made))
    return callerBound(made.item, rules.caller, bind)
  }
  try {
    return form(given, context)
  } catch (error) {
    throw new Error(`the point refused what ${member.export} made: ${reasonOf(error)}`)
  }
}

type Ready = Extract<Step, { kind: 'item' | 'formed' | 'code' }>
const isReady = (step: Step | undefined): step is Ready =>
  step !== undefined && step.kind !== 'absent' && step.kind !== 'refused' && step.kind !== 'aside'

async function madeOf(
  ports: ServerInstallPorts,
  step: Ready,
  context: GuestContext,
): Promise<Readonly<{ item: unknown }> | string> {
  if (step.kind === 'item') return step
  if (step.kind === 'formed') {
    const made = formedBy(step, context)
    if (typeof made === 'string') return made
    const fault = itemFault(step.rules, made.item)
    return fault === null ? made : `the point refused the data: ${fault}`
  }
  return madeBy(ports, step.pending, context).then(made => {
    const fault = itemFault(step.pending.rules, made)
    return fault === null ? { item: made } : fault
  }, reasonOf)
}

async function entriesOf(
  ports: ServerInstallPorts,
  step: Ready,
  member: Member,
  context: GuestContext,
  digest: string,
): Promise<readonly ServerEntry[] | string> {
  const made = await madeOf(ports, step, context)
  if (typeof made === 'string') return made
  let alongside: readonly Alongside[]
  try {
    alongside = step.kind === 'item' ? await (step.also ?? []) : []
  } catch (error) {
    return reasonOf(error)
  }
  return [
    {
      point: member.point,
      key: member.key,
      id: member.id ?? '',
      scope: ports.scope,
      rank: member.rank ?? 0,
      digest,
      item: made.item,
    },
    ...alongside.map(also => ({
      ...also,
      scope: ports.scope,
      rank: 0,
      digest: `${digest}#${also.point}`,
    })),
  ]
}

const uniqueOf = (lacks: readonly Absent[]): readonly Absent[] =>
  lacks.filter(
    (lack, index) =>
      lacks.findIndex(other => other.kind === lack.kind && other.name === lack.name) === index,
  )

function withOwnPoints(ports: ServerInstallPorts, members: readonly Member[]): ServerInstallPorts {
  const declared = declaredPoints(members)
  if (declared.size === 0) return ports
  return {
    ...ports,
    point: point => {
      const rules = declared.get(point)
      return ports.point(point) ?? (rules === undefined ? undefined : { kind: 'point', rules })
    },
  }
}

/** Puts what one plugin writes for the server, in the scope of the tenant that holds it: all of its required members, or none. */
export const SERVER_RUNTIME = [
  'A module member is loaded on the server when the plugin it belongs to is loaded, from the directory of',
  'the version this tenant holds, and only once its bytes match the digest the package lists.',
  'Its named export is called once with the ports the plugin named in needs; what it gives back is the item,',
  'judged against the rules of the point before it is put. A port that is not there answers unavailable, and',
  'the plugin that needs it is not loaded at all.',
  'It reaches the network only through the hosts its manifest lists under server.outbound, with the',
  'credentials a person sets for it there; it opens nothing else and reads no file of another plugin.',
  'A call that throws, answers the wrong shape or never answers leaves the point answering as its rules say,',
  'and the plugin is told; what it already put stays put until it is unloaded as a whole.',
].join(' ')

function optionalRefusal(
  ports: ServerInstallPorts,
  name: string,
  members: readonly Member[],
): string | undefined {
  const official = ports.official === undefined ? undefined : ports.official.bind(ports)
  for (const [index, member] of members.entries()) {
    const at = `server.members[${index}]`
    if (member.optional === true && member.point === CATALOG)
      return `${at} (${member.point}, ${member.key}): optional is for a point another plugin declares; this member declares a point`
    const fault = optionalFault(name, member, 'server', at, official)
    if (fault !== undefined) return fault
  }
  return undefined
}

export function serverInstall(
  ports: ServerInstallPorts,
): (wanted: Wanted, present?: readonly string[]) => Promise<Outcome> {
  return async (wanted, present) => {
    const { name, members, needs, files } = wanted
    const there = present === undefined ? undefined : pointsThere(present)
    const optional = optionalRefusal(ports, name, members)
    if (optional !== undefined) return failed(optional)
    const needed = ports.needs(needs)
    const places = members.map(member => `${member.point}\n${member.key}`)
    const mine = withOwnPoints(ports, members)
    const steps = members.map((member, index): Step => {
      const twice = places.indexOf(places[index] ?? '') !== index
      if (twice) return refused('another member of this plugin is at the same place')
      if (member.optional === true && there?.includes(member.point) === false) return ASIDE
      const lock = ports.lockedBy?.(member.point, member.key, member.id ?? '')
      return lock === undefined ? stepOf(mine, member, index, files) : lockedStep(lock)
    })
    const labelOf = (index: number): string =>
      `member ${index + 1} (${members[index]?.point} ${members[index]?.key})`
    const optionalAt = (index: number): boolean => members[index]?.optional === true
    const aside: Aside[] = []
    const setAside = (index: number, reason: string): void => {
      const member = members[index]
      if (member !== undefined)
        aside.push({ point: member.point, key: member.key, id: member.id ?? '', reason })
    }
    const broken = steps.findIndex((step, index) => step.kind === 'refused' && !optionalAt(index))
    const refusal = steps[broken]
    if (refusal?.kind === 'refused') return failed(`${labelOf(broken)}: ${refusal.reason}`)
    for (const [index, step] of steps.entries())
      if (step.kind === 'refused') setAside(index, step.reason)
    const lacks = [
      ...(needed.kind === 'missing'
        ? needed.names.map(name => ({ kind: 'port' as const, name }))
        : []),
      ...steps.flatMap((step, index) =>
        step.kind === 'absent' && members[index]?.optional !== true ? [step.absent] : [],
      ),
    ]
    if (lacks.length > 0 || needed.kind === 'missing')
      return { kind: 'waiting', lacks: uniqueOf(lacks) }
    const entries: ServerEntry[] = []
    for (const [index, member] of members.entries()) {
      const label = labelOf(index)
      const step = steps[index]
      if (!isReady(step)) continue
      const digest = memberDigest(member, files)
      const context = guestContext(ports, member, digest, wanted, needed.bind)
      const placed = await entriesOf(ports, step, member, context, digest)
      if (typeof placed === 'string') {
        if (!optionalAt(index)) return failed(`${label}: ${placed}`)
        setAside(index, placed)
        continue
      }
      entries.push(...placed)
    }
    const kept = aside.length === 0 ? {} : { aside }
    if (entries.length === 0) return { kind: 'installed', remove: () => undefined, ...kept }
    try {
      return { kind: 'installed', remove: await ports.put(entries), ...kept }
    } catch (error) {
      return failed(`the registry refused it: ${reasonOf(error)}`)
    }
  }
}
