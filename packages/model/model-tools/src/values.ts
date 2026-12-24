import { generationTaken, type ModelProfileDefinition } from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type { ArgumentsOf } from './protocol.ts'

type Declared = ModelProfileDefinition<'generation'>['parameters'][number]
type Page = Pick<ArgumentsOf<'inspect'>['params'], 'values' | 'after' | 'limit'>

/** A list of values longer than this is shown by its start; the rest is asked for page by page. */
const LONG = 40
const SHOWN = 12
const PAGE = 100

/** What an inspect says a parameter takes, in the words a refusal uses, but the start alone of a long list of values. */
export function parameterTaken({ name, required, value }: Declared): string {
  const must = required ? 'required, ' : ''
  if (value.kind !== 'choice') return `${must}${generationTaken(value)}`
  if (value.values.length <= LONG) return `${must}one of ${value.values.join(', ')}`
  const values = value.values.slice(0, SHOWN)
  return `${must}one of ${String(value.values.length)} values: ${values.join(', ')}; for the rest inspect with values: "${name}" and after: "${String(values.at(-1))}"`
}

const listsOf = (definition: ModelProfileDefinition) =>
  definition.kind === 'generation'
    ? definition.parameters.flatMap(({ name, value }) =>
        value.kind === 'choice' ? [{ name, values: value.values }] : [],
      )
    : []

const wrong = (at: string, got: string | null, takes: string) =>
  fail<CallFailure>({
    kind: 'invalid',
    problems: [{ at, got: got === null ? null : given(got), takes }],
  })

/** One page of the values a parameter takes, after the last one of the page before. */
export function valuesPage(
  model: string,
  definition: ModelProfileDefinition,
  { values: asked, after, limit = PAGE }: Page,
): Outcome<Readonly<Record<string, unknown>>, CallFailure> {
  if (asked === undefined)
    return wrong('values', null, 'it names the parameter to list; after and limit go with it')
  const lists = listsOf(definition)
  const list = lists.find(({ name }) => name === asked)
  if (list === undefined) {
    const has = lists.length === 0 ? 'none' : `one for ${lists.map(each => each.name).join(', ')}`
    return wrong('values', asked, `${model} has no list of values for this; it has ${has}`)
  }
  const from = after === undefined ? 0 : list.values.indexOf(after) + 1
  if (after !== undefined && from === 0)
    return wrong('after', after, `it takes the last value of the page before; this is none of them`)
  const values = list.values.slice(from, from + limit)
  const last = values.at(-1)
  return succeed({
    model,
    parameter: asked,
    of: list.values.length,
    values,
    ...(from + limit < list.values.length && last !== undefined ? { next: last } : {}),
  })
}
