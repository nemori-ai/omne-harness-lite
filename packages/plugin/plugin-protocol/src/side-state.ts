/** What a waiting plugin lacks on one side: a port, a point, or a reference a point needs, by its name. */
export type Absent = Readonly<{ kind: 'port' | 'point' | 'reference'; name: string }>

/** What a waiting plugin lacks, in words: each one by its kind and its name. */
export const lacksText = (lacks: readonly Absent[]): string =>
  lacks.map(each => `${each.kind} ${each.name}`).join(', ')

/**
 * One plugin on one side. A generation is a version and `present`, the points of its optional members that are there, by name;
 * none written is none there. `over` and `overPresent` are the older generation still live while the new one loads.
 */
export type SideState =
  | Readonly<{ kind: 'unwanted' }>
  | Readonly<{
      kind: 'loading'
      version: string
      next: 'keep' | 'unload' | Readonly<{ load: string; present?: readonly string[] }>
      present?: readonly string[]
      over?: string
      overPresent?: readonly string[]
    }>
  | Readonly<{ kind: 'loaded'; version: string; present?: readonly string[] }>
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
  | Readonly<{ kind: 'done' }>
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

/** Two sets of points that are there, the same: none written is none there. */
export function samePresent(one: Present, other: Present): boolean {
  const a = one ?? []
  const b = other ?? []
  return a.length === b.length && a.every((each, index) => each === b[index])
}

const sameGeneration = (version: string, present: Present, other: string, otherPresent: Present) =>
  version === other && samePresent(present, otherPresent)

const withPresent = (present: Present) => (present === undefined ? {} : { present })

const stay = (state: SideState): SideStep => ({ state, effects: [] })
const load = (version: string, present: Present): SideEffect => ({
  kind: 'load',
  version,
  ...withPresent(present),
})
const unloads = (version: string | undefined, present: Present): readonly SideEffect[] =>
  version === undefined ? [] : [{ kind: 'unload', version, ...withPresent(present) }]

function begin(version: string, present: Present, over?: string, overPresent?: Present): SideStep {
  const state: Loading = {
    kind: 'loading',
    version,
    next: 'keep',
    ...withPresent(present),
    ...(over !== undefined && { over }),
    ...(over !== undefined && overPresent !== undefined && { overPresent }),
  }
  return { state, effects: [load(version, present)] }
}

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
  return state.kind === 'loaded'
    ? begin(version, present, state.version, state.present)
    : begin(version, present)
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
  if (!up) {
    if (state.over !== undefined && sameGeneration(version, present, state.over, state.overPresent))
      return stay({ kind: 'loaded', version: state.over, ...withPresent(state.overPresent) })
    return begin(version, present, state.over, state.overPresent)
  }
  const following = begin(version, present, state.version, state.present)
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
        ({ version, present }) => ({ kind: 'loaded', version, ...withPresent(present) }),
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
    case 'lacking':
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
