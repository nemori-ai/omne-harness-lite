import { describe, expect, it } from 'vitest'
import type { SessionPlace } from '@omne-harness/session-contract'
import {
  EXAMINATION_PURPOSE,
  examinerCallsOf,
  examinerCreation,
  type ExaminerCallPorts,
} from '../src/examiner-calls.ts'

const adoption = (name: string) => ({
  owner: 'release',
  name,
  revision: '1',
  digest: `sha256:${name}`,
})
const RESOLVED = {
  candidate: adoption('examiner'),
  execution: adoption('generic'),
  entryContract: adoption('chat'),
}
const FIXED = {
  permission: 'auto_permission',
  environment: adoption('local'),
  collaboration: 'auto-drive',
} as const
const NOWHERE: SessionPlace = { workspace: null, workspaceAttachment: null }
const EXAMINER = { definition: 'examiner', model: 'some/model' }
describe('what a session that examines for a goal is created with', () => {
  it('nobody attends it, it asks nobody and does not drive itself, whatever the definition fixes; it runs as that definition in the environment the definition fixes', () => {
    expect(examinerCreation(EXAMINER, { mapped: RESOLVED, modes: FIXED }, NOWHERE)).toEqual({
      candidate: adoption('examiner'),
      execution: adoption('generic'),
      entryContract: adoption('chat'),
      definition: { name: 'examiner', candidate: adoption('examiner') },
      purpose: EXAMINATION_PURPOSE,
      workspace: null,
      workspaceAttachment: null,
      modes: {
        kind: 'explicit',
        value: {
          permission: 'bypass-permissions',
          environment: adoption('local'),
          collaboration: 'co-work',
        },
      },
      initial: null,
      attendance: 'unattended',
      noHandoff: true,
    })
    expect(EXAMINATION_PURPOSE).toBe('goal-examination')
  })

  it('starts on the model the tenant set for examinations, where the definition names a model to start on', () => {
    const basis = { owner: 'release', record: 'examiner/model', revision: '1', digest: 'sha256:m' }
    const first = { name: 'the/definition-default', basis }
    const withModel = { ...RESOLVED, initialModelSelection: first } as never
    expect(examinerCreation(EXAMINER, { mapped: withModel, modes: FIXED }, NOWHERE)).toMatchObject({
      initialModelSelection: { name: 'some/model', basis },
    })
    expect(
      examinerCreation(EXAMINER, { mapped: RESOLVED, modes: FIXED }, NOWHERE),
    ).not.toHaveProperty('initialModelSelection')
  })

  it('works at the place it is given', () => {
    const place = { ...NOWHERE, drb: { drb: 'drb_1', basis: 'in-use@1' } }
    expect(examinerCreation(EXAMINER, { mapped: RESOLVED, modes: FIXED }, place)).toMatchObject(
      place,
    )
  })

  it('is not made while the definition cannot be used: the tenant has none of that name, it cannot be read, or it fixes no modes', () => {
    expect(examinerCreation(EXAMINER, undefined, NOWHERE)).toBeUndefined()
    const noModes = { mapped: RESOLVED, modes: undefined }
    expect(examinerCreation(EXAMINER, noModes, NOWHERE)).toBeUndefined()
  })
})

type Has = Readonly<{
  up: boolean
  issued: boolean
  examiner: object | undefined
  now: object | undefined
}>
const ALL: Has = {
  up: true,
  issued: true,
  examiner: EXAMINER,
  now: { mapped: RESOLVED, modes: FIXED },
}
const AT = { tenant: 'tenant-1', session: 'session-1', operation: 'op-1' } as never

/** The calls over a Session service that notes who asks it for what. */
function calls(change: Partial<Has> = {}) {
  const has = { ...ALL, ...change }
  const asked: unknown[] = []
  const notes = (what: string) => async (input: object) => (asked.push([what, input]), { ok: what })
  const ctx = {
    intercept: (_: string, { caller }: { caller: string }) => ({
      get: () =>
        has.up
          ? {
              management: { create: notes(`${caller} create`) },
              work: { cancelRun: notes(`${caller} cancel`), control: notes(`${caller} control`) },
            }
          : undefined,
    }),
  }
  const ports = {
    system: 'goals',
    workPrincipals: () => ({
      forSession: async () => (has.issued ? { ok: 'the session itself' } : { failure: {} }),
    }),
    examiner: async () => has.examiner,
    host: {
      agentNow: async () => has.now,
      checkedPlace: async (_: unknown, as: object, place: unknown) => ({ as, place }),
      initialization: ({ creation }: { creation: object }) => ({ of: creation }),
    },
  } as unknown as ExaminerCallPorts
  return { of: examinerCallsOf(ctx as never, ports, async () => ({ kind: 'unavailable' })), asked }
}

describe('what the examining side asks of Session', () => {
  it('creates the session as goals, with what its first context is made from', async () => {
    const w = calls()
    expect(await w.of.create({ ...(AT as object), place: NOWHERE } as never)).toEqual({
      ok: 'intake create',
    })
    const creation = examinerCreation(EXAMINER, { mapped: RESOLVED, modes: FIXED }, NOWHERE)
    expect(w.asked).toEqual([
      [
        'intake create',
        {
          principal: 'goals',
          ...(AT as object),
          creation: { ...creation, initialization: { of: creation } },
        },
      ],
    ])
  })

  it.each([
    [{ up: false }, 'the Session service is not available'],
    [{ examiner: undefined }, 'the settings of examinations is not available'],
    [{ now: undefined }, 'the Agent definition examiner is not available'],
  ] as const)('creates nothing while %j, and says what is missing', async (change, diagnostic) => {
    const w = calls(change)
    expect(await w.of.create({ ...(AT as object), place: NOWHERE } as never)).toEqual({
      failure: { kind: 'unavailable', owner: '@omne-harness/goal-plugin', diagnostic },
    })
    expect(w.asked).toEqual([])
  })

  it('stops the run and archives the session as the session itself', async () => {
    const w = calls()
    await w.of.cancelRun({ ...(AT as object), run: 'run-1' } as never)
    await w.of.archive(AT)
    const own = { principal: 'the session itself', ...(AT as object) }
    expect(w.asked).toEqual([
      ['maintainer cancel', { ...own, run: 'run-1', urgency: 'graceful' }],
      ['maintainer control', { ...own, intent: { kind: 'archive' } }],
    ])
  })

  it('checks a place as the session that works there; without its principal or the service nothing is asked and the place is not known', async () => {
    const place = { ...(AT as object), place: NOWHERE, work: {} } as never
    expect(await calls().of.checkPlace(place)).toEqual({
      as: { principal: 'the session itself', tenant: 'tenant-1', session: 'session-1' },
      place: NOWHERE,
    })
    for (const change of [{ issued: false }, { up: false }]) {
      const w = calls(change)
      expect(await w.of.checkPlace(place)).toEqual({ kind: 'unavailable' })
      await w.of.cancelRun({ ...(AT as object), run: 'run-1' } as never)
      await w.of.archive(AT)
      expect(w.asked).toEqual([])
    }
  })
})
