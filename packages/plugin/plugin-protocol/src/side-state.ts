/** What a waiting plugin lacks on one side: a port, a point, or a reference a point needs, by its name, or a file of its own that has not come yet, by its path. */
export type Absent = Readonly<{ kind: 'port' | 'point' | 'reference' | 'file'; name: string }>

/** What a waiting plugin lacks, in words: each one by its kind and its name. */
export const lacksText = (lacks: readonly Absent[]): string =>
  lacks.map(each => `${each.kind} ${each.name}`).join(', ')

export type Aside = Readonly<{ point: string; key: string; id: string; reason: string }>

/** One plugin on one side, in a generation: a version and the optional points there (`present`). `over` is the older one still live while the new one loads. */
export type SideState =
  | Readonly<{ kind: 'unwanted' }>
  | Readonly<{
      kind: 'loading'
      version: string
      next: 'keep' | 'unload' | Readonly<{ load: string; present?: readonly string[] }>
      present?: readonly string[]
      over?: string
      overPresent?: readonly string[]
      overAside?: readonly Aside[]
    }>
  | Readonly<{
      kind: 'loaded'
      version: string
      present?: readonly string[]
      aside?: readonly Aside[]
    }>
  | Readonly<{ kind: 'failed'; version: string; reason: string; present?: readonly string[] }>
  | Readonly<{
      kind: 'waiting'
      version: string
      lacks: readonly Absent[]
      present?: readonly string[]
    }>
  | Readonly<{ kind: 'held'; version: string; reason?: string }>

export type SideEvent =
  | Readonly<{ kind: 'listed'; version: string; present?: readonly string[] }>
  | Readonly<{ kind: 'unlisted' }>
  | Readonly<{ kind: 'restarted' }>
  | Readonly<{ kind: 'renewed' }>
  | Readonly<{ kind: 'done'; aside?: readonly Aside[] }>
  | Readonly<{ kind: 'broke'; reason: string }>
  | Readonly<{ kind: 'lacking'; lacks: readonly Absent[] }>
  | Readonly<{ kind: 'appeared' }>
  | Readonly<{ kind: 'lost'; lacks: readonly Absent[] }>
  | Readonly<{ kind: 'held' }>
  | Readonly<{ kind: 'stopped'; version: string; reason: string }>

export type SideEffect =
  | Readonly<{ kind: 'load'; version: string; present?: readonly string[] }>
  | Readonly<{ kind: 'unload'; version: string; present?: readonly string[] }>

export type SideStep = Readonly<{ state: SideState; effects: readonly SideEffect[] }>

type Loading = Extract<SideState, { kind: 'loading' }>
type Present = readonly string[] | undefined

export const UNWANTED: SideState = Object.freeze({ kind: 'unwanted' })

export const pointThere = (point: string, rules?: string): string =>
  rules === undefined ? point : `${point}@${rules}`
export const pointsThere = (present: Present): readonly string[] =>
  (present ?? []).map(each => each.split('@')[0] as string)

export function samePresent(one: Present, other: Present): boolean {
  const a = one ?? []
  const b = other ?? []
  return a.length === b.length && a.every((each, index) => each === b[index])
}

const sameGeneration = (version: string, present: Present, other: string, otherPresent: Present) =>
  version === other && samePresent(present, otherPresent)

const withPresent = (present: Present) => (present === undefined ? {} : { present })
const withAside = (aside: readonly Aside[] | undefined) =>
  aside === undefined || aside.length === 0 ? {} : { aside }

type Over = Readonly<{ version: string; present: Present; aside?: readonly Aside[] }>

const overOf = (state: Extract<SideState, { kind: 'loaded' }>): Over => ({
  version: state.version,
  present: state.present,
  ...withAside(state.aside),
})

const stay = (state: SideState): SideStep => ({ state, effects: [] })
const load = (version: string, present: Present): SideEffect => ({
  kind: 'load',
  version,
  ...withPresent(present),
})
const unloads = (version: string | undefined, present: Present): readonly SideEffect[] =>
  version === undefined ? [] : [{ kind: 'unload', version, ...withPresent(present) }]

function begin(version: string, present: Present, over?: Over): SideStep {
  const state: Loading = {
    kind: 'loading',
    version,
    next: 'keep',
    ...withPresent(present),
    ...(over !== undefined && { over: over.version }),
    ...(over?.present !== undefined && { overPresent: over.present }),
    ...(over?.aside !== undefined && { overAside: over.aside }),
  }
  return { state, effects: [load(version, present)] }
}

const overIn = (state: Loading): Over | undefined =>
  state.over === undefined
    ? undefined
    : { version: state.over, present: state.overPresent, ...withAside(state.overAside) }

function listed(state: SideState, version: string, present: Present): SideStep {
  if (state.kind === 'unwanted') return begin(version, present)
  if (state.kind === 'loading') {
    const same = sameGeneration(version, present, state.version, state.present)
    return stay({ ...state, next: same ? 'keep' : { load: version, ...withPresent(present) } })
  }
  if (state.kind === 'held' || state.kind === 'waiting') {
    if (state.version !== version) return begin(version, present)
    if (state.kind === 'held' || samePresent(present, state.present)) return stay(state)
    const { present: _, ...rest } = state
    return stay({ ...rest, ...withPresent(present) })
  }
  if (sameGeneration(version, present, state.version, state.present)) return stay(state)
  return state.kind === 'loaded' ? begin(version, present, overOf(state)) : begin(version, present)
}

function unlisted(state: SideState): SideStep {
  if (state.kind === 'loading') return stay({ ...state, next: 'unload' })
  return {
    state: UNWANTED,
    effects: state.kind === 'loaded' ? unloads(state.version, state.present) : [],
  }
}

function renewed(state: SideState): SideStep {
  return state.kind === 'failed' ? begin(state.version, state.present) : stay(state)
}

function restarted(state: SideState): SideStep {
  if (state.kind === 'unwanted' || state.kind === 'held') return stay(state)
  if (state.kind !== 'loading') return begin(state.version, state.present)
  if (state.next === 'unload') return stay(UNWANTED)
  return state.next === 'keep'
    ? begin(state.version, state.present)
    : begin(state.next.load, state.next.present)
}

/** The load in flight ended: `settled` is what it left; `up` when it brought its generation up. */
function ended(state: Loading, settled: SideState, up: boolean): SideStep {
  const older = unloads(state.over, state.overPresent)
  if (state.next === 'unload')
    return {
      state: UNWANTED,
      effects: [...(up ? unloads(state.version, state.present) : []), ...older],
    }
  if (state.next === 'keep') return { state: settled, effects: older }
  const { load: version, present } = state.next
  const over = overIn(state)
  if (!up) {
    if (over !== undefined && sameGeneration(version, present, over.version, over.present))
      return stay({
        kind: 'loaded',
        version: over.version,
        ...withPresent(over.present),
        ...withAside(over.aside),
      })
    return begin(version, present, over)
  }
  const following = begin(
    version,
    present,
    settled.kind === 'loaded'
      ? overOf(settled)
      : { version: state.version, present: state.present },
  )
  return { state: following.state, effects: [...older, ...following.effects] }
}

function lost(state: SideState, lacks: readonly Absent[]): SideStep {
  if (state.kind !== 'loaded') return stay(state)
  return {
    state: { kind: 'waiting', version: state.version, lacks, ...withPresent(state.present) },
    effects: unloads(state.version, state.present),
  }
}

function stopped(state: SideState, version: string, reason: string): SideStep {
  if (state.kind === 'unwanted' || state.kind === 'loading' || state.kind === 'held')
    return stay(state)
  if (state.version !== version) return stay(state)
  return {
    state: { kind: 'held', version, reason },
    effects: state.kind === 'loaded' ? unloads(version, state.present) : [],
  }
}

/** Only its own files are not here yet: the generation that is up stays up, and the newer one is loaded once they are. */
function olderKept(state: SideState, lacks: readonly Absent[]): SideState | undefined {
  if (state.kind !== 'loading' || state.next !== 'keep') return undefined
  const over = overIn(state)
  if (over === undefined || !lacks.every(({ kind }) => kind === 'file')) return undefined
  return {
    kind: 'loaded',
    version: over.version,
    ...withPresent(over.present),
    ...withAside(over.aside),
  }
}

/** A load came to an outcome: only a plugin in loading has one to end; `up` when it brought its generation up. */
function landed(state: SideState, left: (loading: Loading) => SideState, up: boolean): SideStep {
  if (state.kind !== 'loading') return stay(state)
  return ended(state, left(state), up)
}

/** Every state under everything that can happen to it: the next state, and what the loader is to do. */
export function stepSide(state: SideState, event: SideEvent): SideStep {
  switch (event.kind) {
    case 'listed':
      return listed(state, event.version, event.present)
    case 'unlisted':
      return unlisted(state)
    case 'restarted':
      return restarted(state)
    case 'renewed':
      return renewed(state)
    case 'done':
      return landed(
        state,
        ({ version, present }) => ({
          kind: 'loaded',
          version,
          ...withPresent(present),
          ...withAside(event.aside),
        }),
        true,
      )
    case 'broke':
      return landed(
        state,
        ({ version, present }) => ({
          kind: 'failed',
          version,
          reason: event.reason,
          ...withPresent(present),
        }),
        false,
      )
    case 'lacking': {
      const older = olderKept(state, event.lacks)
      if (older !== undefined) return stay(older)
      return landed(
        state,
        ({ version, present }) => ({
          kind: 'waiting',
          version,
          lacks: event.lacks,
          ...withPresent(present),
        }),
        false,
      )
    }
    case 'appeared':
      return state.kind === 'waiting' ? begin(state.version, state.present) : stay(state)
    case 'lost':
      return lost(state, event.lacks)
    case 'held':
      return landed(state, ({ version }) => ({ kind: 'held', version }), false)
    case 'stopped':
      return stopped(state, event.version, event.reason)
  }
}
