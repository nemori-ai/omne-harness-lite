/**
 * What the context of a session is made of, as axes that vary apart, and the sets of combinations the cache suite
 * walks: one that holds every pair of values at least once, and samples drawn by a seed.
 */

export const AXES = {
  /** The two fixed layers: the definition the session is opened under. */
  layers: ['coding', 'reviewer'],
  /** What a round of the history holds. */
  content: [
    'words',
    'long-words',
    'tool-call',
    'parallel-tools',
    'chained-tools',
    'reasoning',
    'reasoning-refused',
    'image-in',
    'file-in',
    'tool-image',
    'wide-tools',
  ],
  /** What happens between two rounds. */
  between: [
    'nothing',
    'wait-within',
    'wait-past',
    'reload-same',
    'reload-rewritten',
    'resident-admitted',
    'model-switch',
    'manual-compact',
    'guidance-withdrawn',
    'extension-rewrites',
    'condition-flip',
  ],
  /** Which sessions there are, and how they come about. */
  topology: ['single', 'fork', 'fork-other', 'three-at-once'],
  /** How much history there is, against the window of the model and the limits of a request. */
  scale: ['few', 'many', 'long', 'near-limit', 'tight-request'],
  /** How the upstream caches. */
  engine: ['marks', 'automatic'],
} as const

export type Axis = keyof typeof AXES
export type ValueOf<A extends Axis> = (typeof AXES)[A][number]
export type Combination = Readonly<{ [A in Axis]: ValueOf<A> }>
type Cell = readonly [Axis, string]

export const AXIS_NAMES = Object.keys(AXES) as readonly Axis[]

/** Values the lab cannot walk at all, each with why: they are of no axis, and no reading says anything of them. */
export const UNWALKED: readonly Readonly<{ axis: Axis; value: string; why: string }>[] = [
  {
    axis: 'content',
    value: 'voice-in',
    why: 'an attached recording is prepared by an engine before it is sent, and the lab holds none: the input is refused as not ready',
  },
]

/** Pairs of values no session holds together, each with why. */
export type Excluded = Readonly<{ a: Cell; b: Cell; why: string }>

const AUTOMATIC =
  'the simulation of an upstream that caches by itself was measured against no upstream: only what needs no more of it than the longest beginning two requests share is walked'
const NO_MATERIAL = 'a history this short holds nothing past what a compaction keeps'

const automatic = (axis: Axis, values: readonly string[]): Excluded[] =>
  values.map(value => ({ a: ['engine', 'automatic'], b: [axis, value], why: AUTOMATIC }))

export const EXCLUDED: readonly Excluded[] = [
  ...automatic('content', ['reasoning', 'reasoning-refused', 'image-in', 'file-in', 'tool-image']),
  ...automatic('between', [
    'wait-past',
    'reload-rewritten',
    'resident-admitted',
    'model-switch',
    'manual-compact',
    'guidance-withdrawn',
    'extension-rewrites',
    'condition-flip',
  ]),
  ...automatic('topology', ['fork', 'fork-other', 'three-at-once']),
  ...automatic('scale', ['near-limit', 'tight-request']),
  ...automatic('layers', ['reviewer']),
  {
    a: ['scale', 'tight-request'],
    b: ['content', 'long-words'],
    why: 'a round of long words alone passes the request the tight lab takes',
  },
  {
    a: ['scale', 'tight-request'],
    b: ['between', 'manual-compact'],
    why: NO_MATERIAL,
  },
  ...(['image-in', 'tool-image', 'file-in'] as const).map((value): Excluded => ({
    a: ['scale', 'tight-request'],
    b: ['content', value],
    why: 'under the tight request a picture or a file is left out of a later request, and which request is the first depends on sizes the combination does not fix: the scenario of the full tier that leaves an image out walks it',
  })),
  {
    a: ['between', 'condition-flip'],
    b: ['layers', 'reviewer'],
    why: 'the goal of the suite is examined under the definition the release gives the examiner, which the scenario cannot name',
  },
  ...['reload-rewritten', 'resident-admitted', 'extension-rewrites'].map((value): Excluded => ({
    a: ['layers', 'coding'],
    b: ['between', value],
    why: "the definition of the release is not the tenant's to write again: only one the tenant wrote is rewritten, given a resident, or small enough for the extension",
  })),
  ...(
    [
      ['scale', 'long'],
      ['scale', 'near-limit'],
      ['scale', 'many'],
      ['content', 'long-words'],
      ['content', 'image-in'],
      ['content', 'file-in'],
      ['content', 'tool-image'],
    ] as const
  ).map((b): Excluded => ({
    a: ['between', 'extension-rewrites'],
    b,
    why: 'a command extension is handed the whole request, and takes no more than 64 KiB of it',
  })),
  ...(
    [
      [
        'between',
        'wait-past',
        'the cost model has no cell for a history rewritten midway past the lifetime: no live entry tells where',
      ],
      [
        'between',
        'model-switch',
        'the reasoning state of one model is not sent to another: nothing is there to refuse',
      ],
      [
        'between',
        'manual-compact',
        'after a compaction the reply that carried the reasoning may be summed up',
      ],
      [
        'scale',
        'near-limit',
        'near the limit a change of the beginning compacts first, and the reply that carried the reasoning is summed up',
      ],
      [
        'scale',
        'long',
        'over a long history a compaction may sum up the reply that carried the reasoning',
      ],
    ] as const
  ).map(([axis, value, why]): Excluded => ({
    a: ['content', 'reasoning-refused'],
    b: [axis, value],
    why,
  })),
]

const key = (cell: Cell): string => `${cell[0]}=${cell[1]}`
const pairKey = (a: Cell, b: Cell): string => [key(a), key(b)].sort().join(' & ')

const EXCLUDED_KEYS: ReadonlyMap<string, string> = new Map(
  EXCLUDED.map(each => [pairKey(each.a, each.b), each.why]),
)

/** Why two values are not held together, or null where they may be. */
export const excludedWhy = (a: Cell, b: Cell): string | null =>
  EXCLUDED_KEYS.get(pairKey(a, b)) ?? null

const cellsOf = (combination: Partial<Combination>): Cell[] =>
  AXIS_NAMES.flatMap(axis =>
    combination[axis] === undefined ? [] : [[axis, combination[axis] as string] as const],
  )

/** Whether a combination, whole or in part, holds no pair that is excluded. */
export function allowed(combination: Partial<Combination>): boolean {
  const cells = cellsOf(combination)
  return cells.every((a, at) => cells.slice(at + 1).every(b => excludedWhy(a, b) === null))
}

/** Every pair of values of two different axes that a session may hold together. */
export function pairsToCover(): readonly (readonly [Cell, Cell])[] {
  const pairs: (readonly [Cell, Cell])[] = []
  AXIS_NAMES.forEach((first, at) => {
    for (const second of AXIS_NAMES.slice(at + 1))
      for (const a of AXES[first])
        for (const b of AXES[second])
          if (excludedWhy([first, a], [second, b]) === null)
            pairs.push([
              [first, a],
              [second, b],
            ])
  })
  return pairs
}

const pairsIn = (combination: Combination): string[] => {
  const cells = cellsOf(combination)
  return cells.flatMap((a, at) => cells.slice(at + 1).map(b => pairKey(a, b)))
}

/** Fills the axes a partial combination leaves open, each with the value that covers the most pairs still open. */
function completed(partial: Partial<Combination>, open: ReadonlySet<string>): Combination | null {
  const axis = AXIS_NAMES.find(name => partial[name] === undefined)
  if (axis === undefined) return partial as Combination
  const gain = (value: string): number =>
    cellsOf(partial).filter(cell => open.has(pairKey(cell, [axis, value]))).length
  const ranked = [...AXES[axis]]
    .map((value, at) => ({ value, at, gain: gain(value) }))
    .sort((a, b) => b.gain - a.gain || a.at - b.at)
  for (const { value } of ranked) {
    const next = { ...partial, [axis]: value }
    if (!allowed(next)) continue
    const whole = completed(next, open)
    if (whole !== null) return whole
  }
  return null
}

/**
 * Combinations that together hold every pair of values a session may hold: a covering array of strength two, built
 * greedily. The same every time: ties go to the value named first.
 */
export function pairwise(): readonly Combination[] {
  const open = new Set(pairsToCover().map(([a, b]) => pairKey(a, b)))
  const rows: Combination[] = []
  for (const [a, b] of pairsToCover()) {
    if (!open.has(pairKey(a, b))) continue
    const row = completed({ [a[0]]: a[1], [b[0]]: b[1] }, open)
    if (row === null)
      throw new Error(`no session holds ${key(a)} with ${key(b)}: one of the two is to be excluded`)
    for (const pair of pairsIn(row)) open.delete(pair)
    rows.push(row)
  }
  return rows
}

/** The pairs a set of combinations leaves out, of those a session may hold. */
export function uncovered(rows: readonly Combination[]): readonly string[] {
  const held = new Set(rows.flatMap(pairsIn))
  return pairsToCover()
    .map(([a, b]) => pairKey(a, b))
    .filter(pair => !held.has(pair))
}

/** The name a combination goes by as a scenario. */
export const nameOf = (combination: Combination): string =>
  AXIS_NAMES.map(axis => combination[axis]).join(', ')

/** A generator of whole numbers below 2^32 by a seed: the same seed, the same numbers (mulberry32; the low bits of a plain congruence repeat too soon to draw from short lists). */
export function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return (mixed ^ (mixed >>> 14)) >>> 0
  }
}

/** What may follow a lifetime that ran out with no round in between: the cost model has a cell for the two together. */
export const JOINS_EXPIRY: readonly ValueOf<'between'>[] = [
  'reload-rewritten',
  'model-switch',
  'manual-compact',
]

/** A session drawn by a seed: a combination, what else happens later in it, and which of those follow the one before with no round between. */
export type Sampled = Readonly<{
  first: Combination
  later: readonly ValueOf<'between'>[]
  joined: readonly number[]
}>

/** Whether something may happen in a session of this combination, beside what happens in it already. */
const happensIn = (between: ValueOf<'between'>, first: Combination): boolean =>
  between !== 'nothing' && between !== first.between && allowed({ ...first, between })

export function sampled(seed: number): Sampled {
  const next = seeded(seed ^ 0x9e3779b9)
  let first = drawn(seed)
  for (let tries = 1; first.engine !== 'marks'; tries += 1) first = drawn(seed + tries * 7919)
  const later: ValueOf<'between'>[] = []
  const wanted = next() % 3
  const open = AXES.between.filter(each => happensIn(each, first))
  while (later.length < wanted && open.length > 0)
    later.push(...open.splice(next() % open.length, 1))
  const happens = [first.between, ...later]
  const joined = happens.flatMap((each, at) => {
    const after = happens[at + 1]
    const joins = each === 'wait-past' && after !== undefined && JOINS_EXPIRY.includes(after)
    return joins && next() % 2 === 0 ? [at] : []
  })
  return { first, later, joined }
}

/** A combination drawn by a seed from those a session may hold. */
export function drawn(seed: number): Combination {
  const next = seeded(seed)
  for (let tries = 0; tries < 1000; tries += 1) {
    const combination = Object.fromEntries(
      AXIS_NAMES.map(axis => [axis, AXES[axis][next() % AXES[axis].length]]),
    ) as Combination
    if (allowed(combination)) return combination
  }
  throw new Error(`seed ${String(seed)} drew no session that may be held`)
}
