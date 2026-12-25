/** A scenario of the cache suite made from one combination of the space: what is set up, what is done, what each act makes of the request after it. */
import type { Event } from './cache-model.ts'
import { nameOf, type Combination, type Sampled, type ValueOf } from './cache-space.ts'
import type { Act, Command, Files, Round, Scenario } from './cache.ts'

type Setup = Command | Files

/** The acts of the suite the combinations are made of; the suite hands them in, so this file names none of its own. */
export type Vocabulary = Readonly<{
  reviewer: string
  rounds: Readonly<{
    plain: Round
    long: Round
    listing: Round
    parallel: Round
    chained: Round
    /** One step of more calls than a mark reaches back over. */
    wide: Round
    thinking: Round
    refused: Round
    pictured: Round
    filed: Round
    toolPicture: Round
  }>
  defined(mark: string, tools: readonly string[]): readonly Setup[]
  tools: readonly string[]
  reload(makes: Event | null): Command
  select: Command
  compact: Command
  wait(duration: string, makes: Event | null): Act
  apart: string
  within: (engine: 'marks' | 'automatic') => string
  fork(agent: string | undefined, event: Event): Act
  together: Act
  goal: Act
  guidance: Readonly<{ setup: readonly Setup[]; enter: Command; leave: Command; destroy: Command }>
  rewriter: Readonly<{ setup: readonly Setup[]; on: Command }>
  /** How many long rounds make a history a compaction has something to take from, and how many stand near the input limit. */
  longRounds: number
  nearRounds: number
  labs: Readonly<{
    long: Pick<Scenario, 'trigger'>
    near: Pick<Scenario, 'trigger'>
    tight: Pick<Scenario, 'requestBytes'>
  }>
}>

const repeated = (act: Act, count: number): Act[] => Array.from({ length: count }, () => act)

/** The rounds of one kind of content: `count` before what happens between, two after it. */
function contentOf(
  content: ValueOf<'content'>,
  v: Vocabulary,
  count: number,
): Readonly<{ before: readonly Act[]; after: readonly Act[] }> {
  const { rounds } = v
  const same = (round: Round) => ({ before: repeated(round, count), after: repeated(round, 2) })
  switch (content) {
    case 'words':
      return same(rounds.plain)
    case 'long-words':
      return same(rounds.long)
    case 'tool-call':
      return same(rounds.listing)
    case 'parallel-tools':
      return same(rounds.parallel)
    case 'chained-tools':
      return same(rounds.chained)
    case 'wide-tools':
      return same(rounds.wide)
    case 'reasoning':
      return same(rounds.thinking)
    case 'reasoning-refused':
      // The upstream refuses the reasoning state of the first reply on the first round after: that one is spliced
      // there, and the chain carries the state no more, so the round after it extends the resend.
      return {
        before: [rounds.thinking, ...repeated(rounds.plain, Math.max(count - 1, 1))],
        after: [{ ...rounds.refused, makes: 'spliced' }, rounds.plain],
      }
    case 'image-in':
      return same(rounds.pictured)
    case 'file-in':
      return same(rounds.filed)
    case 'tool-image':
      return same(rounds.toolPicture)
  }
}

type Between = Readonly<{ setup: readonly Setup[]; acts: readonly Act[] }>
/** What the definition of the session says as the scenario goes: each rewrite gives it another mark, each admission another resident. */
type Written = { mark: number; tools: readonly string[] }
const MARKS = ['first', 'second', 'third', 'fourth', 'fifth']

/** What happens between two rounds, with the round after it where the change it makes has a request to show in; `alone: false` leaves that round out. */
function betweenOf(
  between: ValueOf<'between'>,
  v: Vocabulary,
  engine: 'marks' | 'automatic',
  written: Written = { mark: 0, tools: v.tools },
  alone = true,
): Between {
  const { plain } = v.rounds
  const acts = (...made: readonly Act[]): Between => ({
    setup: [],
    acts: alone ? [...made, plain] : made,
  })
  const markOf = (): string => MARKS[written.mark] ?? `mark-${String(written.mark)}`
  switch (between) {
    case 'nothing':
      return { setup: [], acts: [] }
    case 'wait-within':
      return acts(v.wait(v.within(engine), null))
    case 'wait-past':
      return acts(v.wait(v.apart, 'expired'))
    case 'reload-same':
      return acts(v.reload(null))
    case 'reload-rewritten':
      written.mark += 1
      return acts(
        ...(v.defined(markOf(), written.tools) as readonly Act[]),
        v.reload('system-changed'),
      )
    case 'resident-admitted':
      written.tools = [...written.tools, 'Shell']
      return acts(
        ...(v.defined(markOf(), written.tools) as readonly Act[]).map((act): Act =>
          act.kind === 'command' ? { ...act, waits: true } : act,
        ),
      )
    case 'model-switch':
      return acts(v.select)
    case 'manual-compact':
      return acts(v.compact)
    case 'guidance-withdrawn':
      return {
        setup: v.guidance.setup,
        acts: [v.guidance.enter, plain, v.guidance.leave, plain, v.guidance.destroy, plain],
      }
    case 'extension-rewrites':
      return { setup: v.rewriter.setup, acts: [v.rewriter.on, plain] }
    case 'condition-flip':
      return { setup: [], acts: [v.goal] }
  }
}

function topologyOf(topology: ValueOf<'topology'>, v: Vocabulary): readonly Act[] {
  switch (topology) {
    case 'single':
      return []
    case 'fork':
      return [v.fork(undefined, 'extends')]
    case 'fork-other':
      return [v.fork('general-purpose', 'tools-changed')]
    case 'three-at-once':
      return [v.together]
  }
}

const ROUNDS_BEFORE: Readonly<Record<ValueOf<'scale'>, number>> = {
  few: 2,
  many: 12,
  long: 2,
  'near-limit': 2,
  'tight-request': 3,
}

/** Whether the session is opened under the definition the tenant wrote: it is the one the tenant can rewrite, and the one three are sent to. */
const underReviewer = (c: Combination): boolean => c.layers === 'reviewer'
const definesReviewer = (c: Combination): boolean =>
  underReviewer(c) || c.topology === 'three-at-once'

const labOf = (c: Combination, v: Vocabulary) =>
  c.scale === 'long'
    ? v.labs.long
    : c.scale === 'near-limit'
      ? v.labs.near
      : c.scale === 'tight-request'
        ? v.labs.tight
        : {}

const unique = (setup: readonly Setup[]): Setup[] => {
  const seen = new Set<string>()
  return setup.filter(each => {
    const text = JSON.stringify(each)
    return seen.has(text) ? false : (seen.add(text), true)
  })
}

/** The scenario of a session drawn by a seed: the things that happen in it come one after another, a round of its content between them unless two are joined. */
export function sampledOf(seed: number, s: Sampled, v: Vocabulary): Scenario {
  const c = s.first
  const content = contentOf(c.content, v, ROUNDS_BEFORE[c.scale])
  const written: Written = { mark: 0, tools: v.tools }
  const happens = [c.between, ...s.later]
  const made = happens.map((each, at) =>
    betweenOf(each, v, 'marks', written, !s.joined.includes(at)),
  )
  const between = made.flatMap((each, at) =>
    at === made.length - 1 || s.joined.includes(at) ? each.acts : [...each.acts, v.rounds.plain],
  )
  const filler =
    c.scale === 'long'
      ? repeated(v.rounds.long, v.longRounds)
      : c.scale === 'near-limit'
        ? repeated(v.rounds.long, v.nearRounds)
        : []
  const setup = unique([
    ...(definesReviewer(c) ? v.defined('first', v.tools) : []),
    ...made.flatMap(each => each.setup),
  ])
  const joined = s.joined.length === 0 ? '' : `, joined at ${s.joined.join(' and ')}`
  const later = s.later.length === 0 ? '' : `; then ${s.later.join(', ')}${joined}`
  return {
    name: `sample ${String(seed)}: ${nameOf(c)}${later}`,
    ...(underReviewer(c) ? { definition: v.reviewer } : {}),
    ...labOf(c, v),
    ...(setup.length === 0 ? {} : { setup }),
    acts: [
      ...filler,
      ...content.before,
      ...between,
      ...content.after,
      ...topologyOf(c.topology, v),
      v.rounds.plain,
    ],
    reaches: [],
    reasons: [],
  }
}

/** The scenario of one combination. Its counts are judged request by request by what each act makes; it names no kind of request it must reach. */
export function builtOf(c: Combination, v: Vocabulary): Scenario {
  const content = contentOf(c.content, v, ROUNDS_BEFORE[c.scale])
  const between = betweenOf(c.between, v, c.engine)
  const filler =
    c.scale === 'long'
      ? repeated(v.rounds.long, v.longRounds)
      : c.scale === 'near-limit'
        ? repeated(v.rounds.long, v.nearRounds)
        : []
  const lab = labOf(c, v)
  const setup = [...(definesReviewer(c) ? v.defined('first', v.tools) : []), ...between.setup]
  return {
    name: `space: ${nameOf(c)}`,
    ...(underReviewer(c) ? { definition: v.reviewer } : {}),
    ...lab,
    ...(setup.length === 0 ? {} : { setup }),
    acts: [
      ...filler,
      ...content.before,
      ...between.acts,
      ...content.after,
      ...topologyOf(c.topology, v),
      v.rounds.plain,
    ],
    reaches: [],
    reasons: [],
  }
}
