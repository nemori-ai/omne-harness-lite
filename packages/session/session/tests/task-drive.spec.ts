import { afterEach, describe, expect, it } from 'vitest'
import type { RecoveryTask, WorkSnapshot } from '@omne-harness/session-contract'
import { sessionId } from '@omne-harness/session-contract/testing'
import { Lifecycle } from '../src/lifecycle.ts'
import { defaultSchedulingPolicy } from '../src/policy.ts'
import { createScheduling } from '../src/scheduling.ts'
import { createTaskDrive, hasDrivenTask, LATER, type TaskStep } from '../src/task-drive.ts'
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
async function drive(step: () => Promise<TaskStep>, created = true) {
  const h = await harness({ backend: memoryBackend })
  open.push(h)
  if (created) await h.create('session-1')
  h.bindings.controls.bind(TENANT_A, REF.session)
  const lifecycle = new Lifecycle()
  lifecycles.push(lifecycle)
  return {
    h,
    tasks: createTaskDrive({
      lifecycle,
      policy: defaultSchedulingPolicy,
      scheduling: createScheduling({ ...h.dependencies, clock: h.clock }, lifecycle),
      maintainer: h.faces('maintainer'),
      kinds: [() => [{ key: 'task', step }]],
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
