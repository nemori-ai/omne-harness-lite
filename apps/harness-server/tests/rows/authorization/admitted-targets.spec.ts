import { Context } from '@deepseek-ai/cordis'
import type { ToolActionGate, ToolGate } from '@omne-harness/tool-contract'
import { describe, expect, it } from 'vitest'
import {
  rememberAdmittedTarget,
  wasAdmittedTarget,
} from '../../../src/rows/authorization/admitted-targets.ts'

const adopted = (digest: string) => ({
  owner: '@omne-harness/assets',
  name: 'wordcount',
  revision: 'tool/wordcount',
  digest: `sha256:${digest.repeat(64)}`,
})
const asks: ToolGate = { id: 'run', title: 'Run', default: 'ask' }
const target = (digest: string, gate: ToolActionGate = { kind: 'gate', gate: asks }) => ({
  definition: adopted(digest),
  gate,
})
const call = (position: string) => ({ work: 'execution-1', position })

describe('what a Tools call was admitted to carry', () => {
  it('is the target of its last judging, for that call alone', () => {
    const ctx = new Context()
    const first = target('a')
    const second = target('b')
    expect(wasAdmittedTarget(ctx, call('1'), first, 'same-definition')).toBe(false)
    rememberAdmittedTarget(ctx, call('1'), first)
    expect(wasAdmittedTarget(ctx, call('1'), first, 'same-definition')).toBe(true)
    expect(wasAdmittedTarget(ctx, call('1'), second, 'same-definition')).toBe(false)
    expect(wasAdmittedTarget(ctx, call('2'), first, 'same-definition')).toBe(false)
    expect(
      wasAdmittedTarget(ctx, { work: 'execution-2', position: '1' }, first, 'same-definition'),
    ).toBe(false)
    rememberAdmittedTarget(ctx, call('1'), second)
    expect(wasAdmittedTarget(ctx, call('1'), first, 'same-definition')).toBe(false)
    expect(wasAdmittedTarget(ctx, call('1'), second, 'same-definition')).toBe(true)
  })

  it('is nothing for a call that was judged to carry no target, whatever its name stands for later', () => {
    const ctx = new Context()
    rememberAdmittedTarget(ctx, call('1'), target('a'))
    rememberAdmittedTarget(ctx, call('1'), null)
    expect(wasAdmittedTarget(ctx, call('1'), target('a'), 'same-definition')).toBe(false)
  })

  it('is kept apart for each tree, and forgets the oldest calls first', () => {
    const ctx = new Context()
    const kept = target('a')
    rememberAdmittedTarget(ctx, call('first'), kept)
    expect(wasAdmittedTarget(new Context(), call('first'), kept, 'same-definition')).toBe(false)
    for (let at = 0; at < 4096; at++) rememberAdmittedTarget(ctx, call(String(at)), kept)
    expect(wasAdmittedTarget(ctx, call('first'), kept, 'same-definition')).toBe(false)
    expect(wasAdmittedTarget(ctx, call('0'), kept, 'same-definition')).toBe(true)
    expect(wasAdmittedTarget(ctx, call('4095'), kept, 'same-definition')).toBe(true)
  })

  it('an entry of a source is the same while its command stands under the same gate, whatever else of its tool changed', () => {
    const ctx = new Context()
    const same = (now: ReturnType<typeof target>) =>
      wasAdmittedTarget(ctx, call('1'), now, 'same-gate')
    const gated = (change: Partial<ToolGate>): ToolActionGate => ({
      kind: 'gate',
      gate: { ...asks, ...change },
    })
    expect(same(target('a'))).toBe(false)
    rememberAdmittedTarget(ctx, call('1'), target('a'))
    expect(same(target('b'))).toBe(true)
    expect(same(target('b', gated({ title: 'Runs it' })))).toBe(true)
    expect(same(target('a', gated({ id: 'pay' })))).toBe(false)
    expect(same(target('a', gated({ ceiling: 'ask' })))).toBe(false)
    expect(same(target('a', gated({ targeted: true })))).toBe(false)
    expect(same(target('a', { kind: 'ungated' }))).toBe(false)
    expect(same({ ...target('a'), definition: { ...adopted('a'), name: 'other' } })).toBe(false)
  })

  it('a target that does not take its arguments is passed on to in that very definition only, for another may take them', () => {
    const ctx = new Context()
    rememberAdmittedTarget(ctx, call('1'), { ...target('a'), malformed: true })
    for (const match of ['same-definition', 'same-gate'] as const) {
      expect(wasAdmittedTarget(ctx, call('1'), target('a'), match)).toBe(true)
      expect(wasAdmittedTarget(ctx, call('1'), target('b'), match)).toBe(false)
    }
  })
})
