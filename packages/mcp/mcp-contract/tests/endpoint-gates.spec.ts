import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { misfit } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import {
  endpointGatesOf,
  endpointGatesShape,
  gateOfAction,
  governedGatesOf,
  INVOKE_GATE,
} from '../src/endpoint-gates.ts'

const LIMITS = {
  maxBytes: 200_000,
  maxDepth: 16,
  maxItems: 10_000,
  maxMembers: 1000,
  maxStringLength: 1000,
  maxNumberLength: 20,
}
function json(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}
const look = { id: 'look', title: '查菜单', actions: ['menu', 'price'] }
const pay = {
  id: 'pay',
  title: '付钱',
  description: '每次付钱之前。',
  actions: ['pay'],
  ceiling: 'ask',
}
const read = (gates: unknown, taken: readonly string[] = ['target']) =>
  endpointGatesOf(json(gates), taken)

describe('the gates a body divides its actions by', () => {
  it('are read as written, and a body without them has none', () => {
    expect(endpointGatesOf(undefined, [])).toBeUndefined()
    expect(read([look, pay])).toEqual([look, pay])
    expect(misfit(endpointGatesShape, [look, pay])).toBeNull()
  })

  it('invoke needs nothing but its id, may have a title and a ceiling, and names no action', () => {
    expect(read([{ id: 'invoke' }])).toEqual([{ id: 'invoke', title: INVOKE_GATE.title }])
    expect(read([{ id: 'invoke', title: '下单', ceiling: 'ask' }])).toEqual([
      { id: 'invoke', title: '下单', ceiling: 'ask' },
    ])
    expect(read([{ id: 'invoke', actions: ['menu'] }])).toBe('invalid')
  })

  it.each([
    ['no list', look],
    ['an empty list', []],
    ['a gate that is not an object', ['look']],
    ['a field no gate has', [{ ...look, default: 'auto' }]],
    ['no id', [{ title: '查', actions: ['menu'] }]],
    ['an id that is not a gate id', [{ ...look, id: 'Look' }]],
    ['an id of 49 characters', [{ ...look, id: 'a'.repeat(49) }]],
    ['no title', [{ id: 'look', actions: ['menu'] }]],
    ['a title of spaces', [{ ...look, title: ' ' }]],
    ['a title of two lines', [{ ...look, title: '查\n菜单' }]],
    ['a description of two lines', [{ ...look, description: 'a\nb' }]],
    ['a description that is not text', [{ ...look, description: 1 }]],
    ['no actions', [{ id: 'look', title: '查' }]],
    ['an empty list of actions', [{ ...look, actions: [] }]],
    ['one action that is not a name among others', [{ ...look, actions: ['menu', ''] }]],
    ['an action twice in one gate', [{ ...look, actions: ['menu', 'menu'] }]],
    ['an action in two gates', [look, { ...pay, actions: ['menu'] }]],
    ['one id twice', [look, { ...look, actions: ['other'] }]],
    ['the name of a setting of the endpoint', [{ ...look, id: 'target' }]],
    ['a ceiling that is not ask', [{ ...look, ceiling: 'auto' }]],
    ['257 actions', [{ ...look, actions: Array.from({ length: 257 }, (_, at) => `a${at}`) }]],
    [
      '17 gates',
      Array.from({ length: 17 }, (_, at) => ({ ...look, id: `g${at}`, actions: [`a${at}`] })),
    ],
  ])('%s is no division', (_, gates) => {
    expect(read(gates)).toBe('invalid')
  })

  it('takes 16 gates, 256 actions and an id of 48 characters', () => {
    const many = Array.from({ length: 16 }, (_, at) => ({
      ...look,
      id: `g${at}`,
      actions: [`a${at}`],
    }))
    expect(read(many)).toHaveLength(16)
    const actions = Array.from({ length: 256 }, (_, at) => `a${at}`)
    expect(read([{ ...look, id: 'a'.repeat(48), actions }])).toHaveLength(1)
  })
})

describe('the permissions an endpoint has', () => {
  it('is one when nothing is divided, and it covers every action', () => {
    const one = { ...INVOKE_GATE, default: 'ask' }
    expect(governedGatesOf({})).toEqual([one])
    expect(gateOfAction({}, 'menu')).toBe('invoke')
  })

  it('is invoke first and then each gate, all asked by default; what no gate names, now or later, is under invoke', () => {
    const divided = { gates: [look, pay] } as const
    expect(governedGatesOf(divided as never)).toEqual([
      {
        id: 'invoke',
        title: INVOKE_GATE.title,
        description: '{name} 的其余动作都按这一项放行，包括对端以后新加的。',
        default: 'ask',
      },
      { id: 'look', title: '查菜单', description: '管 {name} 的 menu、price。', default: 'ask' },
      { id: 'pay', title: '付钱', description: '每次付钱之前。', default: 'ask', ceiling: 'ask' },
    ])
    const under = ['price', 'pay', 'added-later'].map(action =>
      gateOfAction(divided as never, action),
    )
    expect(under).toEqual(['look', 'pay', 'invoke'])
  })

  it('an action is found under the gate that names it past one that names none', () => {
    const gates = [{ id: 'invoke', title: '其余', ceiling: 'ask' as const }, look]
    expect(gateOfAction({ gates }, 'menu')).toBe('look')
    expect(gateOfAction({ gates }, 'order')).toBe('invoke')
  })

  it('is invoke as the body words it, wherever it stands in the body', () => {
    const invoke = { id: 'invoke', title: '下单', ceiling: 'ask' }
    const [first, second, ...more] = governedGatesOf({ gates: [look, invoke] } as never)
    expect(first).toMatchObject({ id: 'invoke', title: '下单', ceiling: 'ask' })
    expect(second?.id).toBe('look')
    expect(more).toEqual([])
  })
})
