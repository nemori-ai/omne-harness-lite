import type {
  AtHand,
  MentionsAsked,
  MentionThing,
  SourceAnswer,
  ThingsFound,
  WorkspaceNamed,
} from '@omne-harness/session-contract'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import { z } from 'zod'

/** What one source is asked: `within`, `after` and `recent` are its own words, given back to it. */
export type MentionFinding = Readonly<{
  opening: string
  words: string
  within: string | null
  after: string | null
  recent: readonly Readonly<{ identity: string; why: AtHand }>[]
  used: readonly WorkspaceNamed[]
}>

/** A thing as a source gives it: what is left out has nothing to say. */
export type ThingGiven = Readonly<Pick<MentionThing, 'identity' | 'name'> & Partial<MentionThing>>
export type FoundGiven = Readonly<{
  things: readonly ThingGiven[]
  unattached?: ThingsFound['unattached']
  missing?: ThingsFound['missing']
  /** Without it that is all there is. */
  end?: ThingsFound['end']
}>

export const FINDING_LIMITS = Object.freeze({
  things: 200,
  patienceMs: 300,
  graceMs: 300,
  mostMs: 3_000,
})

const text = z.string().min(1)
const thing = z.object({
  identity: text,
  name: text,
  shown: text.optional(),
  version: text.nullable().default(null),
  kind: text.optional(),
  icon: text.optional(),
  directory: z.string().default(''),
  workspace: text.nullable().default(null),
  match: z.enum(['name-start', 'name', 'path']).nullable().default(null),
  why: z.enum(['open', 'changed', 'pointed']).nullable().default(null),
  opens: z.boolean().default(false),
  isIgnored: z.boolean().default(false),
  isLink: z.boolean().default(false),
  atMs: z.number().int().nonnegative().optional(),
})
const unattached = z.object({
  thing,
  attach: z.object({ workspace: text, instance: text }),
  holds: text.nullable(),
})
const found = z.object({
  things: z.array(thing).max(FINDING_LIMITS.things),
  unattached: z.array(unattached).max(FINDING_LIMITS.things).default([]),
  missing: z.array(z.object({ name: text, reason: text })).default([]),
  end: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('all') }),
      z.object({ kind: z.literal('more'), after: text, stopped: z.enum(['page', 'time']) }),
    ])
    .default({ kind: 'all' }),
})

type Shown = Readonly<{ title: string; icon: string }>
const whole = (given: z.infer<typeof thing>, { title, icon }: Shown): MentionThing => {
  const { atMs, shown = `@${given.name}`, kind = title, icon: own = icon, ...rest } = given
  return { ...rest, shown, kind, icon: own, ...(atMs !== undefined && { atMs }) }
}

export function thingOf(given: unknown, as: Shown): MentionThing | null {
  return given === null ? null : whole(thing.parse(given), as)
}

export function foundOf(given: unknown, as: Shown): ThingsFound {
  const { things, unattached: others, missing, end } = found.parse(given)
  return {
    kind: 'found',
    things: things.map(each => whole(each, as)),
    unattached: others.map(each => ({ ...each, thing: whole(each.thing, as) })),
    missing,
    end,
  }
}

export function askedOf(source: string, asked: MentionsAsked): MentionFinding {
  const { opening, words, within, from, recent, used } = asked
  return {
    opening,
    words,
    within: within?.identity ?? null,
    after: from?.find(each => each.source === source)?.after ?? null,
    recent: recent.flatMap(({ source: of, identity, why }) =>
      of === source ? [{ identity, why }] : [],
    ),
    used,
  }
}

export type Asking = Omit<SourceAnswer, 'answer'> &
  Readonly<{ ask: ((signal: AbortSignal) => Promise<ThingsFound>) | null }>

const afterMs = (ms: number): AbortController => {
  const over = new AbortController()
  const timer = setTimeout(() => over.abort(), ms)
  over.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  return over
}

/** Undefined when it threw or took too long. */
export async function inTime<T>(
  run: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
): Promise<T | undefined> {
  const over = afterMs(FINDING_LIMITS.mostMs)
  const until = AbortSignal.any([signal, over.signal])
  const answer = await unlessAborted(run(until), until).catch(() => undefined)
  over.abort()
  return answer === ABORTED ? undefined : answer
}

type Limits = Pick<typeof FINDING_LIMITS, 'patienceMs' | 'graceMs' | 'mostMs'>

/** Asks all at once. Once one has answered the others get a little longer; then they are told to stop, and one that does not give what it has at that is `late`. */
export async function askAll(
  asked: readonly Asking[],
  signal: AbortSignal,
  { patienceMs, graceMs, mostMs }: Limits = FINDING_LIMITS,
): Promise<readonly SourceAnswer[]> {
  const stop = new AbortController()
  const until = AbortSignal.any([signal, stop.signal])
  const timers: NodeJS.Timeout[] = []
  const after = (ms: number) =>
    new Promise<void>(resolve => void timers.push(setTimeout(resolve, ms)))
  const answers = new Map<Asking, SourceAnswer['answer']>()
  const asking = asked.map(async each => {
    if (each.ask === null) return void answers.set(each, { kind: 'unavailable', why: 'conflict' })
    const answer = await each.ask(until).catch(() => null)
    const why = until.aborted ? 'late' : 'failed'
    answers.set(each, answer ?? { kind: 'unavailable', why })
  })
  const all = Promise.all(asking)
  const enough = Promise.all([Promise.race([...asking, all]), after(patienceMs)])
  try {
    await unlessAborted(Promise.race([all, enough, after(mostMs)]), signal)
    stop.abort()
    await unlessAborted(Promise.race([all, after(graceMs)]), signal)
    return asked.map(each => {
      const { source, title, icon } = each
      const answer = answers.get(each) ?? { kind: 'unavailable', why: 'late' }
      return { source, title, icon, answer }
    })
  } finally {
    stop.abort()
    for (const timer of timers) clearTimeout(timer)
  }
}
