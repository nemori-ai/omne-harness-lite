import { isLasting } from '@omne-harness/canonical-json/record'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { describe, expect, it } from 'vitest'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import { judgeFixedToolRequest, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { once } from '../src/shape.ts'
import { adoption, commandsDefinition, evidence, functionDefinition } from './tool-values.ts'

function ok<T>(outcome: Readonly<{ ok: T }> | Readonly<{ failure: unknown }>): T {
  if ('failure' in outcome) throw new Error(JSON.stringify(outcome.failure))
  return outcome.ok
}

const request = (definition = functionDefinition()): FixedToolRequest => ({
  availability: {
    kind: 'available',
    definition,
    executor: adoption('exec'),
    layer: { kind: 'official' },
  },
  invocation: { kind: 'direct', source: evidence('source') },
  command: null,
  arguments: { original: '{}', effective: '{}', complete: true },
  label: { intent: null, tool: definition.name, command: null, preview: '' },
  settings: adoption('settings'),
  context: adoption('context'),
  workspace: null,
  requesterScope: ok(decodeScopeRef({ ref: 'scope-1', parent: { ref: 'scope-0' } })),
  resources: [adoption('resource')],
  scope: { owner: 'scope-owner', key: 'scope-1', grant: evidence('grant') },
  consumer: { owner: 'consumer', work: 'work-1', position: 'position-1', purpose: 'tool-result' },
  batchDecision: null,
  mode: 'foreground',
  limits: { concurrency: 1, scopeBudget: null, foregroundMs: 0, backgroundAfterMs: null },
})

describe('a value a judgment answered', () => {
  it.each([
    ['function', functionDefinition],
    ['commands', commandsDefinition],
  ] as const)('is frozen through: a %s definition', (_kind, make) => {
    expect(isLasting(ok(judgeToolDefinition(make())))).toBe(true)
  })

  it('is frozen through: a fixed request', () => {
    expect(isLasting(ok(judgeFixedToolRequest(request())))).toBe(true)
  })

  it('answers itself when it is judged again, and stays itself inside a request', () => {
    const definition = ok(judgeToolDefinition(functionDefinition()))
    expect(ok(judgeToolDefinition(definition))).toBe(definition)
    const fixed = ok(judgeFixedToolRequest(request(definition)))
    expect(fixed.availability.definition).toBe(definition)
    expect(ok(judgeFixedToolRequest(fixed))).toBe(fixed)
  })

  it('lends its answer to no other value: a copy with one field changed is judged in full', () => {
    const fixed = ok(judgeFixedToolRequest(request()))
    const twin = Object.freeze({ ...fixed })
    expect(ok(judgeFixedToolRequest(twin))).toEqual(fixed)
    expect(judgeFixedToolRequest(Object.freeze({ ...fixed, mode: 'sideways' }))).toHaveProperty(
      'failure.field',
      'mode',
    )
    const definition = Object.freeze({ ...fixed.availability.definition, extra: 1 })
    expect(judgeToolDefinition(definition)).toHaveProperty('failure.reason', 'unknown-field')
  })
})

describe('a check that answers once', () => {
  const judging = (made: () => object) => {
    const told: unknown[] = []
    let judged = 0
    const check = once<object>(
      value => {
        judged += 1
        return value === 'bad' ? { failure: { field: '', reason: 'type' } } : { ok: made() }
      },
      value => void told.push(value),
    )
    return { check, told, judged: () => judged }
  }

  it('knows its answer again only when the answer can never change', () => {
    const lasting = judging(() => Object.freeze({ a: 1 }))
    const first = ok(lasting.check({}, ''))
    expect(ok(lasting.check(first, ''))).toBe(first)
    expect([lasting.judged(), lasting.told]).toEqual([1, [first]])
    const open = judging(() => ({ a: 1 }))
    const loose = ok(open.check({}, ''))
    expect(ok(open.check(loose, ''))).not.toBe(loose)
    expect([open.judged(), open.told]).toEqual([2, []])
  })

  it('judges what is no object, and passes a refusal on', () => {
    const { check, told } = judging(() => Object.freeze({}))
    expect(check('bad', '')).toEqual({ failure: { field: '', reason: 'type' } })
    expect(check(null, '')).toHaveProperty('ok')
    expect(told).toHaveLength(1)
  })
})
