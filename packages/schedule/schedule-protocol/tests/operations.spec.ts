import { describe, expect, it } from 'vitest'
import { projectRule, revisionOf } from '@omne-harness/public-contract'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations } = scheduleProtocol
const at = '2026-11-30T01:00:00.000Z'
const upcoming = { at, local: '2026-11-30T09:00:00', calendar: 'cn-legal-holidays', version: 'v-1' }
const card = {
  schedule: 'sched-1',
  label: '交报表',
  control: 'active',
  standing: 'ready',
  author: { kind: 'agent', session: 'session-1' },
  next: upcoming,
  revision: 2,
}
const detail = {
  ...card,
  createdAt: at,
  definition: { any: 'json' },
}

describe('schedule/v3', () => {
  it('has the read and commit operations of the design, the Job operations and one observation; the notices of a Job come with the second revision, the name of a calendar with the third, how many Jobs a preview may still take with the fourth, the deliveries of a Job with the sixth, the confirmation of an archive with the seventh, the rule of a schedule with the eighth', () => {
    expect(Object.keys(operations)).toEqual([
      'list-schedules',
      'read-schedule',
      'read-revisions',
      'read-agenda',
      'preview',
      'create-schedule',
      'query-create-schedule',
      'manage-schedule',
      'query-manage-schedule',
      'confirm-archive',
      'query-confirm-archive',
      'list-jobs',
      'read-job',
      'read-session-jobs',
      'cancel-job',
      'query-cancel-job',
      'start-job',
      'query-start-job',
      'list-features',
      'subscribe-feature',
      'change-subscription',
    ])
    expect(operations['create-schedule'].effect).toBe('commit')
    expect(operations['manage-schedule'].effect).toBe('commit')
    expect(operations['read-schedule'].effect).toBe('read')
    expect(operations['cancel-job'].effect).toBe('commit')
    expect(operations['start-job'].effect).toBe('commit')
    expect(
      Object.entries(operations).flatMap(([name, operation]) =>
        'since' in operation ? [[name, operation.since, operation.effect]] : [],
      ),
    ).toEqual([
      ['confirm-archive', 7, 'commit'],
      ['query-confirm-archive', 7, 'read'],
      ['list-features', 5, 'read'],
      ['subscribe-feature', 5, 'commit'],
      ['change-subscription', 5, 'commit'],
    ])
    expect(Object.keys(scheduleProtocol.observations)).toEqual(['observe-jobs'])
    expect(revisionOf(scheduleProtocol)).toBe(8)
  })

  it('lists the system features, an empty list too; subscribes with parameters and changes them; a schedule of a subscription says so and when it is really due', () => {
    const features = operations['list-features'].outcomes.succeeded
    expectRoundTrip(features, { items: [] })
    expectRoundTrip(features, {
      items: [
        {
          name: 'daily-digest',
          version: 1,
          title: '每日摘要',
          description: '每天早上汇总',
          controllable: true,
          parameters: [
            { name: 'hour', kind: 'number', title: '几点', default: 9 },
            { name: 'topic', kind: 'string', title: '主题', default: '全部' },
          ],
          staggerWindowMs: 600000,
          policyVersion: 'p-1',
        },
      ],
    })
    expectRoundTrip(operations['list-features'].body, { tenant })
    const subscribe = {
      tenant,
      subscribeId: 's-1',
      feature: 'daily-digest',
      parameters: { hour: 8 },
    }
    expectRoundTrip(operations['subscribe-feature'].body, subscribe)
    expect(
      readSample(operations['subscribe-feature'].body, { ...subscribe, parameters: 8 }).ok,
    ).toBe(false)
    const change = { tenant, actionId: 'a-1', schedule: 'sched-1', revision: 3, parameters: {} }
    expectRoundTrip(operations['change-subscription'].body, change)
    const subscribed = {
      ...detail,
      next: { ...upcoming, dueAt: '2026-11-30T01:04:10.000Z' },
      subscription: {
        feature: 'daily-digest',
        featureVersion: 1,
        parameters: { hour: 8 },
        staggerOffsetMs: 250000,
        policyVersion: 'p-1',
      },
    }
    expectRoundTrip(operations['subscribe-feature'].outcomes.succeeded, subscribed)
    expectRoundTrip(operations['change-subscription'].outcomes.succeeded, subscribed)
    expectRoundTrip(operations['change-subscription'].outcomes['not-visible'], {})
    expectRoundTrip(operations['subscribe-feature'].outcomes.conflict, {
      code: 'already_subscribed',
    })
  })

  it('carries the reason a Job ended in its history row, and a row without it still reads', () => {
    const page = operations['list-jobs'].outcomes.succeeded
    const moment = '2026-11-30T09:00:00.000Z'
    const job = {
      job: 'job_1',
      state: 'concluded',
      outcome: 'failed',
      stop: 'none',
      origin: 'due',
      acceptedAt: moment,
      startedAt: moment,
      endedAt: moment,
    }
    const row = { kind: 'direct', row: 'direct:1', at: moment }
    expectRoundTrip(page, {
      items: [{ ...row, job: { ...job, reason: 'interrupted' } }],
      next: null,
    })
    expectRoundTrip(page, { items: [{ ...row, job }], next: null })
  })

  it('round-trips a history page of the three row kinds and a Job in full; a row of a fourth kind is refused', () => {
    const job = {
      job: 'job-1',
      state: 'running',
      outcome: null,
      stop: 'none',
      origin: 'due',
      acceptedAt: '2027-01-01T00:01:00.000Z',
      startedAt: '2027-01-01T00:01:02.000Z',
      endedAt: null,
    }
    expectRoundTrip(operations['list-jobs'].outcomes.succeeded, {
      items: [
        {
          kind: 'lapse',
          row: 'lapse:s:1',
          schedule: 's',
          at: '2027-01-01T00:02:00.000Z',
          through: '2027-01-01T00:05:00.000Z',
          cause: 'stopped',
          reason: 'catch-up-none',
          count: 3,
          selected: 0,
        },
        {
          kind: 'slot',
          row: 'slot:s:1',
          schedule: 's',
          at: '2027-01-01T00:01:00.000Z',
          local: '2027-01-01T08:01:00',
          disposition: 'acceptedExecution',
          reason: 'accepted',
          job,
        },
        { kind: 'direct', row: 'direct:job-2', at: '2027-01-01T00:00:00.000Z', job },
      ],
      next: null,
    })
    expectRoundTrip(operations['read-job'].outcomes.succeeded, {
      ...job,
      schedule: 's',
      slot: '2027-01-01T00:01:00.000Z',
      local: '2027-01-01T08:01:00',
      calendar: null,
      version: null,
      revision: 1,
      work: { kind: 'program', programRef: 'probe', input: {} },
      reason: null,
      where: { kind: 'program', program: 'probe', execution: 'program:g:job-1' },
      events: [{ seq: 1, kind: 'accepted', at: '2027-01-01T00:01:00.000Z' }],
      notices: [
        {
          event: 'due',
          state: 'unknown',
          at: '2027-01-01T00:01:00.000Z',
          ref: null,
          refusal: null,
        },
        {
          event: 'failed',
          state: 'refused',
          at: '2027-01-01T00:02:00.000Z',
          ref: null,
          refusal: 'muted',
        },
      ],
    })
    expect(
      readSample(operations['list-jobs'].outcomes.succeeded, {
        items: [{ kind: 'notice', row: 'x', at: '2027-01-01T00:00:00.000Z' }],
        next: null,
      }).ok,
    ).toBe(false)
  })

  it('round-trips a page of cards and a detail with its author, and no consent', () => {
    expectRoundTrip(operations['list-schedules'].body, {
      tenant,
      control: null,
      terminal: false,
      cursor: null,
      limit: 50,
    })
    expectRoundTrip(operations['list-schedules'].outcomes.succeeded, { items: [card], next: null })
    for (const author of [{ kind: 'human' }, { kind: 'agent', session: 's-2' }, { kind: 'system' }])
      expectRoundTrip(operations['read-schedule'].outcomes.succeeded, { ...detail, author })
    const succeeded = operations['read-schedule'].outcomes.succeeded
    expect(readSample(succeeded, { ...detail, basis: { kind: 'owner' } }).ok).toBe(false)
  })

  it('carries a create and every manage action', () => {
    const create = { tenant, createId: 'c-1', definition: { x: 1 }, state: 'active', reason: null }
    expectRoundTrip(operations['create-schedule'].body, create)
    expectRoundTrip(operations['query-create-schedule'].body, create)
    for (const action of [
      { kind: 'rename', label: '新名字' },
      { kind: 'edit', instruction: { purpose: '写周报' } },
      { kind: 'revise', definition: { y: 2 }, reason: '改规则' },
      { kind: 'replace', definition: { y: 2 }, reason: '换掉' },
      { kind: 'pause', reason: null },
      { kind: 'stop', reason: '不要了' },
    ])
      expectRoundTrip(operations['manage-schedule'].body, {
        tenant,
        actionId: 'a-1',
        schedule: 'sched-1',
        revision: 2,
        action,
      })
  })

  it('carries the confirmation of an archive and its withdrawal, each recalled by the same body; a detail says whether the archive waits for its owner or who confirmed it', () => {
    for (const confirm of [true, false]) {
      const body = { tenant, actionId: 'a-2', schedule: 'sched-1', revision: 2, confirm }
      expectRoundTrip(operations['confirm-archive'].body, body)
      expectRoundTrip(operations['query-confirm-archive'].body, body)
    }
    const succeeded = operations['confirm-archive'].outcomes.succeeded
    const target = 'drb_1:成品库.keep:daily.md'
    expectRoundTrip(succeeded, { ...detail, archive: { state: 'awaiting', target } })
    expectRoundTrip(succeeded, {
      ...detail,
      archive: { state: 'confirmed', target, by: 'acc_1', at },
    })
    expect([
      readSample(succeeded, { ...detail, archive: { state: 'confirmed', target } }).ok,
      readSample(succeeded, { ...detail, archive: { state: 'awaiting', target, by: 'acc_1', at } })
        .ok,
      readSample(operations['list-schedules'].outcomes.succeeded, {
        items: [{ ...card, archive: { state: 'awaiting', target } }],
        next: null,
      }).ok,
    ]).toEqual([false, false, false])
    expect(Object.keys(operations['query-confirm-archive'].outcomes)).toEqual(
      Object.keys(operations['query-manage-schedule'].outcomes),
    )
  })

  it('previews a saved schedule or a definition, with the calendar of each time', () => {
    expectRoundTrip(operations.preview.body, {
      tenant,
      source: { kind: 'schedule', schedule: 's' },
      count: 3,
    })
    expectRoundTrip(operations.preview.body, {
      tenant,
      source: { kind: 'definition', definition: {} },
      count: 3,
    })
    const previewed = operations.preview.outcomes.succeeded
    expectRoundTrip(previewed, { upcoming: [upcoming], complete: true })
    expectRoundTrip(previewed, { upcoming: [upcoming], complete: true, remainingJobs: 2 })
    expectRoundTrip(previewed, { upcoming: [upcoming], complete: true, remainingJobs: null })
    expect(readSample(previewed, { upcoming: [], complete: true, remainingJobs: -1 }).ok).toBe(
      false,
    )
  })

  it('a Job reads where it is carried out: the run of a program, or a session with what its execution left; anything else is refused', () => {
    const read = operations['read-job'].outcomes.succeeded
    const moment = '2027-01-01T00:01:00.000Z'
    const carried = (where: unknown) => ({
      job: 'job-1',
      state: 'running',
      outcome: null,
      stop: 'none',
      origin: 'due',
      acceptedAt: moment,
      startedAt: moment,
      endedAt: null,
      schedule: 's',
      slot: moment,
      local: null,
      calendar: null,
      version: null,
      revision: 1,
      work: { kind: 'agent' },
      reason: null,
      where,
      events: [],
      notices: [],
    })
    const account = {
      definition: { name: 'coding', version: 'v7' },
      outcome: 'exit:X2',
      deliverables: ['report.md'],
      since: 'entry-3',
      run: 'run-1',
    }
    for (const where of [
      null,
      { kind: 'program', program: 'probe', execution: 'program:g:j' },
      { kind: 'session', session: 's-9', account: null },
      { kind: 'session', session: 's-9', account },
      {
        kind: 'session',
        session: 's-9',
        account: { ...account, definition: null, outcome: null, since: null, run: null },
      },
    ])
      expectRoundTrip(read, carried(where))
    for (const wrong of [
      { kind: 'session', session: 's-9' },
      { kind: 'elsewhere', session: 's-9', account: null },
      { kind: 'session', session: 's-9', account: { ...account, deliverables: 'report.md' } },
    ])
      expect(readSample(read, carried(wrong)).ok).toBe(false)
  })

  it('a Job reads its publication, return and archive each on its own: state, operation, target, result and refusal; a reader of the fifth revision does not see them', () => {
    const read = operations['read-job'].outcomes.succeeded
    const moment = '2027-01-01T00:01:00.000Z'
    const job = {
      job: 'job-1',
      state: 'concluded',
      outcome: 'succeeded',
      stop: 'none',
      origin: 'due',
      acceptedAt: moment,
      startedAt: moment,
      endedAt: moment,
      schedule: 's',
      slot: moment,
      local: null,
      calendar: null,
      version: null,
      revision: 1,
      work: { kind: 'agent' },
      reason: null,
      where: null,
      events: [],
      notices: [],
    }
    const result = {
      ref: 'series-1:2027-01-01T00:01:00.000Z',
      seriesId: 'series-1',
      scheduledAt: moment,
    }
    const delivery = (
      item: string,
      state: string,
      target: string | null,
      refusal: string | null,
    ) => ({
      item,
      state,
      at: moment,
      operationKey: `${item}:job-1`,
      target,
      result,
      ref: state === 'handed' ? `${item}-ref` : null,
      refusal,
    })
    const deliveries = [
      delivery('publication', 'handed', null, null),
      delivery('return', 'unknown', 'session-master', null),
      delivery('archive', 'refused', 'drb-1:reports.save:2027-01.md', 'the author is an agent'),
      {
        ...delivery('archive', 'pending', 'drb-1:reports.save:x.md', null),
        result: { ref: 'job-1', seriesId: null, scheduledAt: null },
      },
    ]
    expectRoundTrip(read, { ...job, deliveries })
    expectRoundTrip(read, job)
    for (const wrong of [
      delivery('notice', 'handed', null, null),
      delivery('archive', 'failed', 'drb-1:reports.save:x.md', null),
      { ...delivery('return', 'handed', 's', null), result: undefined },
    ])
      expect(readSample(read, { ...job, deliveries: [wrong] }).ok).toBe(false)
    const { rule } = read
    if (rule === undefined) throw new Error('a Job is read by a rule')
    const fields = (of: { kind: string; fields?: object }) => Object.keys(of.fields ?? {})
    expect(fields(rule).filter(name => !fields(projectRule(rule, 5)).includes(name))).toEqual([
      'deliveries',
    ])
  })

  it('an invalid answer says which code, and may say why in words; an edit carries the instruction as data, not as text', () => {
    const invalid = operations['manage-schedule'].outcomes.invalid
    expectRoundTrip(invalid, { code: 'invalid_input' })
    expectRoundTrip(invalid, { code: 'invalid_input', reason: 'A1.evidence: 要有证据' })
    expect(readSample(invalid, { reason: '没有代码' }).ok).toBe(false)
    const edit = (instruction: unknown) => ({
      tenant,
      actionId: 'a',
      schedule: 's',
      revision: 1,
      action: { kind: 'edit', instruction },
    })
    expectRoundTrip(operations['manage-schedule'].body, edit({ purpose: '写周报', criteria: [] }))
    expect(readSample(operations['manage-schedule'].body, edit(undefined)).ok).toBe(false)
  })

  it('refuses an unknown action, a negative revision and a bad agenda date', () => {
    const manage = {
      tenant,
      actionId: 'a',
      schedule: 's',
      revision: 1,
      action: { kind: 'reconfirm' },
    }
    expect(readSample(operations['manage-schedule'].body, manage).ok).toBe(false)
    expect(
      readSample(operations['manage-schedule'].body, {
        ...manage,
        revision: -1,
        action: { kind: 'pause', reason: null },
      }),
    ).toMatchObject({ ok: false })
    expect(
      readSample(operations['read-agenda'].body, {
        tenant,
        from: '2026-02-30',
        to: '2026-03-01',
        timezone: 'Asia/Shanghai',
        cursor: null,
      }),
    ).toMatchObject({ ok: false })
  })
})
