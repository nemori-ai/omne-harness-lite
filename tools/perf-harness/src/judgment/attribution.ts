import type { Blocked } from './growth.ts'

export type ProfileNode = Readonly<{
  id: number
  callFrame: Readonly<{ functionName: string; url: string }>
  children?: readonly number[]
}>

export type CpuProfile = Readonly<{
  nodes: readonly ProfileNode[]
  startTime: number
  endTime: number
  samples: readonly number[]
  timeDeltas: readonly number[]
}>

export type ProfiledRun = Readonly<{
  root: string
  startedMs: number
  marks: readonly number[]
  threads: readonly Readonly<{ name: string; profile: CpuProfile }>[]
}>

export type Share = Readonly<{ early: number; late: number }>
export type Span = Readonly<{ from: number; to: number }>

export type ThreadAttribution = Readonly<{
  name: string
  busy: Share
  owners: readonly (Share & Readonly<{ owner: string }>)[]
  functions: readonly (Share & Readonly<{ name: string }>)[]
}>

export type Attributed = Readonly<{
  state: 'attributed'
  early: Span
  late: Span
  floor: number
  threads: readonly ThreadAttribution[]
  uncovered: readonly string[]
}>

export const ATTRIBUTION = { minWidth: 3, widthShare: 10, floor: 0.02, functions: 30 } as const

const MIN_UNITS = Math.floor(ATTRIBUTION.minWidth / 2) + 2 * ATTRIBUTION.minWidth
const IDLE = '(idle)'
const APART = new Set(['(garbage collector)', '(program)'])
const UNPLACED = '(runtime)'

type Window = Readonly<{ from: number; to: number }>
type Sides = [early: number, late: number]

const pathOf = (url: string): string => (url.startsWith('file://') ? url.slice(7) : url)

function dependencyOf(path: string): string | null {
  const at = path.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const [first = '', second = ''] = path.slice(at + '/node_modules/'.length).split('/')
  return `node_modules/${first.startsWith('@') ? `${first}/${second}` : first}`
}

const ofRuntime = (url: string): boolean => url === '' || url.startsWith('node:')

function ownerOfFile(url: string, root: string): string {
  const path = pathOf(url)
  const dependency = dependencyOf(path)
  if (dependency !== null) return dependency
  if (!path.startsWith(`${root}/`)) return '(elsewhere)'
  const inside = path.slice(root.length + 1)
  const built = /\/(?:dist|src)\//.exec(inside)
  if (built !== null) return inside.slice(0, built.index)
  const folder = inside.lastIndexOf('/')
  return folder < 0 ? inside : inside.slice(0, folder)
}

function fileOf(url: string, root: string): string {
  if (url === '') return '(native)'
  const path = pathOf(url)
  const at = path.lastIndexOf('/node_modules/')
  if (at >= 0) return path.slice(at + 1)
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
}

type Tree = Readonly<{
  idle: (id: number) => boolean
  ownerOf: (id: number) => string
  namesOf: (id: number) => readonly string[]
}>

function treeOf(profile: CpuProfile, root: string): Tree {
  const byId = new Map(profile.nodes.map(node => [node.id, node]))
  const parent = new Map<number, number>()
  for (const node of profile.nodes)
    for (const child of node.children ?? []) parent.set(child, node.id)
  const owners = new Map<number, string>()
  const names = new Map<number, readonly string[]>()
  const ownerOf = (id: number): string => {
    const known = owners.get(id)
    if (known !== undefined) return known
    const frame = byId.get(id)?.callFrame
    const above = parent.get(id)
    let owner = UNPLACED
    if (frame !== undefined && !ofRuntime(frame.url)) owner = ownerOfFile(frame.url, root)
    else if (frame?.url === '' && APART.has(frame.functionName)) owner = frame.functionName
    else if (above !== undefined) owner = ownerOf(above)
    if (owner === UNPLACED && frame?.url.startsWith('node:') === true) owner = 'node'
    owners.set(id, owner)
    return owner
  }
  const namesOf = (id: number): readonly string[] => {
    const known = names.get(id)
    if (known !== undefined) return known
    const frame = byId.get(id)?.callFrame
    const above = parent.get(id)
    const before = above === undefined ? [] : namesOf(above)
    const name =
      frame === undefined || above === undefined
        ? null
        : `${frame.functionName === '' ? '(anonymous)' : frame.functionName}@${fileOf(frame.url, root)}`
    const all = name === null || before.includes(name) ? before : [...before, name]
    names.set(id, all)
    return all
  }
  return {
    idle: id => {
      const frame = byId.get(id)?.callFrame
      return frame?.functionName === IDLE && frame.url === ''
    },
    ownerOf,
    namesOf,
  }
}

const add = (into: Map<string, Sides>, key: string, side: 0 | 1, micros: number): void => {
  const sides = into.get(key) ?? [0, 0]
  sides[side] += micros
  into.set(key, sides)
}

function threadOf(
  name: string,
  profile: CpuProfile,
  root: string,
  windows: readonly [Window, Window],
  width: number,
  floor: number,
): ThreadAttribution {
  const tree = treeOf(profile, root)
  const busy: Sides = [0, 0]
  const owners = new Map<string, Sides>()
  const functions = new Map<string, Sides>()
  let at = profile.startTime
  profile.samples.forEach((id, index) => {
    at += profile.timeDeltas[index] ?? 0
    const next = profile.timeDeltas[index + 1]
    const took = Math.max(0, next === undefined ? profile.endTime - at : next)
    const side = windows.findIndex(window => at >= window.from && at < window.to)
    if ((side !== 0 && side !== 1) || tree.idle(id)) return
    busy[side] += took
    add(owners, tree.ownerOf(id), side, took)
    for (const one of tree.namesOf(id)) add(functions, one, side, took)
  })
  const each = (micros: number): number => micros / width / 1000
  const shareOf = (sides: Sides): Share => ({ early: each(sides[0]), late: each(sides[1]) })
  const more = (share: Share): number => share.late - share.early
  const ranked = <T extends Share>(rows: readonly T[], key: (row: T) => string): T[] =>
    [...rows].sort((left, right) => more(right) - more(left) || (key(left) < key(right) ? -1 : 1))
  const whole = shareOf(busy)
  const least = Math.max(0, more(whole)) * floor
  return {
    name,
    busy: whole,
    owners: ranked(
      [...owners].map(([owner, sides]) => ({ owner, ...shareOf(sides) })),
      row => row.owner,
    ),
    functions: ranked(
      [...functions]
        .map(([one, sides]) => ({ name: one, ...shareOf(sides) }))
        .filter(row => more(row) > 0 && more(row) >= least),
      row => row.name,
    ).slice(0, ATTRIBUTION.functions),
  }
}

export function attribute(
  run: ProfiledRun,
  options: Readonly<{ floor?: number }> = {},
): Attributed | Blocked {
  const floor = options.floor ?? ATTRIBUTION.floor
  if (!Number.isFinite(floor) || floor < 0 || floor > 1)
    throw new Error('floor must be a share between 0 and 1')
  const units = run.marks.length - 1
  if (units < MIN_UNITS)
    return {
      state: 'blocked',
      reason: `requires at least ${String(MIN_UNITS)} units, got ${String(Math.max(units, 0))}`,
    }
  if (
    run.marks.some(
      (mark, index) => !Number.isFinite(mark) || mark <= (run.marks[index - 1] ?? -Infinity),
    )
  )
    return { state: 'blocked', reason: 'the marks of the units do not rise' }
  const width = Math.max(ATTRIBUTION.minWidth, Math.floor(units / ATTRIBUTION.widthShare))
  const skip = Math.floor(width / 2)
  const origin = Math.min(...run.threads.map(thread => thread.profile.startTime))
  const instant = (unit: number): number =>
    ((run.marks[unit] ?? NaN) - run.startedMs) * 1000 + origin
  const windows = [
    { from: instant(skip), to: instant(skip + width) },
    { from: instant(units - width), to: instant(units) },
  ] as const
  const reaches = (profile: CpuProfile): boolean =>
    profile.startTime <= windows[0].from && profile.endTime >= windows[1].to
  const covered = run.threads.filter(thread => reaches(thread.profile))
  if (covered.length === 0) return { state: 'blocked', reason: 'no profile reaches both windows' }
  return {
    state: 'attributed',
    early: { from: skip + 1, to: skip + width },
    late: { from: units - width + 1, to: units },
    floor,
    threads: covered.map(thread =>
      threadOf(thread.name, thread.profile, run.root, windows, width, floor),
    ),
    uncovered: run.threads.filter(thread => !reaches(thread.profile)).map(thread => thread.name),
  }
}

const SHOWN = 0.01

function shownOwners(thread: ThreadAttribution, floor: number): ThreadAttribution['owners'] {
  const grown = Math.abs(thread.busy.late - thread.busy.early) * floor
  const large = thread.busy.late * SHOWN
  const shown = thread.owners.filter(
    owner =>
      Math.max(owner.early, owner.late) >= large ||
      (grown > 0 && Math.abs(owner.late - owner.early) >= grown),
  )
  const rest = thread.owners.filter(owner => !shown.includes(owner))
  if (rest.length === 0) return shown
  const sum = (side: keyof Share): number => rest.reduce((total, owner) => total + owner[side], 0)
  const name = `(${String(rest.length)} ${rest.length === 1 ? 'other' : 'others'})`
  return [...shown, { owner: name, early: sum('early'), late: sum('late') }]
}

export function attributionReport(attributed: Attributed): string {
  const ms = (value: number): string => value.toFixed(1)
  const span = (one: Span): string => `units ${String(one.from)}-${String(one.to)}`
  const row = (name: string, share: Share, whole: Share | null): string => {
    const more = share.late - share.early
    const grown = whole === null ? null : whole.late - whole.early
    const part =
      grown === null ? '' : ` ${grown > 0 ? `${((more / grown) * 100).toFixed(1)}%` : '-'} |`
    return `| ${name} | ${ms(share.early)} | ${ms(share.late)} | ${ms(more)} |${part}`
  }
  const lines = [
    '## Where the processor time grows',
    '',
    `Milliseconds of one unit, ${span(attributed.early)} against ${span(attributed.late)}. The owner of a sample is the nearest frame of its stack with a file of its own, not one of the runtime: the owners of a thread add up to its busy time. A function counts all it calls, so functions overlap. A thread that takes less than ${(attributed.floor * 100).toFixed(0)}% of the growth is not broken down.`,
    '',
    '| thread | early | late | more |',
    '| --- | --- | --- | --- |',
    ...attributed.threads.map(thread => row(thread.name, thread.busy, null)),
  ]
  const grown = attributed.threads.reduce(
    (total, thread) => total + Math.max(0, thread.busy.late - thread.busy.early),
    0,
  )
  for (const thread of attributed.threads) {
    if (thread.busy.late - thread.busy.early < grown * attributed.floor) continue
    lines.push(
      '',
      `### ${thread.name}`,
      '',
      '| owner | early | late | more | share of the growth |',
      '| --- | --- | --- | --- | --- |',
      ...shownOwners(thread, attributed.floor).map(owner => row(owner.owner, owner, thread.busy)),
      '',
      `| function, with all it calls (${(attributed.floor * 100).toFixed(0)}% of the growth and above) | early | late | more | share of the growth |`,
      '| --- | --- | --- | --- | --- |',
      ...thread.functions.map(one => row(one.name, one, thread.busy)),
    )
  }
  if (attributed.uncovered.length > 0)
    lines.push(
      '',
      `Threads whose profile does not reach both windows: ${attributed.uncovered.join(', ')}.`,
    )
  return lines.join('\n')
}
