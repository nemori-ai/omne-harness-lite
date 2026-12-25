import { given, type CallProblem } from './call-failure.ts'

/** An issue as a schema library reports it; read by its shape, so that no library is named here. */
export type ArgumentIssue = Readonly<{
  code?: string | undefined
  path: readonly PropertyKey[]
  message: string
  expected?: unknown
  values?: readonly unknown[] | undefined
  keys?: readonly string[] | undefined
  minimum?: unknown
  maximum?: unknown
  origin?: unknown
  errors?: readonly (readonly ArgumentIssue[])[] | undefined
}>

const TOLD_AT_MOST = 8
const GIVEN_AT_MOST = 80
const NOTHING = Symbol('nothing there')

const nameOf = (path: readonly PropertyKey[]): string =>
  path.reduce<string>(
    (name, part) =>
      typeof part === 'number'
        ? `${name}[${String(part)}]`
        : name === ''
          ? String(part)
          : `${name}.${String(part)}`,
    '',
  ) || 'the arguments'

function valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
  let at = value
  for (const part of path) {
    if (typeof at !== 'object' || at === null || !Object.hasOwn(at, part)) return NOTHING
    at = Reflect.get(at, part)
  }
  return at
}

function shown(value: unknown): string {
  if (Array.isArray(value)) return `a list of ${String(value.length)}`
  if (typeof value === 'object' && value !== null)
    return `an object with ${Object.keys(value).slice(0, 6).join(', ') || 'no fields'}`
  const text = given(value)
  return text.length <= GIVEN_AT_MOST ? text : `${text.slice(0, GIVEN_AT_MOST)}…`
}

const KINDS: Readonly<Record<string, string>> = {
  string: 'text in quotes',
  number: 'a number',
  int: 'a whole number',
  boolean: 'true or false',
  array: 'a list',
  object: 'an object',
  record: 'an object',
}
const listed = (values: readonly unknown[]): string =>
  values.length === 1 ? given(values[0]) : `one of ${values.map(given).join(', ')}`

const UNITS: Readonly<Record<string, string>> = {
  string: ' characters',
  array: ' items',
  set: ' items',
}

function takes(issue: ArgumentIssue): string {
  const unit = UNITS[String(issue.origin)] ?? ''
  switch (issue.code) {
    case 'invalid_type':
      return `it takes ${KINDS[String(issue.expected)] ?? String(issue.expected)}`
    case 'invalid_value':
      return `it takes ${listed(issue.values ?? [])}`
    case 'too_big':
      return `it takes at most ${String(issue.maximum)}${unit}`
    case 'too_small':
      return `it takes at least ${String(issue.minimum)}${unit}`
    default:
      return issue.message
  }
}

/** Of several shapes a value may have, the one it comes nearest to: its faults lie deepest, and are fewest. */
function nearest(branches: readonly (readonly ArgumentIssue[])[]): readonly ArgumentIssue[] {
  const depth = (issues: readonly ArgumentIssue[]) =>
    Math.max(0, ...issues.map(issue => issue.path.length))
  return [...branches].sort((a, b) => depth(b) - depth(a) || a.length - b.length)[0] ?? []
}

function* problems(
  issues: readonly ArgumentIssue[],
  value: unknown,
  under: readonly PropertyKey[] = [],
): Generator<CallProblem> {
  for (const issue of issues) {
    const path = [...under, ...issue.path]
    if (issue.code === 'invalid_union' && issue.errors !== undefined && issue.errors.length > 0) {
      yield* problems(nearest(issue.errors), value, path)
      continue
    }
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys ?? [])
        yield {
          at: nameOf([...path, key]),
          got: null,
          takes: 'there is no such field here; leave it out',
        }
      continue
    }
    const there = valueAt(value, path)
    yield there === NOTHING
      ? { at: nameOf(path), got: null, takes: `it is missing; ${takes(issue)}` }
      : { at: nameOf(path), got: shown(there), takes: takes(issue) }
  }
}

/** Every fault of the arguments at once: where it is, what stood there, what it takes. */
export function argumentProblems(
  issues: readonly ArgumentIssue[],
  value: unknown,
): readonly [CallProblem, ...CallProblem[]] {
  const all = [...problems(issues, value)]
  const [
    first = { at: 'the arguments', got: shown(value), takes: 'they do not fit the command' },
    ...rest
  ] = all
  const more = all.length - TOLD_AT_MOST
  return more <= 0
    ? [first, ...rest]
    : [
        first,
        ...rest.slice(0, TOLD_AT_MOST - 1),
        { at: 'and more', got: null, takes: `${String(more)} other faults` },
      ]
}
