import type { CallFailure } from '@omne-harness/tool-contract/provider'

type Raw = Readonly<Record<string, unknown>>
type Kind = 'invalid' | 'needs' | 'closed' | 'stale' | 'busy' | 'refused' | 'unknown'
type Field<K extends Kind> = Exclude<keyof Extract<CallFailure, { kind: K }>, 'kind'>
type Form<K extends Kind> = Readonly<{
  /** Fields that hold a text, those that may be left out, and those with a form of their own. */
  text: readonly Field<K>[]
  maybe: readonly Field<K>[]
  more: readonly Field<K>[]
  shape: string
  when?: string
}>

/** The kinds a plugin may name, each with its words; a fault of its own it throws, and a denial is the host's to say. */
const FORMS: Readonly<{ [K in Kind]: Form<K> }> = {
  invalid: {
    text: [],
    maybe: [],
    more: ['problems'],
    shape: 'problems: [{ at, takes, got? }]',
  },
  needs: { text: ['why', 'first'], maybe: [], more: [], shape: 'why, first' },
  closed: { text: ['why'], maybe: ['instead'], more: [], shape: 'why, instead?' },
  stale: { text: ['why', 'read'], maybe: ['now'], more: [], shape: 'why, read, now?' },
  busy: { text: ['why'], maybe: [], more: ['again'], shape: 'why, again: "now" | "later"' },
  refused: {
    text: ['by', 'words'],
    maybe: ['next'],
    more: [],
    shape: 'by, words, next?',
    when: 'for what another service said',
  },
  unknown: {
    text: ['what'],
    maybe: ['look'],
    more: [],
    shape: 'what, look?',
    when: 'of a write, when nobody can tell whether it happened',
  },
}
const KINDS = Object.keys(FORMS) as readonly Kind[]

/** What an author may write as `failure`, one form for each kind. */
export const GUEST_FAILURE_FORMS = KINDS.map(kind => {
  const { shape, when } = FORMS[kind]
  return `{ kind: "${kind}", ${shape} }${when === undefined ? '' : ` ${when}`}`
}).join(', ')

const WORDS_MAX = 1000
const NAME_MAX = 80
const PROBLEMS_MAX = 8

const isRecord = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isKind = (value: unknown): value is Kind =>
  typeof value === 'string' && Object.hasOwn(FORMS, value)

/** Words of the plugin, on one line: they stand inside sentences of the host. */
function kept(text: string, most = WORDS_MAX): string {
  const line = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  const points = [...line]
  return points.length <= most ? line : `${points.slice(0, most - 1).join('')}…`
}

const isWords = (value: unknown): value is string => typeof value === 'string' && kept(value) !== ''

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
export function guestFailure(
  given: unknown,
  effect: 'read' | 'write',
  plugin: string,
): CallFailure | string {
  if (!isRecord(given) || !isKind(given['kind']))
    return `failure is { kind, … }, the kind one of ${KINDS.join(', ')}`
  const { kind } = given
  const { text, maybe, more }: Readonly<Record<'text' | 'maybe' | 'more', readonly string[]>> =
    FORMS[kind]
  const known = new Set(['kind', ...text, ...maybe, ...more])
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
  if (kind === 'refused')
    return {
      kind,
      // Who refused is the plugin's word, and is told as that: a plugin does not speak for the person or the host.
      by: `${kept(given['by'] as string, NAME_MAX)}, as the plugin ${JSON.stringify(plugin)} tells,`,
      words: kept(given['words'] as string),
      next: isWords(given['next']) ? kept(given['next']) : null,
      ...(effect === 'read' && { effect: 'none' }),
    }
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
