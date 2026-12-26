import { describe, expect, it } from 'vitest'
import { SchedulePurposeSchema, type SchedulePurpose } from '@omne-harness/schedule-contract'
import {
  carriersOf,
  deliveriesOf,
  deliveryResultOf,
  needText,
} from '../../src/dispatch/carriers.ts'

function program(): SchedulePurpose {
  return SchedulePurposeSchema.parse({
    kind: 'execution',
    work: { kind: 'program', programRef: 'probe', input: {} },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'parallel',
    misfire: null,
  })
}

function agent(policy: Record<string, unknown>, returnTo: string | null): SchedulePurpose {
  return SchedulePurposeSchema.parse({
    ...program(),
    work: {
      kind: 'agent',
      instruction: { purpose: 'do it' },
      session: { mode: 'existing', sessionRef: 's-1' },
      materials: [],
      returnTo: returnTo === null ? null : { kind: 'external', targetRef: returnTo },
      resultPolicy: {
        audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
        resultSeriesId: null,
        attention: 'notify',
        ...policy,
      },
    },
  })
}

const names = (purpose: SchedulePurpose) => carriersOf(purpose).map(needText)

describe('the carriers a purpose selects', () => {
  it('program work needs the program path and the named program, never the notifications', () => {
    expect(names(program())).toEqual(['executor:program', 'program:probe'])
  })

  it('a reminder needs only the notifications', () => {
    const reminder = SchedulePurposeSchema.parse({
      kind: 'reminder',
      content: { title: null, body: 'stand up' },
      admissionPolicy: 'reminder-window-v1',
      overlap: 'skip',
    })
    expect(names(reminder)).toEqual(['notification'])
  })

  it('agent work needs its path, its publication, its return target and its archive', () => {
    expect(
      names(
        agent(
          {
            publication: { kind: 'provider', providerRef: 'pages' },
            archive: { kind: 'provider', providerRef: 'drive', targetRef: 'folder' },
          },
          'chat-1',
        ),
      ),
    ).toEqual(['executor:agent.existing', 'aims', 'publication:pages', 'return', 'archive:drive'])
  })

  it('internal results publish nothing; deliverable results without a return target return nowhere', () => {
    const internal = agent(
      {
        audience: { kind: 'masterInternal' },
        publication: { kind: 'none' },
        attention: 'silent',
        archive: { kind: 'none' },
      },
      'chat-1',
    )
    expect(names(internal)).toEqual(['executor:agent.existing', 'aims', 'return'])
    const deliverable = agent(
      { publication: { kind: 'provider', providerRef: 'pages' }, archive: { kind: 'none' } },
      null,
    )
    expect(names(deliverable)).toEqual(['executor:agent.existing', 'aims', 'publication:pages'])
  })

  it('a master publication is named without a provider; none and no archive need nothing', () => {
    expect(
      names(agent({ publication: { kind: 'master' }, archive: { kind: 'none' } }, 'chat-1')),
    ).toEqual(['executor:agent.existing', 'aims', 'publication', 'return'])
  })
})

const workOf = (purpose: SchedulePurpose) =>
  purpose.kind === 'execution' ? purpose.work : (null as never)

describe('the deliveries a work selects', () => {
  const all = agent(
    {
      publication: { kind: 'provider', providerRef: 'pages' },
      archive: { kind: 'provider', providerRef: 'drive', targetRef: 'folder' },
    },
    'chat-1',
  )

  it('are the publication, the return to the master session and the archive, each to its own carrier and target', () => {
    expect(deliveriesOf(workOf(all))).toEqual([
      { item: 'publication', carrier: { kind: 'publication', ref: 'pages' }, target: null },
      { item: 'return', carrier: { kind: 'return', ref: null }, target: 'chat-1' },
      { item: 'archive', carrier: { kind: 'archive', ref: 'drive' }, target: 'folder' },
    ])
    expect(deliveriesOf(workOf(program()))).toEqual([])
  })

  it('give each period of a series its own result, by the series and the time it was due; without a series the Job is the result', () => {
    const series = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
    const policy = { ...(workOf(all) as { resultPolicy: object }).resultPolicy }
    const inSeries = workOf(agent({ ...policy, resultSeriesId: series }, 'chat-1'))
    const at = '2026-12-02T09:00:00.000Z'
    expect(deliveryResultOf(inSeries, 'job-1', at as never)).toEqual({
      ref: `${series}:${at}`,
      seriesId: series,
      scheduledAt: at,
    })
    expect(deliveryResultOf(workOf(all), 'job-1', at as never)).toEqual({
      ref: 'job-1',
      seriesId: null,
      scheduledAt: at,
    })
    expect(deliveryResultOf(inSeries, 'job-2', null)).toEqual({
      ref: 'job-2',
      seriesId: series,
      scheduledAt: null,
    })
  })
})
