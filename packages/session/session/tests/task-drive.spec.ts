import { afterEach, describe, expect, it } from 'vitest'
import type { ProducerFact, RecoveryTask, WorkSnapshot } from '@omne-harness/session-contract'
import { sessionId } from '@omne-harness/session-contract/testing'
import type { SessionDiagnostic } from '../src/diagnostics.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { defaultSchedulingPolicy } from '../src/policy.ts'
import { createScheduling } from '../src/scheduling.ts'
import {
  createTaskDrive,
  hasDrivenTask,
  LATER,
  type TaskKind,
  type TaskStep,
} from '../src/task-drive.ts'
import { turn } from './fixtures/control-fixture.ts'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, TENANT_A, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
const lifecycles: Lifecycle[] = []
afterEach(async () => {
  for (const lifecycle of lifecycles.splice(0)) await lifecycle.close()
  for (const h of open.splice(0)) await h.close()
})

const INTERVAL = defaultSchedulingPolicy.cascade.intervalMs
const REF = { tenant: TENANT_A, session: sessionId('session-1') }

async function settle(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await turn()
}

/** A drive over one session whose only task takes `step` each time it is driven. */
async function drive(
  step: () => Promise<TaskStep>,
  created = true,
  kind: TaskKind = () => [{ key: 'task', step }],
) {
  const said: SessionDiagnostic[] = []
  const h = await harness({ backend: memoryBackend })
  open.push(h)
  if (created) await h.create('session-1')
  h.bindings.controls.bind(TENANT_A, REF.session)
  const lifecycle = new Lifecycle(item => said.push(item))
  lifecycles.push(lifecycle)
  return {
    h,
    said,
    tasks: createTaskDrive({
      lifecycle,
      policy: defaultSchedulingPolicy,
      scheduling: createScheduling({ ...h.dependencies, clock: h.clock }, lifecycle),
      maintainer: h.faces('maintainer'),
      kinds: [kind],
    }),
  }
}

describe('the drive of the tasks of a session', () => {
  it('runs another round at once when it is triggered while a round is on', async () => {
    let steps = 0
    const gate = Promise.withResolvers<void>()
    const { h, tasks } = await drive(async () => {
      steps += 1
      if (steps === 1) await gate.promise
      return LATER
    })
    tasks.trigger(REF)
    await settle()
    tasks.trigger(REF)
    gate.resolve()
    await settle()
    expect(steps).toBe(2)
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(steps).toBe(3)
  })

  it('drives a round that threw again after the interval', async () => {
    let steps = 0
    const { h, tasks } = await drive(async () => {
      steps += 1
      if (steps === 1) throw new Error('the step threw')
      return LATER
    })
    tasks.trigger(REF)
    await settle()
    expect(steps).toBe(1)
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(steps).toBe(2)
  })

  it('goes on driving a task that is never ready, ever further apart, and says once that it is still owed', async () => {
    let steps = 0
    let ready = false
    const { h, tasks, said } = await drive(async () => {
      steps += 1
      if (!ready) return LATER
      return { kind: 'record', fact: {} as ProducerFact, open: false }
    })
    tasks.trigger(REF)
    await settle()
    const cap = 300_000
    for (let made = 1; made <= 40; made += 1) {
      expect(steps).toBe(made)
      h.clock.controls.advance(cap)
      await settle()
    }
    h.clock.controls.advance(cap - 1)
    await settle()
    expect(steps).toBe(41)
    expect(said).toEqual([
      expect.objectContaining({ owner: 'C2', step: 'task', reason: 'still-owed', detail: 'task' }),
    ])
    ready = true
    h.clock.controls.advance(1)
    await settle()
    expect(steps).toBe(42)
  })

  it('a trigger during a long wait drives at once the task that came with it, and not the one that waits', async () => {
    const steps = { old: 0, new: 0 }
    const keys: ('old' | 'new')[] = ['old']
    const { h, tasks } = await drive(
      async () => LATER,
      true,
      () =>
        keys.map(key => ({
          key,
          step: async () => {
            steps[key] += 1
            return LATER
          },
        })),
    )
    tasks.trigger(REF)
    await settle()
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(steps).toEqual({ old: 2, new: 0 })
    keys.push('new')
    tasks.trigger(REF)
    await settle()
    expect(steps).toEqual({ old: 2, new: 1 })
    tasks.trigger(REF)
    await settle()
    expect(steps).toEqual({ old: 2, new: 1 })
  })

  it('reads the session once for the tasks that wait together', async () => {
    const keys = ['a', 'b', 'c', 'd']
    const { h, tasks } = await drive(
      async () => LATER,
      true,
      () => keys.map(key => ({ key, step: async () => LATER })),
    )
    tasks.trigger(REF)
    await settle()
    h.view.reset()
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(h.view.calls().filter(call => call.method === 'readWork')).toHaveLength(1)
  })

  it('drives nothing for a session it cannot read', async () => {
    let steps = 0
    const { tasks } = await drive(async () => {
      steps += 1
      return LATER
    }, false)
    tasks.trigger(REF)
    await settle()
    expect(steps).toBe(0)
  })
})

describe('whether a snapshot has a task the drive takes', () => {
  const task = (kind: RecoveryTask['kind']) => ({ kind }) as unknown as RecoveryTask
  const has = (...kinds: RecoveryTask['kind'][]) =>
    hasDrivenTask({ tasks: kinds.map(task) } as unknown as WorkSnapshot)

  it.each([
    ['no task', [], false],
    ['only a task it does not drive', ['routed-input'], false],
    ['a cascade', ['cascade'], true],
    ['a release', ['scope-release'], true],
    ['a cascade beside a task it does not drive', ['routed-input', 'cascade'], true],
  ] as const)('%s', (_name, kinds, expected) => {
    expect(has(...kinds)).toBe(expected)
  })
})
