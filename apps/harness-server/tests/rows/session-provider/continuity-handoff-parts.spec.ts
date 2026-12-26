import { judgeMessage, type Message } from '@omne-harness/message'
import {
  forwardOperation,
  type InputId,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { sessionKey, sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { fixtureTenant } from '../../entry/support.ts'
import { definitionMappingsKey } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { sessionModesInstallationKey } from '../../../src/rows/session-ad03/modes.ts'
import { sessionWorkingDirectoryKey } from '../../../src/rows/session-ad03/working-directory.ts'
import {
  asReminder,
  chainOf,
  createContinuityHandoffPort,
  graphOf,
  handedExecution,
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
    const taken = { modes: [] as never, model: undefined, initial, carried, marks: [], basis }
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
    expect(created).not.toHaveProperty('carried')
    const marks = [{ mark: 'root/api/repo#2', name: 'repo' }] as never
    expect(successorCreation(origin, mapped, { ...taken, marks })).toMatchObject({ carried: marks })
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

describe('creating the successor', () => {
  const origin = snapshot({
    creation: { workspace: null, workspaceAttachment: null, emptied: true },
    definition: { name: 'coder' },
  })
  const input = {
    tenant: fixtureTenant('a'),
    origin,
    successor: FIRST,
    operation: 'sop_make',
    baton: { text: 'go on' },
    carried: {},
    rests: false,
    basis,
  } as never
  /** `there`: what is found under the name of the successor once Session refuses to make it. */
  function world(there: unknown, marks: unknown = { kind: 'read', value: [] }) {
    const made: Record<string, unknown>[] = []
    const session = {
      management: {
        create: async (request: Record<string, unknown>) => {
          made.push(request)
          return there === undefined ? { ok: null } : { failure: { kind: 'conflict' } }
        },
      },
      work: {
        readModelSelection: async () => ({ failure: { kind: 'not-ready' } }),
        readWork: async () => there,
      },
    }
    const services: Record<string, unknown> = {
      [sessionWorkPrincipalsKey]: { forSession: async () => ({ ok: 'maintainer' }) },
      [sessionModesInstallationKey]: { readModes: async () => ({ kind: 'read', modes: [] }) },
      [sessionWorkingDirectoryKey]: { held: async () => marks },
      [definitionMappingsKey]: {
        named: async () => ({ kind: 'found', entry: { definition: {}, adoption: {} } }),
      },
      [sessionKey]: session,
    }
    const get = (key: string) => services[key]
    const ctx = { root: {}, get, intercept: () => ({ get }) } as unknown as Context
    const port = createContinuityHandoffPort(ctx, { system: 'system-principal' })
    return { made, create: () => port.create(input) }
  }
  const relation = (of: string) => ({ kind: 'handoff', origin: of })

  it('takes along what the origin has for reading only now, and waits while that cannot be told', async () => {
    const mark = { mark: 'drb_00000001/m1#1', name: 'ref' }
    const w = world(undefined, { kind: 'read', value: [mark] })
    expect(await w.create()).toEqual({ kind: 'done' })
    expect(w.made).toMatchObject([{ session: FIRST, creation: { carried: [mark] } }])
    const untold = world(undefined, { kind: 'unavailable', diagnostic: 'DRB is away' })
    expect((await untold.create()).kind).toBe('later')
    expect(untold.made).toEqual([])
  })

  it('is done when the one made before is there, though what it takes along has changed since; another session under that name is none', async () => {
    const line = ORIGIN
    expect(await world({ ok: { line, relation: relation(ORIGIN) } }).create()).toEqual({
      kind: 'done',
    })
    for (const there of [
      { ok: { line, relation: relation(FIRST) } },
      { ok: { line: FIRST, relation: relation(ORIGIN) } },
      { failure: { kind: 'not-found' } },
    ])
      expect((await world(there).create()).kind).toBe('later')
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
