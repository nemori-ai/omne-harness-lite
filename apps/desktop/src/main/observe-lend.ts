/** The lends of the observation port, as one pure reduction: a registry and an event in, a registry, an answer and effects out. */
export type EndWhy =
  | 'person-took-back'
  | 'page-let-go'
  | 'person-did-not-pick'
  | 'target-gone'
  | 'no-permission'
  | 'page-gone'

export type LendState =
  | Readonly<{ kind: 'choosing' }>
  | Readonly<{ kind: 'watching'; generation: number; marked: boolean; inflight: boolean }>
  | Readonly<{
      kind: 'paused'
      by: 'person' | 'page'
      generation: number
      marked: boolean
      inflight: boolean
    }>
  | Readonly<{ kind: 'ended'; why: EndWhy }>

export type Registry = ReadonlyMap<string, LendState>

export const EMPTY: Registry = new Map()

export type ObserveEvent =
  | Readonly<{ kind: 'page-asks'; lend: string; permitted: boolean }>
  | Readonly<{ kind: 'person-picks'; lend: string; target: 'there' | 'gone' }>
  | Readonly<{ kind: 'person-cancels'; lend: string }>
  | Readonly<{ kind: 'mark-drawn'; lend: string }>
  | Readonly<{ kind: 'page-wants-frame'; lend: string }>
  | Readonly<{ kind: 'page-points'; lend: string; at: Spot; words: string }>
  | Readonly<{ kind: 'shot-back'; lend: string; generation: number }>
  | Readonly<{ kind: 'shot-failed'; lend: string; generation: number; why: string }>
  | Readonly<{ kind: 'person-pauses'; lend: string }>
  | Readonly<{ kind: 'page-pauses'; lend: string }>
  | Readonly<{ kind: 'person-resumes'; lend: string }>
  | Readonly<{ kind: 'page-resumes'; lend: string }>
  | Readonly<{ kind: 'person-takes-back'; lend: string }>
  | Readonly<{ kind: 'page-lets-go'; lend: string }>
  | Readonly<{ kind: 'target-gone'; lend: string }>
  | Readonly<{ kind: 'permission-gone' }>
  | Readonly<{ kind: 'page-gone' }>

/** A place in the target, in fractions of its width and height from the top left corner. */
export type Spot = Readonly<{ x: number; y: number }>

export type Effect =
  | Readonly<{ kind: 'mark'; lend: string }>
  | Readonly<{ kind: 'point'; lend: string; at: Spot; words: string }>
  | Readonly<{ kind: 'unmark'; lend: string }>
  | Readonly<{ kind: 'take-a-shot'; lend: string; generation: number }>
  | Readonly<{ kind: 'give-to-page'; lend: string; frame: 'shot' | Readonly<{ cannot: string }> }>

export type Answer =
  | Readonly<{ kind: 'choosing' }>
  | Readonly<{ kind: 'watching' }>
  | Readonly<{ kind: 'paused' }>
  | Readonly<{ kind: 'coming' }>
  | Readonly<{ kind: 'nothing-happens' }>
  | Readonly<{ kind: 'no-such-lend' }>
  | Readonly<{ kind: 'not-started' }>
  | Readonly<{ kind: 'pointed' }>
  | Readonly<{ kind: 'ended'; why: EndWhy }>
  | Readonly<{ kind: 'cannot'; why: 'no-permission' | 'the-person-paused-it' | 'already-here' }>

export type Stepped = Readonly<{
  registry: Registry
  answer: Answer
  effects: readonly Effect[]
}>

const LIVE = new Set(['choosing', 'watching', 'paused'])

const put = (registry: Registry, lend: string, state: LendState): Registry =>
  new Map(registry).set(lend, state)

const answered = (
  registry: Registry,
  answer: Answer,
  effects: readonly Effect[] = [],
): Stepped => ({
  registry,
  answer,
  effects,
})

const nothing = (registry: Registry): Stepped => answered(registry, { kind: 'nothing-happens' })

type Live = Exclude<LendState, { kind: 'ended' }>
type Held = LendState | undefined

const live = (state: Held): state is Live => state !== undefined && state.kind !== 'ended'

/** What an operation on a lend that is not live answers: the same answer wherever the lend came from. */
const absent = (registry: Registry, state: Exclude<Held, Live>): Stepped =>
  answered(
    registry,
    state === undefined ? { kind: 'no-such-lend' } : { kind: 'ended', why: state.why },
  )

function ending(registry: Registry, lend: string, state: LendState, why: EndWhy): Stepped {
  const marked = state.kind === 'watching' || state.kind === 'paused' ? state.marked : false
  return answered(
    put(registry, lend, { kind: 'ended', why }),
    { kind: 'ended', why },
    marked ? [{ kind: 'unmark', lend }] : [],
  )
}

/** Ends every live lend of this page with one reason: the system took the permission back, or the page went. */
function endingAll(registry: Registry, why: EndWhy): Stepped {
  const next = new Map(registry)
  const effects: Effect[] = []
  for (const [lend, state] of registry) {
    if (!LIVE.has(state.kind)) continue
    if ((state.kind === 'watching' || state.kind === 'paused') && state.marked)
      effects.push({ kind: 'unmark', lend })
    next.set(lend, { kind: 'ended', why })
  }
  return answered(next, { kind: 'ended', why }, effects)
}

function pausing(
  registry: Registry,
  lend: string,
  state: LendState,
  by: 'person' | 'page',
): Stepped {
  if (state.kind === 'watching')
    return answered(
      put(registry, lend, {
        kind: 'paused',
        by,
        generation: state.generation + 1,
        marked: state.marked,
        inflight: state.inflight,
      }),
      { kind: 'paused' },
    )
  // The person takes over a pause the page made; a pause the person made is not given back to the page.
  if (state.kind === 'paused' && by === 'person' && state.by === 'page')
    return answered(put(registry, lend, { ...state, by }), { kind: 'paused' })
  if (state.kind === 'paused') return answered(registry, { kind: 'paused' })
  return nothing(registry)
}

function resuming(
  registry: Registry,
  lend: string,
  state: LendState,
  by: 'person' | 'page',
): Stepped {
  if (state.kind !== 'paused') return nothing(registry)
  if (by === 'page' && state.by === 'person')
    return answered(registry, { kind: 'cannot', why: 'the-person-paused-it' })
  return answered(
    put(registry, lend, {
      kind: 'watching',
      generation: state.generation + 1,
      marked: state.marked,
      inflight: state.inflight,
    }),
    { kind: 'watching' },
  )
}

/** A shot that comes back is given to the page only while this lend is still watching at the generation it was sent in. */
function shotBack(
  registry: Registry,
  lend: string,
  state: LendState | undefined,
  generation: number,
  frame: 'shot' | Readonly<{ cannot: string }>,
): Stepped {
  if (state === undefined || state.kind === 'choosing' || state.kind === 'ended')
    return nothing(registry)
  const cleared = put(registry, lend, { ...state, inflight: false })
  if (state.kind !== 'watching' || state.generation !== generation) return nothing(cleared)
  return answered(cleared, { kind: 'nothing-happens' }, [{ kind: 'give-to-page', lend, frame }])
}

type On<Kind extends ObserveEvent['kind']> = Extract<ObserveEvent, { kind: Kind }>

function picking(
  registry: Registry,
  state: Held,
  event: On<'page-asks' | 'person-picks' | 'person-cancels'>,
): Stepped {
  if (event.kind === 'page-asks') {
    if (state !== undefined) return answered(registry, { kind: 'cannot', why: 'already-here' })
    if (!event.permitted) return answered(registry, { kind: 'cannot', why: 'no-permission' })
    return answered(put(registry, event.lend, { kind: 'choosing' }), { kind: 'choosing' })
  }
  if (state?.kind !== 'choosing') return nothing(registry)
  if (event.kind === 'person-cancels')
    return ending(registry, event.lend, state, 'person-did-not-pick')
  if (event.target === 'gone') return ending(registry, event.lend, state, 'target-gone')
  return answered(
    put(registry, event.lend, { kind: 'watching', generation: 0, marked: false, inflight: false }),
    { kind: 'watching' },
    [{ kind: 'mark', lend: event.lend }],
  )
}

function markDrawn(registry: Registry, lend: string, state: Held): Stepped {
  if (state === undefined || (state.kind !== 'watching' && state.kind !== 'paused'))
    return nothing(registry)
  return answered(put(registry, lend, { ...state, marked: true }), { kind: state.kind })
}

function wantsFrame(registry: Registry, lend: string, state: Held): Stepped {
  if (!live(state)) return absent(registry, state)
  if (state.kind === 'choosing') return answered(registry, { kind: 'not-started' })
  if (state.kind === 'paused') return answered(registry, { kind: 'paused' })
  if (!state.marked || state.inflight) return answered(registry, { kind: 'coming' })
  return answered(put(registry, lend, { ...state, inflight: true }), { kind: 'coming' }, [
    { kind: 'take-a-shot', lend, generation: state.generation },
  ])
}

/**
 * The page points at a place in the target, so the person can see which one it means.
 *
 * Only while it is being watched: a lend the person paused is one they said not to look at, and drawing on
 * their screen over it would be looking in the other direction. The mark is the host's; the page cannot draw.
 */
function pointing(registry: Registry, state: Held, event: On<'page-points'>): Stepped {
  if (!live(state)) return absent(registry, state)
  if (state.kind === 'choosing') return answered(registry, { kind: 'not-started' })
  if (state.kind === 'paused') return answered(registry, { kind: 'paused' })
  return answered(registry, { kind: 'pointed' }, [
    { kind: 'point', lend: event.lend, at: event.at, words: event.words },
  ])
}

function framing(
  registry: Registry,
  state: Held,
  event: On<'mark-drawn' | 'page-wants-frame' | 'shot-back' | 'shot-failed'>,
): Stepped {
  if (event.kind === 'shot-back')
    return shotBack(registry, event.lend, state, event.generation, 'shot')
  if (event.kind === 'shot-failed')
    return shotBack(registry, event.lend, state, event.generation, { cannot: event.why })
  return event.kind === 'mark-drawn'
    ? markDrawn(registry, event.lend, state)
    : wantsFrame(registry, event.lend, state)
}

/** What only the person does to a lend, and the target going: none of them answers a lend that is not live. */
function byThePerson(
  registry: Registry,
  state: Held,
  event: On<'person-pauses' | 'person-resumes' | 'person-takes-back' | 'target-gone'>,
): Stepped {
  if (!live(state)) return nothing(registry)
  if (event.kind === 'person-pauses') return pausing(registry, event.lend, state, 'person')
  if (event.kind === 'person-resumes') return resuming(registry, event.lend, state, 'person')
  if (event.kind === 'person-takes-back')
    return ending(registry, event.lend, state, 'person-took-back')
  return state.kind === 'choosing'
    ? nothing(registry)
    : ending(registry, event.lend, state, 'target-gone')
}

function byThePage(
  registry: Registry,
  state: Held,
  event: On<'page-pauses' | 'page-resumes' | 'page-lets-go'>,
): Stepped {
  if (!live(state)) return absent(registry, state)
  if (event.kind === 'page-lets-go') return ending(registry, event.lend, state, 'page-let-go')
  if (state.kind === 'choosing') return answered(registry, { kind: 'not-started' })
  return event.kind === 'page-pauses'
    ? pausing(registry, event.lend, state, 'page')
    : resuming(registry, event.lend, state, 'page')
}

export function stepped(registry: Registry, event: ObserveEvent): Stepped {
  if (event.kind === 'permission-gone') return endingAll(registry, 'no-permission')
  if (event.kind === 'page-gone') return endingAll(registry, 'page-gone')
  const state = registry.get(event.lend)
  switch (event.kind) {
    case 'page-asks':
    case 'person-picks':
    case 'person-cancels':
      return picking(registry, state, event)
    case 'mark-drawn':
    case 'page-wants-frame':
    case 'shot-back':
    case 'shot-failed':
      return framing(registry, state, event)
    case 'page-points':
      return pointing(registry, state, event)
    case 'person-pauses':
    case 'person-resumes':
    case 'person-takes-back':
    case 'target-gone':
      return byThePerson(registry, state, event)
    case 'page-pauses':
    case 'page-resumes':
    case 'page-lets-go':
      return byThePage(registry, state, event)
  }
}
