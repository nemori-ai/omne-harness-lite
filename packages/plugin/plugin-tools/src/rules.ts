import type { Contract } from '@omne-harness/dynamis'
import { describe, type Shape } from '@omne-harness/shape'
import type { Admission, ClientPoint, PointRules } from './port.ts'
import { readShape } from './ports-shown.ts'
import { columns } from './text.ts'

const ARITY: Readonly<Record<PointRules['arity'], string>> = {
  one: 'one item',
  list: 'a list',
  'keyed-one': 'one per key',
  'keyed-list': 'a list per key',
}
const RESOLVE: Readonly<Record<PointRules['resolve'], string>> = {
  conflict: 'two different items in one place are a conflict and neither is used',
  'most-specific':
    'among several, the most specific scope wins; two at the same scope are a conflict',
}
const ITEM: Readonly<Record<PointRules['item']['kind'], string>> = {
  data: 'data',
  pure: 'a pure function',
  effect: 'a function with effects',
}
const NAMES_SHOWN = 200
const TOP_HANDED_INNER = 6
const INSIDE = /ask for (.+) to see inside/u

const shown = <K extends string>(name: K, declared: unknown): { [P in K]?: Shape } => {
  const shape = readShape(declared)
  return shape === undefined ? {} : ({ [name]: shape } as { [P in K]?: Shape })
}

/** A server contract in the one shape both trees are shown in. */
export const rulesOf = (contract: Contract): PointRules => ({
  arity: contract.arity,
  keyFrom: contract.keyFrom,
  key: contract.key,
  gives: contract.gives,
  item: {
    kind: contract.item.kind,
    fields: Object.keys(contract.item.fields)
      .sort()
      .map(name => ({ name, kind: contract.item.fields[name] as string })),
    ...shown('shape', contract.item.shape),
  },
  ...shown('keyShape', contract.keyShape),
  ...(contract.trial !== undefined && { trial: contract.trial }),
  resolve: contract.resolve,
  binding: contract.binding,
  onError: contract.onError,
  version: contract.version,
  revision: contract.revision,
  example: contract.example ?? null,
  ...(contract.scopes !== undefined && contract.scopes !== 'all' && { scopes: contract.scopes }),
})

const pointHead = (name: string, side: string, rules: PointRules): string =>
  `${name}   point, ${side}   v${rules.version}.${rules.revision}`

function rulesLines(name: string, rules: PointRules): string[] {
  const keyed = rules.arity.startsWith('keyed')
  const fields = rules.item.fields.map(field => `${field.name} (${field.kind})`)
  const shape = readShape(rules.item.shape)
  const full = shape !== undefined && shape.kind !== 'json'
  return [
    keyed ? `key: ${rules.key}` : `key: none; the point holds ${ARITY[rules.arity]}`,
    ...(rules.keyFrom === null ? [] : [`keys from: ${rules.keyFrom}`]),
    `holds: ${ARITY[rules.arity]}; ${RESOLVE[rules.resolve]}`,
    `may change: ${rules.binding === 'run' ? 'while running' : 'only when the application is built'}`,
    `a member gives: ${ITEM[rules.item.kind]}${full || fields.length === 0 ? '' : `. fields: ${fields.join(', ')}`}`,
    ...declared(name, rules, full ? shape : undefined),
    `the host gives it: ${rules.gives}`,
    `when it throws: ${rules.onError}`,
    ...(rules.trial === undefined ? [] : [`how to try one: ${rules.trial}`]),
  ]
}

function declared(name: string, rules: PointRules, shape: Shape | undefined): string[] {
  const keyShape = readShape(rules.keyShape)
  if (shape === undefined && keyShape === undefined) return []
  const written =
    shape === undefined
      ? []
      : [
          'what a member is, to every field:',
          ...describe(shape, { depth: 2 }).map(line => {
            const more = INSIDE.exec(line)?.[1]
            if (more === undefined) return `  ${line}`
            const places = more.split(', ').map(place => `${name}/${place}`)
            return `  more inside: show ${places.join(', show ')}`
          }),
        ]
  return [
    ...written,
    ...(keyShape === undefined
      ? []
      : ['what a key is:', ...describe(keyShape, { depth: 2 }).map(line => `  ${line}`)]),
  ]
}

/** One place inside a member of a point, asked for by its path: that place alone, a level deeper than the whole shows. */
export function placeLines(name: string, rules: PointRules, at: readonly string[]): string[] {
  const shape = readShape(rules.item.shape)
  if (shape === undefined)
    return [`${name} declares no shape to look inside: show ${name} says all there is.`]
  const tops = shape.kind === 'object' ? Object.keys(shape.fields) : []
  const written = describe(shape, { depth: 4, at })
  const absent = written.length === 1 && written[0]!.endsWith('no place of this name')
  return [
    `${name}   one place inside a member`,
    ...written,
    ...(absent && tops.length > 0 ? [`the places of a member: ${tops.join(', ')}`] : []),
    `the whole member: show ${name}`,
  ]
}

export type Form = Readonly<{ gives: string; example: string }>

function handedText(handed: readonly string[]): string {
  const tops = handed.filter(name => !name.includes('.'))
  return tops
    .map(top => {
      const inner = handed
        .filter(name => name.startsWith(`${top}.`))
        .map(name => name.slice(top.length + 1))
      if (inner.length === 0) return top
      if (inner.length <= TOP_HANDED_INNER) return `${top} (${inner.join(', ')})`
      const head = inner.slice(0, TOP_HANDED_INNER).join(', ')
      return `${top} (${head}, and ${String(inner.length - TOP_HANDED_INNER)} more: show ${top}.<name>)`
    })
    .join('; ')
}

function categoryExample(point: string, way: string, category: string): string {
  const what = way === 'data' ? '"data":{}' : '"directory":"<name>"'
  return [
    `{"point":"${point}","key":"<name>",${what}}`,
    `<name> is the name it is published under. What one ${category} holds, with OmneExtensions among your tools: help with name publish and category ${category}.`,
  ].join('\n')
}

const givesText = (
  way: Extract<Admission, { open: true }>['way'],
  form: Form | undefined,
): string =>
  way === 'directory'
    ? 'a directory'
    : way === 'code' && form !== undefined
      ? 'code, or data the form takes'
      : way

const PLUGIN_MANIFEST_LINE =
  'plugin.json: {"schema":1,"name":"<name>","summary":"...","client":{"members":[...]},"server":{"members":[...]}} (no help call needed)'

const OPTIONAL_LINE =
  'optional: another plugin declares this point. A member of your plugin here may write "optional": true: while this point is absent, or when it does not take that member, only that member is left out and the rest of your plugin is in effect.'

function admissionLines(
  name: string,
  admission: Admission | undefined,
  rules: PointRules,
  form: Form | undefined,
  handed: readonly string[] | string | undefined,
  extra: readonly string[] = [],
): string[] {
  if (admission?.open === false) return [`plugins: closed. ${admission.reason}`]
  const example =
    admission?.category === undefined
      ? (form?.example ?? rules.example ?? null)
      : categoryExample(name, admission.way, admission.category)
  return [
    ...(admission === undefined
      ? []
      : [
          `plugins: open. A member gives ${givesText(admission.way, form)}.`,
          ...(admission.category === undefined ? [PLUGIN_MANIFEST_LINE] : []),
          ...(admission.optional === true ? [OPTIONAL_LINE] : []),
        ]),
    ...(form === undefined ? [] : [`your code gives back: ${form.gives}`]),
    ...(admission?.way !== 'code' || handed === undefined || handed.length === 0
      ? []
      : typeof handed === 'string'
        ? [handed]
        : [`your code is called with one object: ${handedText(handed)}`]),
    ...extra,
    ...(example === null
      ? []
      : ['a member, to copy:', ...example.split('\n').map(line => `  ${line}`)]),
  ]
}

export function dataKeyLines(keys: NonNullable<ClientPoint['dataKeys']>): string[] {
  const sorted = [...keys].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  )
  const shown = sorted.slice(0, NAMES_SHOWN)
  return [
    `names its data may use (${keys.length}), with the value now:`,
    ...columns(
      shown.map(key => (key.now === null ? [`  ${key.name}`] : [`  ${key.name}`, key.now])),
    ),
    ...(sorted.length > NAMES_SHOWN ? [`  and ${sorted.length - NAMES_SHOWN} more`] : []),
  ]
}

/** The text find matches a point against: its name, its summary and its rules. */
export const pointText = (
  name: string,
  summary: string,
  rules: PointRules | undefined,
  keys: ClientPoint['dataKeys'] = [],
): string =>
  [
    name,
    summary,
    ...(rules === undefined ? [] : [rules.key, rules.gives, rules.example ?? '']),
    ...keys.map(key => key.name),
  ].join(' ')

/** One point as both trees print it: its head, what it is for, its rules, and whether and how a plugin puts there. */
export function pointLines(
  head: Readonly<{ name: string; side: string; summary: string }>,
  rules: PointRules,
  admission: Admission | undefined,
  form: Form | undefined,
  handed: readonly string[] | string | undefined,
  extra: readonly string[] = [],
): string[] {
  return [
    pointHead(head.name, head.side, rules),
    head.summary,
    ...rulesLines(head.name, rules),
    ...admissionLines(head.name, admission, rules, form, handed, extra),
  ]
}
