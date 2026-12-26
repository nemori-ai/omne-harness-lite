import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  ScheduleAims,
  ScheduleExecutorJob,
  ScheduleJobExecutor,
  SchedulePurpose,
} from '@omne-harness/schedule-contract'
import {
  SCHEDULE_AIMS_POINT,
  SCHEDULE_PROGRAMS_POINT,
  scheduleExecutorsKey,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { createProgramExecutor } from '@omne-harness/schedule-local'
import {
  createCarriers,
  executorOf,
  missingCarriers,
  programExecutorOf,
  scheduleTenantScope,
} from '../../../src/rows/schedule/carriers.ts'
import { holdListing } from '../../../src/entry/official-listing.ts'
import { fixtureTenant } from '../../entry/support.ts'

const textOf = (label: 'a' | 'b') => {
  const text = tenantCodec.encode(fixtureTenant(label))
  if (!text.ok) throw new Error('fixture tenant')
  return text.value
}
const [A, B] = [textOf('a'), textOf('b')]

const purpose = {
  kind: 'execution',
  work: { kind: 'program', programRef: 'probe', input: {} },
  scope: { kind: 'fleet' },
  catchUp: { kind: 'none' },
  overlap: 'parallel',
  misfire: null,
} as SchedulePurpose

const reminder = {
  kind: 'reminder',
  content: { title: null, body: 'x' },
  admissionPolicy: 'reminder-window-v1',
  overlap: 'parallel',
} as SchedulePurpose

const program = { name: 'probe', run: async () => ({ result: true }) }

const registers = (name: string, executor: ScheduleJobExecutor) => ({
  name,
  inject: [scheduleExecutorsKey],
  apply: (ctx: Context) => ctx.scheduleExecutors.register('program', executor),
})

async function treeWithCarriers() {
  const root = new Context()
  await root.plugin(DynamisService)
  return { root, carriers: createCarriers(root) }
}

describe('the carriers of the schedule row', () => {
  it('work never misses the notification carrier; a reminder misses it until the row that tells people registers it', async () => {
    const { carriers } = await treeWithCarriers()
    const executor = programExecutorOf(carriers)
    carriers.executors.register('program', executor)
    carriers.programs.register(program)
    expect(missingCarriers(carriers, purpose, A)).toEqual([])
    expect(missingCarriers(carriers, reminder, A)).toEqual(['notification'])
    carriers.results.registerNotices({
      hand: async () => ({ kind: 'unknown' }),
      query: async () => ({ kind: 'unknown' }),
    })
    expect(missingCarriers(carriers, reminder, A)).toEqual([])
    expect(missingCarriers(carriers, purpose, A)).toEqual([])
    expect(executorOf(carriers, purpose.kind === 'execution' ? purpose.work : never())).toBe(
      executor,
    )
  })

  it('work of an agent misses what gives it an aim while nobody does; where the deployment lists somebody who is not up, whether it is missing is not known', async () => {
    const { root, carriers } = await treeWithCarriers()
    const agent = {
      ...purpose,
      work: {
        kind: 'agent',
        session: { mode: 'new' },
        returnTo: null,
        resultPolicy: { publication: { kind: 'none' }, archive: { kind: 'none' } },
      },
    } as unknown as SchedulePurpose
    carriers.executors.register('agent.new', programExecutorOf(carriers))
    expect(missingCarriers(carriers, agent, A)).toEqual(['aims'])
    holdListing(root, {
      keysAt: point => (point === SCHEDULE_AIMS_POINT ? [''] : []),
      supplies: () => false,
    })
    expect(missingCarriers(carriers, agent, A)).toBeNull()
    carriers.aims.register({} as ScheduleAims)
    expect(missingCarriers(carriers, agent, A)).toEqual([])
  })

  it('every missing carrier is named; two executors of one path are both there and the path is missing until one leaves', async () => {
    const { root, carriers } = await treeWithCarriers()
    carriers.programs.register(program)
    expect(missingCarriers(carriers, purpose, A)).toEqual(['executor:program'])
    const first = createProgramExecutor(() => undefined)
    const one = await root.plugin(registers('one', first))
    const second = createProgramExecutor(() => undefined)
    await root.plugin(registers('two', second))
    expect(missingCarriers(carriers, purpose, A)).toEqual(['executor:program'])
    await one.dispose()
    expect(missingCarriers(carriers, purpose, A)).toEqual([])
    expect(executorOf(carriers, purpose.kind === 'execution' ? purpose.work : never())).toBe(second)
  })

  it("a program a tenant's plugin puts is missing for another tenant, and runs only for a Job of its tenant", async () => {
    const { root, carriers } = await treeWithCarriers()
    const ran: string[] = []
    const mine = {
      name: 'probe',
      run: async (_input: unknown, { jobId }: { jobId: string }) => {
        ran.push(jobId)
        return { result: true }
      },
    }
    await root.plugin({
      name: 'plugin of a',
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by => [
          {
            point: SCHEDULE_PROGRAMS_POINT,
            key: 'probe',
            id: '',
            scope: scheduleTenantScope(A),
            rank: 0,
            digest: `probe@${by.fiber}`,
            item: mine,
          },
        ])
      },
    })
    const executor = programExecutorOf(carriers)
    carriers.executors.register('program', executor)
    expect(missingCarriers(carriers, purpose, A)).toEqual([])
    expect(missingCarriers(carriers, purpose, B)).toEqual(['program:probe'])
    expect(await executor.check(jobOf(B, 'job-b'))).toEqual({
      kind: 'unavailable',
      reason: 'program-missing:probe',
    })
    expect(await executor.start(jobOf(A, 'job-a'))).toMatchObject({ kind: 'started' })
    expect(ran).toEqual(['job-a'])
  })
})

const jobOf = (tenant: string, jobId: string) =>
  ({
    owner: { kind: 'tenant', tenantId: tenant, ownerId: 'owner' },
    jobId,
    scheduleId: null,
    work: purpose.kind === 'execution' ? purpose.work : never(),
    executionRef: null,
    acceptedAt: '2026-11-28T00:00:00.000Z',
  }) as ScheduleExecutorJob

function never(): never {
  throw new Error('execution expected')
}
