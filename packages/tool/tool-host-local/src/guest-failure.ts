import type { CallFailure } from '@omne-harness/tool-contract/provider'

type Raw = Readonly<Record<string, unknown>>
type Kind = 'invalid' | 'needs' | 'closed' | 'stale' | 'busy' | 'refused' | 'unknown'
type Form = Readonly<{
  text: readonly string[]
  maybe: readonly string[]
  shape: string
}>

/** The kinds a plugin may name, each with its words; a fault of its own it throws, and a denial is the host's to say. */
const FORMS: Readonly<Record<Kind, Form>> = {
  invalid: { text: [], maybe: [], shape: 'problems: [{ at, takes, got? }]' },
  needs: { text: ['why', 'first'], maybe: [], shape: 'why, first' },
  closed: { text: ['why'], maybe: ['instead'], shape: 'why, instead?' },
  stale: { text: ['why', 'read'], maybe: ['now'], shape: 'why, read, now?' },
  busy: { text: ['why'], maybe: [], shape: 'why, again: now | later' },
  refused: { text: ['by', 'words'], maybe: ['next'], shape: 'by, words, next?' },
  unknown: { text: ['what'], maybe: ['look'], shape: 'what, look?' },
}
const MORE: Readonly<Partial<Record<Kind, readonly string[]>>> = {
  invalid: ['problems'],
  busy: ['again'],
}
const WORDS_MAX = 1000
const PROBLEMS_MAX = 8

const isRecord = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isWords = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''
const isKind = (value: unknown): value is Kind =>
  typeof value === 'string' && Object.hasOwn(FORMS, value)

function kept(text: string): string {
  const points = [...text.trim()]
  return points.length <= WORDS_MAX ? text.trim() : `${points.slice(0, WORDS_MAX - 1).join('')}…`
}

const wrong = (kind: Kind, what: string): string =>
  `a failure of the kind ${kind} is { kind, ${FORMS[kind].shape} }: ${what}`

function problemsOf(given: unknown): Extract<CallFailure, { kind: 'invalid' }> | string {
  const listed: readonly unknown[] = Array.isArray(given) ? given : []
  if (listed.length === 0) return wrong('invalid', 'problems lists at least one')
  const problems = []
  for (const each of listed.slice(0, PROBLEMS_MAX)) {
    if (!isRecord(each) || !isWords(each['at']) || !isWords(each['takes']))
      return wrong('invalid', 'at names the place, takes says what it takes')
    const got = each['got']
    problems.push({
      at: kept(each['at']),
      got: isWords(got) ? kept(got) : null,
      takes: kept(each['takes']),
    })
  }
  const [first, ...rest] = problems
  return { kind: 'invalid', problems: [first as (typeof problems)[number], ...rest] }
}

/** The failure a function gave, or what is wrong with it. A tool that only reads leaves nothing in doubt. */
export function guestFailure(given: unknown, effect: 'read' | 'write'): CallFailure | string {
  if (!isRecord(given) || !isKind(given['kind']))
    return `failure is { kind, … }, the kind one of ${Object.keys(FORMS).join(', ')}`
  const { kind } = given
  const { text, maybe } = FORMS[kind]
  const known = new Set(['kind', ...text, ...maybe, ...(MORE[kind] ?? [])])
  const extra = Object.keys(given).find(key => !known.has(key))
  if (extra !== undefined) return wrong(kind, `it has no ${extra}`)
  const missing = text.find(key => !isWords(given[key]))
  if (missing !== undefined) return wrong(kind, `${missing} is a text`)
  const unfit = maybe.find(key => given[key] !== undefined && !isWords(given[key]))
  if (unfit !== undefined) return wrong(kind, `${unfit} is a text, or left out`)
  if (kind === 'invalid') return problemsOf(given['problems'])
  if (kind === 'unknown' && effect === 'read')
    return 'a tool that only reads changes nothing, so it has no failure of the kind unknown'
  const again = given['again']
  if (kind === 'busy' && again !== 'now' && again !== 'later')
    return wrong(kind, 'again is now or later')
  const words = [
    ...text.map(key => [key, kept(given[key] as string)]),
    ...maybe.map(key => [key, isWords(given[key]) ? kept(given[key]) : null]),
  ]
  return {
    kind,
    ...Object.fromEntries(words),
    ...(kind === 'busy' ? { again } : {}),
  } as CallFailure
}
