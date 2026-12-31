import {
  judgeMember,
  reasonText,
  type Member,
  type PointRules as JudgedRules,
  type Target,
} from '@omne-harness/plugin-protocol'
import type { Admission, PointRules } from './port.ts'

const FIELD_SAMPLE: Readonly<Record<string, unknown>> = {
  string: 'x',
  number: 1,
  boolean: true,
  function: () => undefined,
  object: {},
  array: [],
}

type FieldEntry = Readonly<{ name: string; kind: string }>

const fieldEntries = (
  fields: JudgedRules['item']['fields'] | readonly FieldEntry[],
): readonly FieldEntry[] =>
  Array.isArray(fields)
    ? (fields as readonly FieldEntry[])
    : Object.entries(fields as Readonly<Record<string, string>>).map(([name, kind]) => ({
        name,
        kind,
      }))

const probeOf = (way: 'data' | 'directory' | 'code', rules: JudgedRules): Omit<Member, 'point'> => {
  const keyed = rules.arity === 'keyed-one' || rules.arity === 'keyed-list'
  const key = keyed ? 'k' : ''
  if (way === 'directory') return { key, directory: 'd' } as Omit<Member, 'point'>
  if (way === 'code') return { key, module: 'm.js', export: 'm' } as Omit<Member, 'point'>
  const sample = Object.fromEntries(
    fieldEntries(rules.item.fields).map(field => [field.name, FIELD_SAMPLE[field.kind] ?? 'x']),
  )
  return { key, data: sample } as Omit<Member, 'point'>
}

const judgedRules = (rules: PointRules): JudgedRules => ({
  arity: rules.arity,
  binding: rules.binding,
  item: {
    kind: rules.item.kind,
    fields: Object.fromEntries(
      rules.item.fields.map(field => [field.name, field.kind]),
    ) as JudgedRules['item']['fields'],
    ...(typeof rules.item.shape === 'object' && { shape: rules.item.shape }),
  },
  ...(typeof rules.keyShape === 'object' && { keyShape: rules.keyShape }),
  ...(rules.scopes !== undefined && { scopes: rules.scopes }),
})

/** What is known of the point besides what is shown of it: the category it is of, or the rules it is judged by. */
type Known = Readonly<{ target?: Target; rules?: JudgedRules; optional?: true }>

/** Whether a plugin may put on a point, and in which way: a member of the kind the point takes is judged as a real one is. */
export function admissionAt(
  name: string,
  rules: PointRules,
  form: boolean,
  { target: known, rules: own, optional }: Known = {},
): Admission {
  const target: Target = known ?? { kind: 'point', rules: own ?? judgedRules(rules), form }
  const way =
    target.kind === 'category'
      ? target.takes === 'none'
        ? 'directory'
        : target.takes
      : rules.item.kind === 'data'
        ? 'data'
        : 'code'
  const probe = target.kind === 'point' ? target.rules : judgedRules(rules)
  const judged = judgeMember(target, { point: name, ...probeOf(way, probe) } as Member)
  if (judged.kind === 'not' && judged.reason.kind !== 'misfit')
    return { open: false, reason: reasonText(judged.reason) }
  return { open: true, way, ...(optional && { optional }) }
}
