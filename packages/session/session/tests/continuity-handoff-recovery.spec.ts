import { afterEach, describe, expect, it } from 'vitest'
import { fail } from '@omne-harness/operation-result'
import {
  CONTINUITY_HANDOFF_PURPOSE,
  deliveryOf,
  deriveHandoffSessionId,
  forwardOperation,
  lineOf,
  type HandoffBaton,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  creation,
  evidence,
  operationId,
  ordinaryInput,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { turn } from './fixtures/control-fixture.ts'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, TENANT_A, type Harness } from './fixtures/harness.ts'
import { endRun } from './fixtures/ended-run.ts'
import type { ContinuityHandoffPort } from '../src/index.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

const INTERVAL = 10_000
const baton: HandoffBaton = {
  text: '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nledger',
  archive: 'session-1',
  originChain: ['session-0'],
  diagnostic: 'hot-state-saturation(D=0.244,k=14)',
}

async function settle(): Promise<void> {
  for (let round = 0; round < 30; round += 1) await turn()
}

const LOST = { kind: 'later', diagnostic: 'the answer was lost' } as const
type Crash = 'before-create' | 'after-create' | 'mid-forward' | 'before-settle' | 'none'

/** A port over the real intake faces; a crash loses the answer of the step it names, once. */
function port(h: () => Harness, crash: Crash) {
  const created: string[] = []
  const rests: boolean[] = []
  let asked = 0
  const forwarded: string[] = []
  let crashed = false
  const once = (when: boolean): boolean => {
    if (!when || crashed) return false
    crashed = true
    return true
  }
  const value: ContinuityHandoffPort = {
    async create(input) {
      if (once(crash === 'before-create')) return LOST
      asked += 1
      rests.push(input.rests)
      const model = { name: `model-${String(asked)}`, basis: evidence('model') }
      const made = await h()
        .faces('intake')
        .management.create({
          ...h().access(String(input.successor)),
          operation: input.operation,
          creation: creation({
            ...input.carried,
            initialModelSelection: model,
            purpose: CONTINUITY_HANDOFF_PURPOSE,
            line: lineOf(input.origin),
            relation: {
              kind: 'handoff',
              origin: input.origin.session,
              basis: input.basis,
              chain: [...input.baton.originChain, input.origin.session] as SessionId[],
            },
          }),
        })
      if ('failure' in made) return { kind: 'later', diagnostic: made.failure.kind }
      h().bindings.controls.bind(TENANT_A, input.successor)
      created.push(String(input.successor))
      return once(crash === 'after-create') ? LOST : { kind: 'done' }
    },
    async forward(input) {
      const accepted = await h()
        .faces('intake')
        .work.accept({
          ...h().access(String(input.successor)),
          operation: forwardOperation(input.successor, input.value.input),
          value: input.value,
        })
      if ('failure' in accepted) return deliveryOf(accepted)
      forwarded.push(String(input.value.input))
      return once(crash === 'mid-forward') ? LOST : { kind: 'arrived' }
    },
  }
  return { value, created, rests, forwarded }
}

const read = async (h: Harness, session: string): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access(session)), `read ${session}`)
const handoffs = (snapshot: WorkSnapshot) =>
  snapshot.tasks.filter(task => task.kind === 'continuity-handoff')

async function handedOff(crash: Crash) {
  let current: Harness | null = null
  const fake = port(() => {
    if (current === null) throw new Error('no harness yet')
    return current
  }, crash)
  const h = await harness({
    backend: memoryBackend,
    advance: true,
    continuityHandoff: fake.value,
  })
  current = h
  open.push(h)
  await h.create()
  await h.accept('first')
  await settle()
  await h.accept('second')
  await h.accept('third')
  const snapshot = await read(h, 'session-1')
  if (snapshot.run.kind !== 'active') throw new Error('expected an active Run')
  let receives = 0
  h.view.onCommit((input, next) => {
    if (
      input.command.kind === 'receive' &&
      input.command.input.fact.kind === 'continuity-handoff'
    ) {
      receives += 1
      if (crash === 'before-settle' && receives === 1)
        return Promise.resolve(fail({ kind: 'commit-unknown', operation: operationId('lost') }))
    }
    return next()
  })
  const operation = operationId('handoff-op')
  const ended = succeeded(
    await h.backend.transactions.commit({
      access: h.access(),
      command: {
        kind: 'endCompaction',
        input: {
          ...h.access(),
          operation,
          participation: {
            execution: snapshot.run.execution.execution,
            operation: 'agent-processed',
            joint: 'processed',
            written: '2',
            handover: evidence('processed'),
          },
          ended: { ending: 'handoff-advised', calledFor: 'budget', reason: 'sensor', baton },
          completion: evidence('handoff/completion'),
        },
      },
      guards: [],
    }),
    'endCompaction',
  )
  const successor = deriveHandoffSessionId(TENANT_A, snapshot.session, operation)
  return { h, fake, ended, successor, origin: snapshot }
}

describe('the continuity handoff drive', () => {
  it.each(['none', 'before-create', 'after-create', 'mid-forward', 'before-settle'] as const)(
    'creates one successor although the origin changed its model since, forwards every captured input once and settles the task (crash %s)',
    async crash => {
      const { h, fake, ended, successor } = await handedOff(crash)
      const [task] = handoffs(await read(h, 'session-1'))
      expect(task).toMatchObject({ successor, state: 'pending' })
      h.instance.committed({
        tenant: TENANT_A,
        session: h.access().session,
        revision: ended.revision,
        source: ended.source,
        kinds: ['session.handed-off'],
      })
      await settle()
      expect(handoffs(await read(h, 'session-1'))).toHaveLength(1)
      expect([fake.created, fake.forwarded]).toEqual([[], []])
      await endRun(h)
      await settle()
      if (crash === 'none') expect(handoffs(await read(h, 'session-1'))).toEqual([])
      for (
        let period = 0;
        period < 3 && handoffs(await read(h, 'session-1')).length > 0;
        period += 1
      ) {
        h.clock.controls.advance(INTERVAL)
        await settle()
      }
      expect(handoffs(await read(h, 'session-1'))).toEqual([])
      expect(new Set(fake.created)).toEqual(new Set([String(successor)]))
      const next = await read(h, String(successor))
      expect(next.relation).toMatchObject({
        kind: 'handoff',
        origin: 'session-1',
        chain: ['session-0', 'session-1'],
      })
      const waiting = ['first', 'second', 'third'].map(name => String(ordinaryInput(name).input))
      expect([...new Set(fake.forwarded)]).toEqual(waiting)
      expect(next.pending.map(String)).toEqual(waiting)
      expect((await read(h, 'session-1')).pending).toEqual([])
    },
  )

  it('a stop of the Run that is leaving is a stop of the work: the successor is there and starts nothing', async () => {
    const { h, fake, successor } = await handedOff('none')
    await endRun(h, 'stopped')
    h.instance.committed({
      tenant: TENANT_A,
      session: h.access().session,
      revision: (await read(h, 'session-1')).revision,
      source: evidence('stopped'),
      kinds: ['session.handed-off'],
    })
    await settle()
    expect(fake.rests).toEqual([true])
    expect((await read(h, String(successor))).relation).toMatchObject({ origin: 'session-1' })
  })

  it('leaves the task pending while no port is there, and a scan later drives it once one is', async () => {
    const h = await harness({ backend: memoryBackend, advance: true })
    open.push(h)
    await h.create()
    await h.accept('first')
    await settle()
    const snapshot = await read(h, 'session-1')
    if (snapshot.run.kind !== 'active') throw new Error('expected an active Run')
    succeeded(
      await h.backend.transactions.commit({
        access: h.access(),
        command: {
          kind: 'endCompaction',
          input: {
            ...h.access(),
            operation: operationId('handoff-op'),
            participation: {
              execution: snapshot.run.execution.execution,
              operation: 'agent-processed',
              joint: 'processed',
              written: '2',
              handover: evidence('processed'),
            },
            ended: { ending: 'handoff-advised', calledFor: 'budget', reason: 'sensor', baton },
            completion: evidence('handoff/completion'),
          },
        },
        guards: [],
      }),
      'endCompaction',
    )
    const handle = succeeded(await h.instance.maintain(TENANT_A), 'maintain')
    await settle()
    expect(handoffs(await read(h, 'session-1'))).toHaveLength(1)
    await handle.release()
  })
})
