import {
  fiberOf,
  genericItem,
  insidePackage,
  itemFault,
  judgeMember,
  pluginOfFiber,
  reasonText,
  type Absent,
  type Listed,
  type Member,
  type ModuleMember,
  type HandedEntry,
  type Outcome,
  type PointRules,
} from '@omne-harness/plugin-protocol'
import {
  LENT_ENTRIES,
  needProtocol,
  needStanding,
  byPersonOf,
  protocolClientOf,
  type Changes,
  type NeedStanding,
  type ProtocolNeed,
  type ClientGuestForm,
  type ClientHandedPiece,
  type ClientPort,
  type Described,
  type Hosted,
  type ScopeSource,
  type Toast,
} from '@omne-harness/shell-contract'
import type { Rejection } from '@omne-harness/public-contract'
import { misfit, misfitText, type Shape } from '@omne-harness/shape'
import { recording } from './refusals.ts'

/** How the application loads the code of a plugin, and what it hands that code beside the shell. `load` rejects for a file that is not there or cannot run, and waits on for one that cannot be read now; `patience` runs what it is given once that has been long enough. */
export type Code = Readonly<{
  load: (name: string, version: string, path: string) => Promise<unknown>
  patience?: (run: () => void) => () => void
  given: Readonly<Record<string, unknown>>
  entries?: readonly HandedEntry[]
  files?: (name: string, version: string) => string
}>

type Scope = readonly string[]

export type InstallShell = Readonly<{
  described(): Described
  carries?(point: string): boolean | undefined
  guestForm(point: string): ClientGuestForm | undefined
  lentPort(name: string): ClientPort | undefined
  lentPortNames(): readonly string[]
  handedPieces?(): readonly Readonly<{ name: string; piece: ClientHandedPiece }>[]
  changesFor(asker: Scope): Changes
  host(
    name: string,
    apply: (inside: InstallShell) => void,
    scope?: Scope,
    after?: Hosted,
  ): Promise<Hosted>
  putItem(
    spot: Readonly<{ point: string; key: string; id?: string; rank?: number }>,
    item: object,
    scope?: Scope,
    code?: boolean,
  ): () => unknown
  navigate(page: string, subject?: string): void
  toast(toast: Toast): void
  scope: Pick<ScopeSource, 'get' | 'subscribe'>
  registry: Parameters<typeof protocolClientOf>[0]
}>

type Put = (shell: InstallShell) => void
type Fault = Readonly<{ reason: string; absent?: Absent }>

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const protocolNeeds = (needs: readonly string[]): ReadonlyMap<string, ProtocolNeed> =>
  new Map(
    needs.flatMap(need => {
      const key = PROTOCOL.exec(need)
      return key === null ? [] : [[need, needProtocol({ name: key[1]!, major: Number(key[2]) })]]
    }),
  )

/** What the code of a plugin may do with the shell: nothing that puts. Putting stays with the loader. */
const guestOf = (shell: InstallShell, needs: readonly string[] = []): object => {
  const protocols = protocolNeeds(needs)
  return Object.freeze({
    navigate: (page: string, subject?: string) => shell.navigate(page, subject),
    toast: (toast: Toast) => shell.toast(toast),
    standing: (need: string): NeedStanding | undefined => {
      const protocol = protocols.get(need)
      return protocol === undefined ? undefined : needStanding(shell.registry(), protocol)
    },
    scope: Object.freeze({
      get: () => shell.scope.get(),
      subscribe: (listener: (scope: string | undefined) => void) => shell.scope.subscribe(listener),
    }),
  })
}

type Pending = Readonly<{
  member: ModuleMember
  code: Code
  rules: PointRules
  ports: object
  form?: ClientGuestForm
}>

type Step =
  | Readonly<{ kind: 'put'; put: Put }>
  | Readonly<{ kind: 'code'; pending: Pending }>
  | Readonly<{ kind: 'fault'; fault: Fault }>

const refused = (reason: string): Step => ({ kind: 'fault', fault: { reason } })

type Asked = Readonly<{
  shell: InstallShell
  points: ReadonlyMap<string, PointRules & Readonly<{ arity: string; resolve: string }>>
  skin: boolean
  scope: Scope
  code: Code | undefined
  files: string | undefined
  ports: object
}>

const spotOf = ({ point, key, id, rank }: Member) => ({
  point,
  key,
  ...(id !== undefined && { id }),
  ...(rank !== undefined && { rank }),
})

/** One member before anything of the plugin is loaded: how to put it, the code still to load, or why it cannot be put. */
const SKIN_ONLY =
  'a skin puts only on a point that holds one item for a key, where the most specific counts'

function stepOf({ shell, points, scope, code, files, skin, ports }: Asked, member: Member): Step {
  if ('directory' in member) return refused('this side takes no directory')
  const rules = points.get(member.point)
  if (
    skin &&
    rules !== undefined &&
    !(rules.arity === 'keyed-one' && rules.resolve === 'most-specific')
  )
    return refused(SKIN_ONLY)
  const form = rules === undefined ? undefined : shell.guestForm(member.point)
  const target =
    rules === undefined
      ? ({ kind: 'absent' } as const)
      : ({ kind: 'point', rules, form: form !== undefined } as const)
  const judged = judgeMember(target, member)
  if (judged.kind === 'not') {
    const { reason } = judged
    const absent = reason.kind === 'absent' ? { absent: reason.absent } : {}
    return { kind: 'fault', fault: { reason: reasonText(reason), ...absent } }
  }
  if (rules === undefined || judged.kind === 'held') return refused('this side holds no category')
  if (judged.kind === 'code')
    return code === undefined || !('module' in member)
      ? refused('this application loads no code')
      : {
          kind: 'code',
          pending: { member, code, rules, ports, ...(form !== undefined && { form }) },
        }
  const data = 'data' in member ? member.data : undefined
  const unfit = form === undefined ? null : misfit(form.takes as Shape, data)
  if (unfit !== null) return refused(misfitText(unfit))
  try {
    const item =
      form === undefined
        ? data
        : form.form(data, { key: member.key, ...(files !== undefined && { files }) })
    if (typeof item !== 'object' || item === null) return refused('the item is not an object')
    const fault = itemFault(rules, item)
    if (fault !== null) return refused(fault)
    return { kind: 'put', put: shell => void shell.putItem(spotOf(member), item, scope) }
  } catch (error) {
    return refused(reasonOf(error))
  }
}

const filesAt = (place: string): object =>
  Object.freeze({
    url: (path: string): string | undefined =>
      insidePackage(path) ? `${place}${path}` : undefined,
  })

const TITLED = ['label', 'title'] as const

function withMemberTitle(rules: PointRules, member: Member, given: unknown): unknown {
  const shape = rules.item.shape
  const field = shape?.kind === 'object' && TITLED.find(name => name in shape.fields)
  if (!field || typeof member.title !== 'string' || member.title === '') return given
  if (typeof given !== 'object' || given === null) return given
  const current = (given as Readonly<Record<string, unknown>>)[field]
  return typeof current === 'string' && current !== '' ? given : { ...given, [field]: member.title }
}

/** Loads the file of a member of code and takes its export: how to put its drawing, or why it cannot be. */
async function drawingOf(listed: Listed, pending: Pending, scope: Scope): Promise<Put | string> {
  const { code, member, rules, form, ports } = pending
  const { module: path, export: name } = member
  const loaded = await code
    .load(listed.name, listed.version, path)
    .then(file => ({ file }))
    .catch((error: unknown) => `${path} could not be loaded: ${reasonOf(error)}`)
  if (typeof loaded === 'string') return loaded
  const made = (loaded.file as Readonly<Record<string, unknown>> | null)?.[name]
  if (typeof made !== 'function') return `${path} exports no function named ${name}`
  return shell => {
    const files = code.files?.(listed.name, listed.version)
    const given = called(name, () => made(handedTo(code, shell, files, ports)))
    const source =
      files === undefined ? undefined : { module: `${files}${path}`, export: name, files }
    const item =
      form === undefined
        ? genericItem(rules, withMemberTitle(rules, member, given), member)
        : { item: form.form(given, { key: member.key }) }
    if ('kind' in item) throw new Error(reasonText(item))
    const fault = itemFault(rules, item.item)
    if (fault !== null) throw new Error(fault)
    const titled = withMemberTitle(rules, member, item.item)
    shell.putItem(
      spotOf(member),
      { ...(titled as object), ...(source !== undefined && { source }) },
      scope,
      true,
    )
  }
}

const RESERVED_HANDED = new Set(['files', 'ui'])

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const validSubName = (sub: string): boolean => sub.length > 0 && !sub.includes('.')

function acceptedPieceName(name: string, hasUi: boolean): boolean {
  if (name.startsWith('ui.')) return hasUi && validSubName(name.slice(3))
  return validSubName(name) && !RESERVED_HANDED.has(name)
}

function resolvedHandedPieces(
  code: Code,
  shell: Pick<InstallShell, 'handedPieces'> | undefined,
): Readonly<{
  topExtra: Readonly<Record<string, unknown>>
  mergedUi: unknown
  dynamicEntries: readonly HandedEntry[]
}> {
  const baseUi = code.given['ui']
  const hasUi = isPlainObject(baseUi)
  const uiExtra: Record<string, unknown> = {}
  const topExtra: Record<string, unknown> = {}
  const dynamicEntries: HandedEntry[] = []
  for (const { name, piece } of shell?.handedPieces?.() ?? []) {
    if (!acceptedPieceName(name, hasUi)) continue
    dynamicEntries.push({ name, kind: piece.kind, says: piece.says })
    if (name.startsWith('ui.')) uiExtra[name.slice(3)] = piece.value
    else topExtra[name] = piece.value
  }
  const mergedUi =
    hasUi && Object.keys(uiExtra).length > 0 ? Object.freeze({ ...baseUi, ...uiExtra }) : baseUi
  return { topExtra, mergedUi, dynamicEntries }
}

/** What the code of a plugin is called with: what the application gives, the shell a guest may use, and its files. */
function handedTo(
  code: Code,
  shell: InstallShell,
  files: string | undefined,
  ports: object,
): object {
  const { topExtra, mergedUi } = resolvedHandedPieces(code, shell)
  return Object.freeze({
    ...code.given,
    ...topExtra,
    ...(mergedUi !== undefined && { ui: mergedUi }),
    shell: guestOf(shell, Object.keys(ports)),
    ports,
    ...(files !== undefined && { files: filesAt(files) }),
  })
}

const PROTOCOL = /^([^/]+)\/v([1-9][0-9]*)$/u

export type NoteRefused = (target: string, rejection: Rejection) => void

type Made = Readonly<{ ports: object; unmake: () => void }>

const unmaking = (ended: readonly (() => void)[]) => (): void => {
  for (const end of ended)
    try {
      end()
    } catch {
      continue
    }
}

function portsOf(shell: InstallShell, needs: readonly string[], note: NoteRefused): Made | string {
  const ports: Record<string, unknown> = {}
  const ended: (() => void)[] = []
  const lacking = (reason: string): string => {
    unmaking(ended)()
    return reason
  }
  for (const need of needs) {
    const key = PROTOCOL.exec(need)
    if (key !== null) {
      const protocol = needProtocol({ name: key[1]!, major: Number(key[2]) })
      ports[need] = recording(
        protocolClientOf(() => shell.registry(), protocol),
        need,
        note,
        () => byPersonOf(shell.registry(), protocol),
      )
      continue
    }
    const port = shell.lentPort(need)
    if (port === undefined) {
      const lends = shell.lentPortNames()
      return lacking(
        `needs ${need}: this side lends no port of that name; it lends ${lends.length === 0 ? 'none' : lends.join(', ')}`,
      )
    }
    try {
      const made = port.make()
      ports[need] = made
      if (port.unmake !== undefined) ended.push(() => port.unmake?.(made))
    } catch (error) {
      return lacking(`needs ${need}: make threw: ${reasonOf(error)}`)
    }
  }
  return { ports: Object.freeze(ports), unmake: unmaking(ended) }
}

export function runtimeText(code: Code | undefined): string {
  if (code === undefined)
    return 'this tree runs no code of a plugin: data members alone are put here.'
  return [
    'A module member is loaded as an ES module in the page, once, when the plugin it belongs to is loaded,',
    'and its named export is called once with one object: the names show gives for each of them.',
    'What it gives back is the item, judged against the rules of the point before it is put.',
    'It is not isolated from the page: it runs with the same rights as the application, so it may reach only',
    'what it is handed and what its own files hold. It gets no network of its own; a server side does.',
    'A package carries .js, .css, .json, .wasm and images (.png, .jpg, .webp, .avif, .svg); no file of',
    'another kind is carried. It is held to no most: not in the number of its files, nor in the size of one.',
    'Drawing throws, or an event handler throws: that one place falls back to what was shipped and the',
    'plugin is told; nothing else of the interface stops.',
  ].join(' ')
}

export function handedEntries(
  code: Code | undefined,
  shell?: Pick<InstallShell, 'handedPieces'>,
): readonly HandedEntry[] {
  if (code === undefined) return []
  const { dynamicEntries } = resolvedHandedPieces(code, shell)
  const all = [...(code.entries ?? []), ...dynamicEntries, ...LENT_ENTRIES]
  const byName = new Map(all.map(entry => [entry.name, entry] as const))
  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name))
}

export function handedNames(code: Code | undefined, shell: InstallShell): readonly string[] {
  if (code === undefined) return []
  const handed = handedTo(code, shell, code.files === undefined ? undefined : '/', {})
  return Object.entries(handed).flatMap(([name, value]) => [
    name,
    ...(typeof value === 'object' && value !== null
      ? Object.keys(value)
          .sort()
          .map(inner => `${name}.${inner}`)
      : []),
  ])
}

function called(name: string, call: () => unknown): unknown {
  try {
    return call()
  } catch (error) {
    throw new Error(`${name} threw: ${reasonOf(error)}`)
  }
}

const failed = (reason: string): Outcome => ({ kind: 'failed', reason })

type Labelled = Readonly<{ label: string; fault: Fault }>

function outcomeOf(faults: readonly Labelled[]): Outcome {
  const lasting = faults.find(({ fault }) => fault.absent === undefined)
  if (lasting !== undefined) return failed(`${lasting.label}: ${lasting.fault.reason}`)
  const lacks: Absent[] = []
  for (const { fault } of faults) {
    const { absent } = fault
    if (absent === undefined) continue
    if (!lacks.some(lack => lack.kind === absent.kind && lack.name === absent.name))
      lacks.push(absent)
  }
  return { kind: 'waiting', lacks }
}

type Ready = Readonly<{ label: string; step: Exclude<Step, { kind: 'fault' }> }>

const carried = (shell: Pick<InstallShell, 'carries'>, member: Member): boolean =>
  shell.carries?.(member.point) !== false

export function elsewhereOf(
  shell: Pick<InstallShell, 'carries'>,
  members: readonly Member[],
): readonly Readonly<{ point: string; key: string; id?: string }>[] {
  return members
    .filter(member => !carried(shell, member))
    .map(({ point, key, id }) => ({
      point,
      key,
      ...(id ? { id } : {}),
    }))
}

function stepsOf(
  shell: InstallShell,
  { name, version, members, kind }: Listed,
  scope: Scope,
  ports: object,
  code?: Code,
): readonly Ready[] | Outcome {
  const points = new Map(
    shell
      .described()
      .points.map(
        point =>
          [
            point.name,
            point.contract as unknown as PointRules & Readonly<{ arity: string; resolve: string }>,
          ] as const,
      ),
  )
  const files = code?.files?.(name, version)
  const asked: Asked = { shell, points, scope, code, files, ports, skin: kind === 'skin' }
  const places = new Set<string>()
  const ready: Ready[] = []
  const faults: Labelled[] = []
  for (const [index, member] of members.entries()) {
    if (!carried(shell, member)) continue
    const label = `member ${index + 1} (${member.point} ${member.key})`
    const { point, key, id } = member
    const arity = points.get(point)?.arity
    const list = arity === 'keyed-list' || arity === 'list'
    const place = JSON.stringify(list ? [point, key, id] : [point, key])
    const twice = places.has(place)
    places.add(place)
    const step = twice
      ? refused('another member of this plugin is at the same place')
      : stepOf(asked, member)
    if (step.kind === 'fault') faults.push({ label, fault: step.fault })
    else ready.push({ label, step })
  }
  return faults.length === 0 ? ready : outcomeOf(faults)
}

type Loaded = Readonly<{ label: string; put: Put }>

const PATIENCE_MS = 10_000
const whileOlderIsUp = (): (() => void) => () => undefined
const tenSeconds = (run: () => void): (() => void) => {
  const timer = setTimeout(run, PATIENCE_MS)
  return () => clearTimeout(timer)
}

async function loadedOf(
  listed: Listed,
  steps: readonly Ready[],
  scope: Scope,
  patience: Code['patience'] = tenSeconds,
): Promise<readonly Loaded[] | Outcome> {
  const awaited = new Set<string>()
  const drawn = async (label: string, pending: Pending): Promise<Put> => {
    awaited.add(pending.member.module)
    const drawing = await drawingOf(listed, pending, scope)
    awaited.delete(pending.member.module)
    if (typeof drawing === 'string') throw new Error(`${label}: ${drawing}`)
    return drawing
  }
  const all = Promise.all(
    steps.map(async ({ label, step }) => ({
      label,
      put: step.kind === 'put' ? step.put : await drawn(label, step.pending),
    })),
  )
  let callOff = (): void => undefined
  const late = new Promise<undefined>(resolve => {
    if (awaited.size > 0) callOff = patience(() => resolve(undefined))
  })
  const loaded = await Promise.race([all, late]).catch((error: unknown) => failed(reasonOf(error)))
  callOff()
  if (loaded === undefined) {
    const lacks = [...awaited].map(name => ({ kind: 'file', name }) as const)
    return { kind: 'waiting', lacks, until: all }
  }
  return loaded
}

function putAll(inside: InstallShell, ready: readonly Loaded[]): void {
  for (const { label, put: one } of ready) {
    try {
      one(inside)
    } catch (error) {
      throw new Error(`${label}: ${reasonOf(error)}`)
    }
  }
}

const spotText = (...parts: readonly string[]): string =>
  parts.filter(part => part !== '').join(' ')

function refusedOf(changes: Changes, by: string): Outcome | undefined {
  const mine = changes.refused.filter(each => each.by === by)
  if (mine.length === 0) return undefined
  return outcomeOf(
    mine.map(({ point, key, reason, absent }) => ({
      label: spotText(point, key),
      fault:
        absent === undefined ? { reason } : { reason, absent: { kind: 'reference', name: absent } },
    })),
  )
}

const lockedOf = (hosted: Hosted): Outcome | undefined => {
  const locked = hosted.effects().filter(effect => effect.state === 'locked')
  if (locked.length === 0) return undefined
  return outcomeOf(
    locked.map(({ entry, detail }) => ({
      label: spotText(entry.point, entry.key, entry.id),
      fault: { reason: `locked by ${detail}: the app keeps its own item here` },
    })),
  )
}

export type Serving = Readonly<{
  now(): Hosted | undefined
  took(hosted: Hosted): void
  left(hosted: Hosted): void
}>

const NOT_SERVING: Serving = { now: () => undefined, took: () => undefined, left: () => undefined }

/** Puts the members of one plugin in a scope of its own, in the scope it is to count in: all of them, or none. */
export async function installOn(
  shell: InstallShell,
  listed: Listed,
  scope: Scope,
  code?: Code,
  note: NoteRefused = () => undefined,
  serving: Serving = NOT_SERVING,
): Promise<Outcome> {
  if (listed.fault !== undefined) return failed(listed.fault)
  const made = portsOf(shell, listed.needs ?? [], note)
  if (typeof made === 'string') return failed(made)
  const outcome = await installedWith(shell, listed, scope, made, code, serving)
  if (outcome.kind !== 'installed') made.unmake()
  return outcome
}

async function installedWith(
  shell: InstallShell,
  listed: Listed,
  scope: Scope,
  made: Made,
  code: Code | undefined,
  serving: Serving,
): Promise<Outcome> {
  const steps = stepsOf(shell, listed, scope, made.ports, code)
  if (!Array.isArray(steps)) return steps as Outcome
  const ready = await loadedOf(
    listed,
    steps,
    scope,
    serving.now() === undefined ? code?.patience : whileOlderIsUp,
  )
  if ('kind' in ready) return ready
  const hosted = await shell
    .host(fiberOf(listed.name), inside => putAll(inside, ready), scope, serving.now())
    .catch((error: unknown) => reasonOf(error))
  if (typeof hosted === 'string') return failed(hosted)
  serving.took(hosted)
  const remove = async (): Promise<void> => {
    serving.left(hosted)
    await hosted.dispose().finally(made.unmake)
  }
  const refusal = refusedOf(shell.changesFor(scope), hosted.by) ?? lockedOf(hosted)
  if (refusal === undefined) return { kind: 'installed', remove }
  serving.left(hosted)
  await hosted.dispose()
  return refusal
}

export function lostOf(
  shell: Pick<InstallShell, 'described' | 'changesFor' | 'carries'>,
  name: string,
  members: readonly Member[],
  scope: Scope,
): readonly Absent[] {
  const points = new Set(shell.described().points.map(point => point.name))
  const lacks: Absent[] = []
  const add = (absent: Absent): void => {
    if (!lacks.some(lack => lack.kind === absent.kind && lack.name === absent.name))
      lacks.push(absent)
  }
  for (const member of members)
    if (carried(shell, member) && !points.has(member.point))
      add({ kind: 'point', name: member.point })
  for (const { by, absent } of shell.changesFor(scope).refused)
    if (absent !== undefined && pluginOfFiber(by) === name) add({ kind: 'reference', name: absent })
  return lacks
}

export function presentIn(described: Described, lacks: readonly Absent[]): boolean {
  return lacks.every(({ kind, name }) =>
    kind === 'file'
      ? false
      : kind === 'reference'
        ? described.parts.some(part => part.name === name)
        : described.points.some(point => point.name === name),
  )
}
