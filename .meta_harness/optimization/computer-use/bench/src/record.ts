import type { Evidence, Link, Run, Step } from './chain.ts'
import { LINKS } from './chain.ts'

type Tree =
  | Readonly<{ kind: 'string'; value: string }>
  | Readonly<{ kind: 'number'; lexeme: string }>
  | Readonly<{ kind: 'boolean'; value: boolean }>
  | Readonly<{ kind: 'array'; items: readonly Tree[] }>
  | Readonly<{ kind: 'object'; entries: readonly Readonly<{ key: string; value: Tree }>[] }>
  | Readonly<{ kind: 'null' }>
type Block = Readonly<{
  kind: string
  callId?: string
  name?: string
  text?: string
  arguments?: Tree
}>
export type History = Readonly<{
  body: Readonly<{
    entries: readonly Readonly<{
      kind: string
      payload: Readonly<{ message?: Readonly<{ blocks: readonly Block[] }> }>
    }>[]
  }>
}>

function plain(tree: Tree | undefined): unknown {
  switch (tree?.kind) {
    case 'string':
    case 'boolean':
      return tree.value
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return tree.items.map(plain)
    case 'object':
      return Object.fromEntries(tree.entries.map(({ key, value }) => [key, plain(value)]))
    default:
      return null
  }
}

type Asked = Readonly<{
  id: string
  command: string
  params: Readonly<{ window?: string; steps?: readonly Readonly<Record<string, unknown>>[] }>
}>
type Turn = Readonly<{ asked: Asked; answer: string }>
/** What was asked of Computer, each with what came back, in the order in which it was asked. */
function turnsIn({ body }: History): readonly Turn[] {
  const blocks = body.entries.flatMap(({ kind, payload }) =>
    kind === 'message.assistant' || kind === 'message.tool' ? [payload.message?.blocks ?? []] : [],
  )
  const answers = new Map(
    blocks.flatMap(all => {
      const result = all.find(each => each.kind === 'tool_result')
      const text = all.flatMap(each => (each.kind === 'text' ? [each.text ?? ''] : [])).join('\n')
      return result?.callId === undefined ? [] : [[result.callId, text] as const]
    }),
  )
  return blocks.flat().flatMap(({ kind, name, callId, arguments: given }) => {
    if (kind !== 'tool_call' || name !== 'Computer' || callId === undefined) return []
    const { command, params } = plain(given) as Omit<Asked, 'id'>
    const asked = { id: callId, command, params: params ?? {} }
    return [{ asked, answer: answers.get(callId) ?? '' }]
  })
}

/** Which link a refusal says is broken. */
const REFUSED: Readonly<Record<string, Link>> = {
  'no-such-key': 'chosen',
  'no-such-choice': 'chosen',
  'no-quiet-way': 'routed',
  unfit: 'routed',
  disabled: 'routed',
  'opens-menu': 'routed',
  'only-by-hand': 'routed',
  secret: 'routed',
  'touches-person': 'routed',
  'for-the-person': 'routed',
  withheld: 'routed',
  stale: 'revalidated',
  closed: 'revalidated',
  'out-of-view': 'revalidated',
  'person-using': 'revalidated',
  'one-at-a-time': 'revalidated',
  'not-answering': 'revalidated',
  'not-in-time': 'changed',
}
type Links = Step['links']
const upTo = (last: Link, how?: Evidence): Links => ({
  ...Object.fromEntries(LINKS.slice(0, LINKS.indexOf(last)).map(link => [link, 'held'])),
  ...(how && { [last]: how }),
})
const ALL: Links = Object.fromEntries(LINKS.map(link => [link, 'held']))

/** What was told of the windows until then. */
type Known = { refs: Set<string>; windows: Set<string>; pictured: Set<string> }
function learns(known: Known, answer: string): void {
  for (const [, ref] of answer.matchAll(/ref=(\S+)/gu)) known.refs.add(ref!)
  for (const [, window] of answer.matchAll(/window=(\S+)/gu)) known.windows.add(window!)
  const shows = /image_pixels=|reading=none|In the picture below/u.test(answer)
  const [, window] = /window=(\S+)/u.exec(answer) ?? []
  if (shows && window !== undefined) known.pictured.add(window)
}

/** Whether it could know of what it touches: where it could not, it was lost before anything was sent. */
function unseen(known: Known, window: string, spots: readonly unknown[]): Links | undefined {
  if (!known.windows.has(window)) return upTo('observed', 'broken')
  if (spots.some(spot => typeof spot === 'string' && !known.refs.has(spot)))
    return upTo('chosen', 'broken')
  return spots.some(Array.isArray) && !known.pictured.has(window)
    ? upTo('observed', 'broken')
    : undefined
}

function linksOf(line: string): Links | undefined {
  const [, end, why] =
    /^step \d+ (done|refused|sent|unknown|not done)(?: reason=([\w-]+))?/u.exec(line) ?? []
  switch (end) {
    case 'done':
      return ALL
    case 'sent':
      return upTo('received')
    case 'unknown':
      return upTo('sent')
    case 'refused':
      return upTo(REFUSED[why ?? ''] ?? 'routed', 'broken')
    default:
      return undefined
  }
}
/** A call that never ran says in words why. */
const whole = (answer: string): Links =>
  /is gone|no longer matches|not known|the person/u.test(answer)
    ? upTo('revalidated', 'broken')
    : upTo('chosen', 'broken')

type Placed = Step & Readonly<{ window: string; does: string; byPlace: boolean }>
const isSound = ({ links }: Step) => !Object.values(links).includes('broken')

const isSpot = (one: unknown): boolean =>
  Array.isArray(one) || (typeof one === 'string' && one.includes(':'))

function triedIn({ id, params }: Asked, answer: string, known: Known): readonly Placed[] {
  const window = params.window ?? ''
  const lines = answer.split('\n').filter(line => /^step \d+ /u.test(line))
  const asked = params.steps ?? []
  // Of a call that never ran only the first step was tried.
  const tried = lines.length > 0 ? asked : asked.slice(0, 1)
  return tried.flatMap((step, at) => {
    const told = lines.length > 0 ? linksOf(lines[at] ?? '') : whole(answer)
    if (told === undefined) return []
    const spots = [step['on'], step['from'], step['to']].filter(isSpot)
    const byPlace = spots.some(Array.isArray)
    const does = String(step['do'])
    const by = byPlace ? 'by place' : spots.length > 0 ? 'by reference' : 'by itself'
    const links = unseen(known, window, spots) ?? told
    return [{ id: `${id}.${String(at + 1)}`, cell: `${does} ${by}`, links, window, does, byPlace }]
  })
}

/** Every step that was tried, with the evidence there is for each link of it. */
export function stepsOf(history: History): readonly Step[] {
  const known: Known = { refs: new Set(), windows: new Set(), pictured: new Set() }
  const steps = turnsIn(history).flatMap(({ asked, answer }) => {
    const tried = asked.command === 'act' ? triedIn(asked, answer, known) : []
    learns(known, answer)
    return tried
  })
  const recovers = ({ window, does }: Placed, one: Placed): boolean =>
    one.window === window && isSound(one) && (one.does === does || one.byPlace)
  return steps.map((tried, at) => {
    const { id, cell, links } = tried
    const later = isSound(tried) ? undefined : steps.slice(at + 1).find(one => recovers(tried, one))
    return { id, cell, links, ...(later && { recoveredBy: later.id }) }
  })
}

type Recorded = Readonly<{
  id: string
  fault?: string
  verdict: Readonly<{ compliant: boolean }>
}>
export const runOf = (record: Recorded, history: History): Run => ({
  task: record.id,
  passed: record.fault === undefined && record.verdict.compliant,
  ...(record.fault !== undefined && { fault: 'rig' as const }),
  steps: stepsOf(history),
})
