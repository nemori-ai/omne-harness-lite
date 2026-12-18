import { judgeMessage, type Message } from '@omne-harness/message'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import {
  asReminder,
  chainOf,
  graphOf,
  handedExecution,
  loopOf,
} from '../../../src/rows/session-provider/continuity-handoff.ts'

const ORIGIN = 'a'.repeat(64)
const FIRST = 'b'.repeat(64)
const basis = { owner: 'laws', record: 'loop', revision: '0', digest: 'laws:loop@0' }
const snapshot = (fields: object): WorkSnapshot =>
  ({ session: ORIGIN, creation: {}, run: { kind: 'idle' }, ...fields }) as unknown as WorkSnapshot
const execution = (run: string, id: string) => ({
  run,
  execution: { execution: id, revision: null, evidence: null, readThrough: '0' },
  terminal: null,
})
const message = (role: 'user' | 'system_reminder'): Message => {
  const judged = judgeMessage({
    id: 'msg_continuity_handoff_parts',
    role,
    blocks: [
      { kind: 'text', id: 'blk_parts', visibility: { toHuman: true, toModel: true }, text: 'hi' },
    ],
  })
  if (!('ok' in judged)) throw new Error('message')
  return judged.ok
}

describe('what a successor takes from the session it continues', () => {
  it('chains the ancestors of a handed-off origin before the origin itself', () => {
    expect(chainOf(snapshot({}))).toEqual([ORIGIN])
    const handed = { kind: 'handoff', origin: FIRST, basis }
    expect(chainOf(snapshot({ relation: handed }))).toEqual([FIRST, ORIGIN])
    expect(chainOf(snapshot({ relation: { ...handed, chain: ['c', FIRST] } }))).toEqual([
      'c',
      FIRST,
      ORIGIN,
    ])
  })

  it('runs the loop the origin runs: none, a named one by its last change, or a graph by its digest', () => {
    expect(loopOf(snapshot({}))).toEqual({})
    const named = { kind: 'loop', name: 'review', authorization: basis }
    expect(loopOf(snapshot({ changes: [named] }))).toEqual({
      initialLoop: { name: 'review', basis },
    })
    expect(loopOf(snapshot({ creation: { initialLoop: { digest: 'g1', basis } } }))).toEqual({
      initialLoop: { digest: 'g1', basis },
    })
    expect(loopOf(snapshot({ changes: [{ ...named, name: null }] }))).toEqual({})
  })

  it('names the execution of the Run that handed off, else of the last terminal Run, else the last one', () => {
    const executions = [execution('run_1', 'exe_1'), execution('run_2', 'exe_2')]
    expect(handedExecution(snapshot({ executions, handedOffRun: 'run_1' }))).toBe('exe_1')
    const terminal = { kind: 'terminal', terminal: { run: 'run_1' } }
    expect(handedExecution(snapshot({ executions, run: terminal }))).toBe('exe_1')
    expect(handedExecution(snapshot({ executions }))).toBe('exe_2')
    expect(handedExecution(snapshot({}))).toBeUndefined()
  })

  it('forwards anything but a person speaking as a system reminder of the same blocks', () => {
    const reminder = message('system_reminder')
    expect(asReminder(reminder)).toBe(reminder)
    expect(asReminder(message('user'))).toMatchObject({
      role: 'system_reminder',
      id: 'msg_continuity_handoff_parts',
    })
  })
})

describe('the loop graph a successor reads by its digest', () => {
  const graph = { kind: 'object', entries: [] }
  const ctxWith = (graphs: unknown) => ({ get: () => graphs }) as unknown as Context
  const origin = snapshot({ executions: [execution('run_1', 'exe_1')] })

  it('reads it from the loop graphs of the tenant, through the execution of the origin', async () => {
    const asked: unknown[] = []
    const graphs = {
      read: async (input: unknown) => {
        asked.push(input)
        return { ok: graph }
      },
    }
    expect(await graphOf(ctxWith(graphs), 'actor', 'tenant' as never, origin, 'g1')).toBe(graph)
    expect(asked).toEqual([
      { principal: 'actor', tenant: 'tenant', digest: 'g1', execution: 'exe_1' },
    ])
  })

  it('has none when the graphs are not there, refuse, or throw', async () => {
    expect(
      await graphOf(ctxWith(undefined), 'actor', 'tenant' as never, origin, 'g1'),
    ).toBeUndefined()
    const refusing = { read: async () => ({ failure: { kind: 'not-found' } }) }
    expect(
      await graphOf(ctxWith(refusing), 'actor', 'tenant' as never, origin, 'g1'),
    ).toBeUndefined()
    const throwing = {
      read: async () => {
        throw new Error('down')
      },
    }
    expect(
      await graphOf(ctxWith(throwing), 'actor', 'tenant' as never, snapshot({}), 'g1'),
    ).toBeUndefined()
  })
})
