import type { JsonValue } from '@omne-harness/json-text'
import type { Shape } from '@omne-harness/shape'
import { isActionName } from './brands.ts'
import { hasOnly, isObject, itemsOf, member, textOf } from './json.ts'
import type { EndpointDefinition, EndpointGate } from './values.ts'

export const INVOKE_GATE = Object.freeze({
  id: 'invoke',
  title: '调用这个接入点的动作',
  description: '{name} 列出的每个动作都按这一项放行。',
})
const REST = '{name} 的其余动作都按这一项放行，包括对端以后新加的。'

const MAX_GATES = 16
const MAX_ACTIONS = 256
const MEMBERS = ['id', 'title', 'description', 'actions', 'ceiling'] as const
const GATE_ID = /^[a-z][a-z0-9-]{0,47}$/u

const oneLine = (text: string | undefined): text is string =>
  text !== undefined && text.trim() !== '' && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)

function actionsOf(value: JsonValue | undefined): readonly string[] | undefined {
  const names = itemsOf(value)?.map(textOf)
  return names !== undefined &&
    names.length > 0 &&
    names.length <= MAX_ACTIONS &&
    names.every(isActionName) &&
    new Set(names).size === names.length
    ? names
    : undefined
}

function gateOf(value: JsonValue): EndpointGate | undefined {
  if (!isObject(value) || !hasOnly(value, MEMBERS)) return undefined
  const [id, description, ceiling] = ['id', 'description', 'ceiling'].map(key => member(value, key))
  const invoke = textOf(id) === INVOKE_GATE.id
  const given = member(value, 'title')
  const title = invoke && given === undefined ? INVOKE_GATE.title : textOf(given)
  const name = textOf(id)
  const actions = actionsOf(member(value, 'actions'))
  const named = invoke ? member(value, 'actions') === undefined : actions !== undefined
  if (name === undefined || !GATE_ID.test(name) || !oneLine(title) || !named) return undefined
  if (description !== undefined && !oneLine(textOf(description))) return undefined
  if (ceiling !== undefined && textOf(ceiling) !== 'ask') return undefined
  return {
    id: name,
    title,
    ...(description === undefined ? {} : { description: textOf(description) as string }),
    ...(actions === undefined ? {} : { actions }),
    ...(ceiling === undefined ? {} : { ceiling: 'ask' }),
  }
}

/** The gates a body divides its actions by; `taken` are the names its settings already have. */
export function endpointGatesOf(
  value: JsonValue | undefined,
  taken: readonly string[],
): readonly EndpointGate[] | 'invalid' | undefined {
  if (value === undefined) return undefined
  const items = itemsOf(value)
  if (items === undefined || items.length === 0 || items.length > MAX_GATES) return 'invalid'
  const gates = items.map(gateOf).filter(gate => gate !== undefined)
  const ids = gates.map(gate => gate.id)
  const actions = gates.flatMap(gate => gate.actions ?? [])
  const apart =
    new Set([...taken, ...ids]).size === taken.length + ids.length &&
    new Set(actions).size === actions.length
  return gates.length === items.length && apart ? gates : 'invalid'
}

export type GovernedGate = Readonly<{
  id: string
  title: string
  description: string
  default: 'ask'
  ceiling?: 'ask'
}>

/** Every gate of an endpoint as a permission, `invoke` first: asked by default, and no wider than its ceiling. */
export function governedGatesOf({
  gates = [],
}: Pick<EndpointDefinition, 'gates'>): readonly GovernedGate[] {
  const divided = gates.filter(gate => gate.id !== INVOKE_GATE.id)
  const rest = gates.find(gate => gate.id === INVOKE_GATE.id)
  const described = (gate: EndpointGate, says: string): GovernedGate => ({
    id: gate.id,
    title: gate.title,
    description: gate.description ?? says,
    default: 'ask',
    ...(gate.ceiling === undefined ? {} : { ceiling: gate.ceiling }),
  })
  return [
    described(
      rest ?? { id: INVOKE_GATE.id, title: INVOKE_GATE.title },
      divided.length === 0 ? INVOKE_GATE.description : REST,
    ),
    ...divided.map(gate => described(gate, `管 {name} 的 ${(gate.actions ?? []).join('、')}。`)),
  ]
}

/** The gate one action is under: the one that names it, else `invoke`. */
export const gateOfAction = (
  { gates = [] }: Pick<EndpointDefinition, 'gates'>,
  action: string,
): string => gates.find(gate => gate.actions?.includes(action))?.id ?? INVOKE_GATE.id

const text: Shape = { kind: 'text' }
export const endpointGatesShape: Shape = {
  kind: 'array',
  nonempty: true,
  max: MAX_GATES,
  item: {
    kind: 'object',
    fields: {
      id: {
        shape: {
          kind: 'pattern',
          pattern: GATE_ID.source,
          says: 'lower-case letters, digits and -; invoke is every action no other gate names',
        },
      },
      title: {
        shape: text,
        optional: true,
        says: 'one line for the person; only invoke has its own',
      },
      description: { shape: text, optional: true },
      actions: {
        optional: true,
        says: 'the actions under this gate, each in one gate alone; invoke names none',
        shape: { kind: 'array', nonempty: true, max: MAX_ACTIONS, item: text },
      },
      ceiling: {
        shape: { kind: 'literal', values: ['ask'] },
        optional: true,
        says: 'each call asks the person, also in a session that skips asking; for what spends or cannot be undone',
      },
    },
  },
}
