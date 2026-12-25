import { judgeMessage, type Message } from '@omne-harness/message'
import {
  forwardOperation,
  type InputId,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import {
  asReminder,
  chainOf,
  createContinuityHandoffPort,
  graphOf,
  handedExecution,
  placeOf,
  successorCreation,
  weightOf,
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

describe('where and as what the successor starts', () => {
  const workspace = { workspace: 'w1', workspaceAttachment: { kind: 'attached' } }
  it("works in the origin's workspace with its attachment, in its DRB, or nowhere", () => {
    expect(placeOf(snapshot({ creation: { workspace: null } }))).toEqual({
      workspace: null,
      workspaceAttachment: null,
    })
    expect(placeOf(snapshot({ creation: workspace }))).toEqual(workspace)
    const drb = { drb: 'd1', basis }
    expect(placeOf(snapshot({ creation: { workspace: null, drb } }))).toEqual({
      workspace: null,
      workspaceAttachment: null,
      drb,
    })
  })

  it('takes the definition, modes, model, loop and attendance, related to the origin by its chain', () => {
    const initial = {
      kind: 'ordinary',
      input: 'in_1',
      message: message('system_reminder'),
    } as never
    const mapped = { candidate: 'cand' } as never
    const origin = snapshot({
      creation: workspace,
      definition: { name: 'coder' },
      attendance: 'unattended',
    })
    const carried = { title: '查清构建为什么慢', pinned: true } as const
    const taken = { modes: [] as never, model: undefined, initial, carried, basis }
    const created = successorCreation(origin, mapped, taken)
    expect(created).toMatchObject({
      definition: { name: 'coder', candidate: 'cand' },
      purpose: 'continuity-handoff',
      line: ORIGIN,
      ...carried,
      workspace: 'w1',
      modes: { kind: 'explicit', value: [] },
      initial,
      attendance: 'unattended',
      relation: { kind: 'handoff', origin: ORIGIN, basis, chain: [ORIGIN] },
    })
    expect(created).not.toHaveProperty('initialModelSelection')
    const model = { name: 'm', basis }
    const loop = { initialLoop: { name: 'review', basis } }
    const plain = snapshot({ creation: workspace, definition: { name: 'coder' } })
    expect(successorCreation(plain, mapped, { ...taken, model, carried: loop })).toMatchObject({
      initialModelSelection: model,
      initialLoop: loop.initialLoop,
    })
    expect(successorCreation(plain, mapped, taken)).not.toHaveProperty('attendance')
    const later = snapshot({ creation: workspace, definition: { name: 'coder' }, line: FIRST })
    expect(successorCreation(later, mapped, taken).line).toBe(FIRST)
  })
})

describe('an input the successor is handed that no person spoke', () => {
  const accepted: Record<string, unknown>[] = []
  const goesOnAt = new Map<unknown, string>()
  const service = {
    work: {
      accept: async (input: Record<string, unknown>) => {
        accepted.push(input)
        const successor = goesOnAt.get(input['session'])
        return successor === undefined ? { ok: {} } : { failure: { kind: 'continued', successor } }
      },
    },
  }
  const ctx = { root: {}, intercept: () => ({ get: () => service }) } as unknown as Context
  const value = {
    kind: 'ordinary',
    input: 'in_2',
    message: message('user'),
    origin: { ...basis, owner: 'system' },
    source: 'elsewhere',
  } as never
  const input = { tenant: 'tenant', successor: FIRST, value, rests: false } as never

  it('goes on from the system as a reminder from the handoff source', async () => {
    const port = createContinuityHandoffPort(ctx, { system: 'system-principal' })
    expect(await port.forward(input)).toEqual({ kind: 'arrived' })
    expect(accepted).toMatchObject([
      {
        principal: 'system-principal',
        session: FIRST,
        value: { message: { role: 'system_reminder' }, source: 'session.continuity-handoff' },
      },
    ])
  })

  it('goes on to the session that continues the successor when that one handed off in its turn', async () => {
    accepted.length = 0
    goesOnAt.set(FIRST, ORIGIN)
    const port = createContinuityHandoffPort(ctx, { system: 'system-principal' })
    expect(await port.forward(input)).toEqual({ kind: 'arrived' })
    expect(accepted.map(each => [each['session'], each['operation']])).toEqual([
      [FIRST, forwardOperation(FIRST as SessionId, 'in_2' as InputId)],
      [ORIGIN, forwardOperation(ORIGIN as SessionId, 'in_2' as InputId)],
    ])
  })

  it('starts nothing by itself when the origin is archived', async () => {
    accepted.length = 0
    goesOnAt.clear()
    const port = createContinuityHandoffPort(ctx, { system: 'system-principal' })
    await port.forward({ ...(input as object), rests: true } as never)
    expect(accepted).toMatchObject([{ value: { wake: false } }])
  })

  it('waits while there is no system to send it as', async () => {
    expect((await createContinuityHandoffPort(ctx).forward(input)).kind).toBe('later')
  })
})

describe('the weight of a creation', () => {
  it('is of what its command carries: the first message is kept apart from it', () => {
    const creation = { definition: { name: 'coder' }, initial: { message: 'x'.repeat(9_000) } }
    const light = weightOf({ creation } as never)
    expect(light).toBeLessThan(100)
    const todos = [{ id: 'a', text: '字'.repeat(1_000) }]
    expect(weightOf({ creation: { ...creation, todos } } as never)).toBeGreaterThan(light + 3_000)
  })
})
