import { describe, expect, it } from 'vitest'
import type { BodyOf, LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { parseInstant } from '@omne-harness/utc-instant'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import { tenant, tenantCodec } from '@omne-harness/legal-identity'
import {
  DEFAULT_AGENT_RESULT_POLICY,
  ScheduleCandidateSchema,
  ScheduleFeatureCatalogSchema,
  SchedulePreviewViewSchema,
  ScheduleSubscriptionSchema,
  type ScheduleCallContext,
  type ScheduleInstant,
} from '@omne-harness/schedule-contract'
import { createScheduleContribution, type ScheduleFaces } from '@omne-harness/schedule-access'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'

const tenantId = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_00000000000000000000000000',
      account: 'acc_00000000000000000000000000',
    }),
  )
  if (!parsed.ok) throw new Error('fixture tenant')
  return tenant(parsed.value.organization, parsed.value.account)
})()
const call = { principal: {} as LoginIdentity } as never
const context = {
  requestId: 'r-1',
  owner: { kind: 'tenant', tenantId: 't', ownerId: 'a' },
} as unknown as ScheduleCallContext
const at = '2026-11-17T00:00:00.000Z'
const ID = '7d1c2c0e-3b1f-4a52-9c1b-8f3e2a6d5b40'
const REMINDER = { kind: 'reminder' }
const RULE = { kind: 'cron', expression: '0 9 * * *' }
const view = (control: string) => ({
  scheduleId: ID,
  owner: { kind: 'tenant', tenantId: 't', ownerId: 'a' },
  author: {
    kind: 'agent',
    actorRef: 'agent',
    originatingSessionRef: 'session-1',
    originatingCallRef: 'call-1',
  },
  createdBy: 'p',
  createdAt: at,
  definition: { label: control, purpose: REMINDER, recurrence: RULE },
  revision: 2,
  control,
  standing: { kind: 'ready' },
  nextOccurrence: null,
  subscription: null,
})
const error = (code: string) => ({
  code,
  message: code,
  retryable: false,
  requestId: 'r-1',
  details: {},
})
const tree = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 65536,
    maxDepth: 16,
    maxItems: 1024,
    maxMembers: 64,
    maxStringLength: 4096,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('tree')
  return read.value
}

const FOR_NEW = {
  agentDefinitionRef: 'coding',
  modes: { permission: 'never', environmentAdoptionRef: 'env@1', collaboration: 'co-work' },
  workspace: null,
} as const
type NewSessionDefaults = Parameters<typeof createScheduleContribution>[0]['newSessionDefaults']

function world(
  faces: Partial<Record<string, unknown>> | null,
  refused?: 'denied' | 'basis-unavailable',
  newSessionDefaults: NewSessionDefaults = async () => FOR_NEW,
  calendarTitleOf?: (calendar: string) => string | undefined,
) {
  const asked: [string, unknown][] = []
  const watchers: { tenantText: string; listener: { changed(): void; closed(): void } }[] = []
  const unwatched = { count: 0 }
  const reply = (name: string) => async (_context: unknown, input: unknown) => {
    asked.push([name, input])
    const value = faces?.[name]
    if (value instanceof Error) throw value
    return value
  }
  const all = ['list', 'get', 'revisions', 'agenda', 'preview', 'executions', 'features']
  const built =
    faces === null
      ? undefined
      : ({
          queries: Object.fromEntries(all.map(name => [name, reply(name)])),
          commands: {
            create: reply('create'),
            execute: reply('execute'),
            queryOperation: reply('queryOperation'),
            subscribe: reply('subscribe'),
            changeSubscription: reply('changeSubscription'),
          },
          jobs: {
            get: reply('job.get'),
            ofExecution: reply('job.ofExecution'),
            cancel: reply('job.cancel'),
            queryCancel: reply('job.queryCancel'),
            start: reply('job.start'),
            queryStart: reply('job.queryStart'),
            watch: (tenantText: string, listener: { changed(): void; closed(): void }) => {
              watchers.push({ tenantText, listener })
              return () => {
                unwatched.count += 1
              }
            },
          },
        } as unknown as ScheduleFaces)
  const contribution = createScheduleContribution({
    principals: {
      async actingFor() {
        return refused === undefined ? { ok: {} as Principal } : { refused }
      },
      contextOf: () => context,
    },
    faces: () => built,
    requestId: () => 'r-1',
    clock: { now: () => at as ScheduleInstant },
    newSessionDefaults,
    ...(calendarTitleOf === undefined ? {} : { calendarTitleOf }),
  })
  return {
    ops: contribution.operations,
    observe: contribution.observations['observe-jobs'],
    asked,
    watchers,
    unwatched,
  }
}
const list = { tenant: tenantId, control: null, terminal: false, cursor: null, limit: 50 }
type ManageAction = BodyOf<ScheduleProtocol['operations']['manage-schedule']>['action']
const manage = (action: ManageAction) => ({
  tenant: tenantId,
  actionId: 'a-1',
  schedule: ID,
  revision: 2,
  action,
})

describe('the first three steps', () => {
  it.each([
    ['a refused login', {}, 'denied' as const, 'denied'],
    ['an unavailable identity', {}, 'basis-unavailable' as const, 'basis-unavailable'],
    ['no schedule row', null, undefined, 'basis-unavailable'],
  ])('%s stops before the domain', async (_label, faces, refused, outcome) => {
    const { ops, asked } = world(faces, refused)
    expect(await ops['list-schedules'](call, list)).toEqual({ outcome })
    expect(await ops['manage-schedule'](call, manage({ kind: 'pause', reason: null }))).toEqual({
      outcome,
    })
    expect(asked).toEqual([])
  })
})

describe('reads', () => {
  it('hides terminal schedules unless the caller asks for them', async () => {
    const page = {
      kind: 'ok',
      value: { items: [view('active'), view('stopped'), view('discarded')], nextCursor: null },
    }
    const shown = await world({ list: page }).ops['list-schedules'](call, list)
    expect(shown).toMatchObject({ outcome: 'succeeded', body: { items: [{ control: 'active' }] } })
    const all = await world({ list: page }).ops['list-schedules'](call, { ...list, terminal: true })
    expect(all).toMatchObject({ body: { items: [{}, {}, {}] } })
  })

  it('answers a schedule with who created it, and with no consent it took effect on', async () => {
    const { ops } = world({ get: { kind: 'ok', value: view('active') } })
    const answer = await ops['read-schedule'](call, { tenant: tenantId, schedule: ID })
    expect(answer).toMatchObject({
      outcome: 'succeeded',
      body: { author: { kind: 'agent', session: 'session-1' } },
    })
    expect((answer as { body: object }).body).not.toHaveProperty('basis')
    expect((answer as { body: object }).body).not.toHaveProperty('reasons')
  })

  it('says why a blocked schedule cannot run', async () => {
    const blocked = {
      ...view('active'),
      standing: { kind: 'blocked', reasons: ['carrier-missing:notification'] },
    }
    const { ops } = world({ get: { kind: 'ok', value: blocked } })
    expect(await ops['read-schedule'](call, { tenant: tenantId, schedule: ID })).toMatchObject({
      outcome: 'succeeded',
      body: { standing: 'blocked', reasons: ['carrier-missing:notification'] },
    })
  })

  it('answers another tenant and a missing schedule the same way', async () => {
    for (const code of ['forbidden', 'not_found'])
      expect(
        await world({ get: { kind: 'error', error: error(code) } }).ops['read-schedule'](call, {
          tenant: tenantId,
          schedule: ID,
        }),
      ).toEqual({ outcome: 'not-visible', body: {} })
  })

  it('answers an unavailable basis when a read throws', async () => {
    expect(await world({ list: new Error('down') }).ops['list-schedules'](call, list)).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('names a coverage gap of the agenda', async () => {
    const { ops } = world({ agenda: { kind: 'error', error: error('coverage_insufficient') } })
    expect(
      await ops['read-agenda'](call, {
        tenant: tenantId,
        from: '2026-11-01',
        to: '2026-12-01',
        timezone: 'Asia/Shanghai',
        cursor: null,
      }),
    ).toEqual({ outcome: 'unsupported', body: { code: 'coverage_insufficient' } })
  })
})

describe('writes', () => {
  it('turns a thrown or unknown write into unknown, never a success or a failure', async () => {
    for (const execute of [
      new Error('lost'),
      { kind: 'unknown', operationRef: 'o', retryAfterMs: 0 },
    ])
      expect(
        await world({ execute }).ops['manage-schedule'](
          call,
          manage({ kind: 'pause', reason: null }),
        ),
      ).toEqual({ outcome: 'unknown' })
  })

  it.each([
    ['revision_conflict', { outcome: 'conflict', body: { code: 'revision_conflict' } }],
    ['capacity_exceeded', { outcome: 'limited', body: {} }],
    [
      'invalid_transition',
      { outcome: 'invalid', body: { code: 'invalid_transition', reason: 'invalid_transition' } },
    ],
    ['forbidden', { outcome: 'not-visible', body: {} }],
    ['provider_failure', { outcome: 'basis-unavailable' }],
  ])('maps the refusal %s', async (code, outcome) => {
    const { ops } = world({ execute: { kind: 'rejected', error: error(code) } })
    expect(await ops['manage-schedule'](call, manage({ kind: 'stop', reason: null }))).toEqual(
      outcome,
    )
  })

  it('hands on why the domain found the input invalid: the reason an executor gave for refusing work reaches the person', async () => {
    const why = { ...error('invalid_input'), message: 'A1.evidence: 无人值守的目标要有证据' }
    const { ops } = world({ execute: { kind: 'rejected', error: why } })
    expect(
      await ops['manage-schedule'](
        call,
        manage({ kind: 'edit', instruction: tree({ purpose: '写周报' }) }),
      ),
    ).toEqual({ outcome: 'invalid', body: { code: 'invalid_input', reason: why.message } })
  })

  it('derives the same operation key from the same client id, and refuses an invalid definition before the domain', async () => {
    const { ops, asked } = world({
      create: { kind: 'committed', operationRef: 'o', value: view('active'), replayed: false },
    })
    const body = {
      tenant: tenantId,
      createId: 'c-1',
      definition: tree({ label: 'x' }),
      state: 'active' as const,
      reason: null,
    }
    expect(await ops['create-schedule'](call, body)).toEqual({
      outcome: 'invalid',
      body: { code: 'invalid_input' },
    })
    expect(asked).toEqual([])
  })

  it('sends each human action as the domain command', async () => {
    const committed = {
      kind: 'committed',
      operationRef: 'o',
      value: view('paused'),
      replayed: false,
    }
    const { ops, asked } = world({ execute: committed })
    await ops['manage-schedule'](call, manage({ kind: 'rename', label: '新名字' }))
    await ops['manage-schedule'](call, manage({ kind: 'resume', reason: '回来' }))
    expect(asked.map(([, input]) => input)).toMatchObject([
      {
        action: 'update',
        patch: { kind: 'label', label: '新名字' },
        meta: { expectedRevision: 2 },
      },
      { action: 'resume', reason: '回来' },
    ])
    const [first, second] = asked.map(
      ([, input]) => (input as { meta: { operationKey: string } }).meta.operationKey,
    )
    expect(first).toBe(second)
  })
})

const DEFINITION = tree({
  label: '交月报',
  recurrence: {
    kind: 'position',
    period: 'month',
    interval: 1,
    begin: '2026-11-01T00:00:00',
    until: null,
    ordinal: 'last',
    selector: { kind: 'workingDay' },
    times: ['17:00:00'],
  },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  binding: { kind: 'followUserEnvironment' },
  calendarOverlay: null,
  purpose: {
    kind: 'reminder',
    content: { title: '月报', body: '交本月的月报' },
    admissionPolicy: 'reminder-window-v1',
    overlap: 'parallel',
  },
})
const create = {
  tenant: tenantId,
  createId: 'c-1',
  definition: DEFINITION,
  state: 'active' as const,
  reason: null,
}

describe('preview', () => {
  const basis = {
    timezone: 'Asia/Shanghai',
    tzdbVersion: '2026a',
    calendarId: 'cn-legal-holidays',
    calendarVersionId: 'v1',
    publicationGeneration: 1,
    environmentRevision: null,
    ruleEngineVersion: 'r1',
    definitionRevision: 0,
  }
  const candidate = {
    sourceKeys: ['daily'],
    originalLocals: ['2026-11-30T17:00:00'],
    adjustedLocal: '2026-11-30T17:00:00',
    scheduledAt: '2026-11-30T09:00:00.000Z',
    dueAt: null,
    utcOffset: '+08:00',
    dstDisposition: 'unique' as const,
    dateExplanation: [],
    basis,
    eligibleOrdinal: 1,
  }
  const instant = (text: string) => {
    const parsed = parseInstant(text)
    if (!parsed.ok) throw new TypeError(text)
    return parsed.value
  }
  const previewView = SchedulePreviewViewSchema.parse({
    candidates: [candidate],
    excluded: [],
    basis,
    complete: true,
    observedThrough: '2026-11-30T09:00:00.000Z',
    reason: null,
    remainingEligible: 3,
    remainingJobs: 2,
  })

  it('previews a definition, at most a hundred times, names the calendar of each time and how many more Jobs it takes', async () => {
    const { ops, asked } = world({
      preview: { kind: 'ok', value: previewView },
    })
    const answer = await ops.preview(call, {
      tenant: tenantId,
      source: { kind: 'definition', definition: DEFINITION },
      count: 500,
    })
    expect(answer).toEqual({
      outcome: 'succeeded',
      body: {
        upcoming: [
          {
            at: instant('2026-11-30T09:00:00.000Z'),
            local: '2026-11-30T17:00:00',
            calendar: 'cn-legal-holidays',
            version: 'v1',
          },
        ],
        complete: true,
        remainingJobs: 2,
      },
    })
    expect(asked).toMatchObject([
      ['preview', { source: { kind: 'inline' }, count: 100, after: at }],
    ])
  })

  it.each([
    ['search_limit', { outcome: 'unsupported', body: { code: 'search_limit' } }],
    ['deadline_exceeded', { outcome: 'basis-unavailable' }],
  ])('a preview that ends in %s answers it in its outcome', async (code, outcome) => {
    const { ops } = world({ preview: { kind: 'error', error: error(code) } })
    expect(
      await ops.preview(call, {
        tenant: tenantId,
        source: { kind: 'definition', definition: DEFINITION },
        count: 3,
      }),
    ).toEqual(outcome)
  })

  it.each([
    ['search_limit', { outcome: 'unsupported', body: { code: 'search_limit' } }],
    ['explanation_limit', { outcome: 'unsupported', body: { code: 'search_limit' } }],
    ['deadline_exceeded', { outcome: 'basis-unavailable' }],
  ])(
    'a preview cut short by %s before any time was found is not one with no next time',
    async (reason, outcome) => {
      const cut = SchedulePreviewViewSchema.parse({ ...previewView, complete: false, reason })
      const asked = async (value: object) =>
        await world({ preview: { kind: 'ok', value } }).ops.preview(call, {
          tenant: tenantId,
          source: { kind: 'definition', definition: DEFINITION },
          count: 3,
        })
      expect(await asked({ ...cut, candidates: [] })).toEqual(outcome)
      expect(await asked(cut)).toMatchObject({ outcome: 'succeeded', body: { complete: false } })
    },
  )

  it('gives each time the name of its calendar when the calendar has one', async () => {
    const titles: Readonly<Record<string, string>> = { 'cn-legal-holidays': '中国法定节假日' }
    const daily = {
      ...candidate,
      basis: { calendarId: null, calendarVersionId: null },
    }
    const unnamed = { ...candidate, basis: { calendarId: 'kr-holidays', calendarVersionId: 'v1' } }
    const { ops } = world(
      {
        preview: { kind: 'ok', value: { candidates: [candidate, daily, unnamed], complete: true } },
      },
      undefined,
      undefined,
      calendar => titles[calendar],
    )
    const answer = await ops.preview(call, {
      tenant: tenantId,
      source: { kind: 'definition', definition: DEFINITION },
      count: 3,
    })
    expect(
      answer.outcome === 'succeeded'
        ? answer.body.upcoming.map(item => [item.calendar, item.calendarTitle])
        : answer,
    ).toEqual([
      ['cn-legal-holidays', '中国法定节假日'],
      [null, undefined],
      ['kr-holidays', undefined],
    ])
  })

  it.each([
    [
      { kind: 'schedule' as const, schedule: 'not-an-id' },
      { outcome: 'not-visible', body: {} },
    ],
    [
      { kind: 'definition' as const, definition: tree({ label: 'x' }) },
      { outcome: 'invalid', body: { code: 'invalid_input' } },
    ],
  ])('refuses a source it cannot name before the domain: %j', async (source, outcome) => {
    const { ops, asked } = world({})
    expect(await ops.preview(call, { tenant: tenantId, source, count: 3 })).toEqual(outcome)
    expect(asked).toEqual([])
  })

  it('previews a saved schedule by its id, and maps a refusal and a throw', async () => {
    const source = { kind: 'schedule' as const, schedule: ID }
    const body = { tenant: tenantId, source, count: 3 }
    const refusedPreview = world({ preview: { kind: 'error', error: error('not_found') } })
    expect(await refusedPreview.ops.preview(call, body)).toEqual({
      outcome: 'not-visible',
      body: {},
    })
    expect(refusedPreview.asked).toMatchObject([
      ['preview', { source: { kind: 'schedule', scheduleId: ID } }],
    ])
    expect(await world({ preview: new Error('down') }).ops.preview(call, body)).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('revisions', () => {
  const body = { tenant: tenantId, schedule: ID, cursor: null, limit: 1000 }
  const revision = {
    scheduleId: ID,
    revision: 3,
    stateRevision: 2,
    definitionRevision: 1,
    actor: { kind: 'human', actorRef: 'a' },
    action: 'pause',
    occurredAt: at,
    reason: null,
  }

  it('shows each change with the schedule revision it made', async () => {
    const { ops, asked } = world({
      revisions: { kind: 'ok', value: { items: [revision], nextCursor: 'n' } },
    })
    expect(await ops['read-revisions'](call, body)).toMatchObject({
      outcome: 'succeeded',
      body: { items: [{ revision: 3, action: 'pause', actor: 'human' }], next: 'n' },
    })
    expect(asked).toMatchObject([['revisions', { limit: 500 }]])
  })

  it.each([
    ['an id that is not one', { ...body, schedule: 'x' }, {}, { outcome: 'not-visible', body: {} }],
    [
      'another tenant',
      body,
      { revisions: { kind: 'error', error: error('forbidden') } },
      { outcome: 'not-visible', body: {} },
    ],
    ['a throw', body, { revisions: new Error('down') }, { outcome: 'basis-unavailable' }],
  ])('answers %s', async (_, input, faces, outcome) => {
    expect(await world(faces).ops['read-revisions'](call, input)).toEqual(outcome)
  })
})

describe('a read whose basis changed', () => {
  const older = { ...error('stale_cursor'), message: 'This cursor is of an older list' }
  const one = { tenant: tenantId, schedule: ID }
  const range = { from: '2026-11-01' as never, to: '2026-12-01' as never, timezone: 'UTC' }

  it('after a cursor is said as what it is, with the reason of the domain', async () => {
    const refused = { kind: 'error', error: older }
    const { ops } = world({ list: refused, executions: refused, agenda: refused })
    const cursor = 'c-1'
    const jobs = { ...one, cursor, limit: 20 }
    const agenda = { tenant: tenantId, ...range, cursor }
    const said = { outcome: 'invalid', body: { code: 'stale_cursor', reason: older.message } }
    expect(wire('list-schedules', await ops['list-schedules'](call, { ...list, cursor }))).toEqual(
      said,
    )
    expect(wire('list-jobs', await ops['list-jobs'](call, jobs))).toEqual(said)
    expect(wire('read-agenda', await ops['read-agenda'](call, agenda))).toEqual(said)
  })

  it('without one, and never holding still, is an unavailable basis in every query: the same request is right a moment later', async () => {
    const names = ['list', 'get', 'revisions', 'executions', 'agenda', 'preview', 'features']
    const moving = { kind: 'error', error: error('stale_basis') }
    const { ops } = world(Object.fromEntries(names.map(name => [name, moving])))
    const paged = { ...one, cursor: null, limit: 20 }
    const source = { kind: 'schedule' as const, schedule: ID }
    const answers = [
      await ops['list-schedules'](call, list),
      await ops['read-schedule'](call, one),
      await ops['read-revisions'](call, paged),
      await ops['list-jobs'](call, paged),
      await ops['read-agenda'](call, { tenant: tenantId, ...range, cursor: null }),
      await ops.preview(call, { tenant: tenantId, source, count: 3 }),
      await ops['list-features'](call, { tenant: tenantId }),
    ]
    expect(answers).toEqual(names.map(() => ({ outcome: 'basis-unavailable' })))
  })
})

describe('recall', () => {
  const committed = {
    kind: 'ok',
    value: { kind: 'committed', operationRef: 'o', result: view('active'), replayed: true },
  }

  it('recalls a create by the same client id, with the same address the create used', async () => {
    const { ops, asked } = world({ queryOperation: committed })
    expect(await ops['query-create-schedule'](call, create)).toMatchObject({
      outcome: 'succeeded',
      body: { schedule: ID },
    })
    expect(asked).toMatchObject([['queryOperation', { kind: 'identity' }]])
  })

  it.each([
    [
      'not committed',
      { kind: 'ok', value: { kind: 'notCommitted' } },
      { outcome: 'not-committed', body: {} },
    ],
    ['still pending', { kind: 'ok', value: { kind: 'pending' } }, { outcome: 'basis-unavailable' }],
    [
      'rejected',
      { kind: 'ok', value: { kind: 'rejected', error: error('revision_conflict') } },
      { outcome: 'not-committed', body: {} },
    ],
    [
      'unreadable',
      { kind: 'error', error: error('provider_failure') },
      { outcome: 'basis-unavailable' },
    ],
    ['a throw', new Error('down'), { outcome: 'basis-unavailable' }],
  ])('answers a create recall that is %s', async (_, queryOperation, outcome) => {
    expect(await world({ queryOperation }).ops['query-create-schedule'](call, create)).toEqual(
      outcome,
    )
  })

  it('answers a create it could never have sent as not committed, without asking', async () => {
    const { ops, asked } = world({})
    expect(
      await ops['query-create-schedule'](call, { ...create, definition: tree({ label: 'x' }) }),
    ).toEqual({ outcome: 'not-committed', body: {} })
    expect(asked).toEqual([])
  })

  it('recalls a manage action, and answers a refused one as the caller would have seen it', async () => {
    expect(
      await world({ queryOperation: committed }).ops['query-manage-schedule'](
        call,
        manage({ kind: 'pause', reason: null }),
      ),
    ).toMatchObject({ outcome: 'succeeded' })
    expect(
      await world({
        queryOperation: { kind: 'ok', value: { kind: 'rejected', error: error('not_found') } },
      }).ops['query-manage-schedule'](call, manage({ kind: 'pause', reason: null })),
    ).toEqual({ outcome: 'not-visible', body: {} })
    const { ops, asked } = world({})
    expect(
      await ops['query-manage-schedule'](call, {
        ...manage({ kind: 'pause', reason: null }),
        schedule: 'x',
      }),
    ).toEqual({ outcome: 'not-visible', body: {} })
    expect(asked).toEqual([])
  })
})

/** A schedule an agent made that archives each period into TARGET, as its view stands confirmed or not. */
const TARGET = 'drb_1:成品库.keep:daily.md'
const archiving = (archiveConfirmation: unknown) => ({
  ...view('active'),
  definition: {
    label: 'daily',
    recurrence: RULE,
    purpose: {
      kind: 'execution',
      work: {
        kind: 'agent',
        resultPolicy: { archive: { kind: 'provider', providerRef: 'drb', targetRef: TARGET } },
      },
    },
  },
  archiveConfirmation,
})
const confirming = (confirm: boolean) => ({
  tenant: tenantId,
  actionId: 'a-9',
  schedule: ID,
  revision: 2,
  confirm,
})

describe('the confirmation of an archive', () => {
  const done = (value: unknown) => ({
    kind: 'committed',
    operationRef: 'o',
    value,
    replayed: false,
  })

  it("sends the owner's word and its withdrawal as the two domain commands, under one key per client id, and answers whether the archive still waits", async () => {
    const waiting = world({ execute: done(archiving(null)) })
    const answer = await waiting.ops['confirm-archive'](call, confirming(false))
    expect(answer).toMatchObject({
      outcome: 'succeeded',
      body: { archive: { state: 'awaiting', target: TARGET } },
    })
    const confirmed = { by: 'acc_1', at, targetRef: TARGET }
    const stands = world({ execute: done(archiving(confirmed)) })
    expect(
      wire('confirm-archive', await stands.ops['confirm-archive'](call, confirming(true))),
    ).toMatchObject({
      outcome: 'succeeded',
      body: { archive: { state: 'confirmed', target: TARGET, by: 'acc_1', at } },
    })
    const sent = [...waiting.asked, ...stands.asked].map(([, input]) => input)
    expect(sent).toMatchObject([
      { scheduleId: ID, action: 'withdrawArchiveConfirmation', reason: null },
      { scheduleId: ID, action: 'confirmArchive', reason: null, meta: { expectedRevision: 2 } },
    ])
    const keys = sent.map(input => (input as { meta: { operationKey: string } }).meta.operationKey)
    expect([keys[0] === keys[1], keys[0]?.startsWith('confirm-archive:')]).toEqual([true, true])
  })

  it('says nothing of an archive where none waits for the owner: a confirmation of another target is none of this one', async () => {
    const other = world({ get: ok(archiving({ by: 'acc_1', at, targetRef: 'drb_2:a.keep:x' })) })
    const read = { tenant: tenantId, schedule: ID }
    expect(await other.ops['read-schedule'](call, read)).toMatchObject({
      body: { archive: { state: 'awaiting', target: TARGET } },
    })
    const plain = await world({ get: ok(view('active')) }).ops['read-schedule'](call, read)
    expect('archive' in (plain as { body: object }).body).toBe(false)
  })

  it('answers a refusal as the domain gave it, a conflict of revisions too; an unknown write stays unknown; a malformed id is refused before asking', async () => {
    const refusing = (code: string) =>
      world({ execute: { kind: 'rejected', error: error(code) } }).ops['confirm-archive'](
        call,
        confirming(true),
      )
    expect([
      await refusing('invalid_transition'),
      await refusing('revision_conflict'),
      await refusing('forbidden'),
    ]).toMatchObject([
      { outcome: 'invalid', body: { code: 'invalid_transition' } },
      { outcome: 'conflict', body: { code: 'revision_conflict' } },
      { outcome: 'not-visible' },
    ])
    const unknown = world({ execute: new Error('the wire broke') })
    expect(await unknown.ops['confirm-archive'](call, confirming(true))).toMatchObject({
      outcome: 'unknown',
    })
    const { ops, asked } = world({})
    expect(await ops['confirm-archive'](call, { ...confirming(true), schedule: 'x' })).toEqual({
      outcome: 'invalid',
      body: { code: 'invalid_input' },
    })
    expect(asked).toEqual([])
  })

  it('is recalled by the same body: committed is the schedule, never committed says so, and a malformed id was never sent', async () => {
    const committed = {
      kind: 'ok',
      value: { kind: 'committed', operationRef: 'o', result: archiving(null), replayed: true },
    }
    const recalled = world({ queryOperation: committed })
    expect(await recalled.ops['query-confirm-archive'](call, confirming(true))).toMatchObject({
      outcome: 'succeeded',
      body: { archive: { state: 'awaiting' } },
    })
    expect(recalled.asked).toMatchObject([
      [
        'queryOperation',
        {
          identity: { operation: 'schedule.confirmArchive', aggregate: { kind: 'entity', id: ID } },
        },
      ],
    ])
    const { ops, asked } = world({})
    expect(
      await ops['query-confirm-archive'](call, { ...confirming(true), schedule: 'x' }),
    ).toEqual({ outcome: 'not-visible', body: {} })
    expect(asked).toEqual([])
  })
})

describe('the remaining human actions', () => {
  const committed = { kind: 'committed', operationRef: 'o', value: view('draft'), replayed: false }

  it('sends an edit, a revision of a draft and a replacement as their domain commands', async () => {
    const { ops, asked } = world({ execute: committed })
    await ops['manage-schedule'](
      call,
      manage({ kind: 'edit', instruction: tree({ purpose: '写周报' }) }),
    )
    await ops['manage-schedule'](
      call,
      manage({ kind: 'revise', definition: DEFINITION, reason: '改时间' }),
    )
    await ops['manage-schedule'](
      call,
      manage({ kind: 'replace', definition: DEFINITION, reason: '换' }),
    )
    expect(asked.map(([, input]) => input)).toMatchObject([
      {
        action: 'update',
        patch: { kind: 'executionText', instruction: { purpose: '写周报' }, label: null },
      },
      { action: 'reviseDraft', reason: '改时间', definition: { label: '交月报' } },
      { action: 'replace', reason: '换', successor: { label: '交月报' } },
    ])
  })

  it.each([
    [
      'a schedule id that is not one',
      { ...manage({ kind: 'pause', reason: null }), schedule: 'x' },
    ],
    [
      'a revision with an invalid definition',
      manage({ kind: 'revise', definition: tree({ label: 'x' }), reason: 'r' }),
    ],
    [
      'a replacement with an invalid definition',
      manage({ kind: 'replace', definition: tree({ label: 'x' }), reason: 'r' }),
    ],
  ])('refuses %s before the domain', async (_, body) => {
    const { ops, asked } = world({})
    expect(await ops['manage-schedule'](call, body)).toEqual({
      outcome: 'invalid',
      body: { code: 'invalid_input' },
    })
    expect(asked).toEqual([])
  })
})

/** An answer as the client receives it: the succeeded body written through the operation's codec. */
function wire(op: keyof ScheduleProtocol['operations'], answer: unknown): unknown {
  const value = answer as { outcome: string; body?: unknown }
  if (value.outcome !== 'succeeded') return value
  const written = scheduleProtocol.operations[op].outcomes.succeeded.write(value.body as never, {
    maxBytes: 100_000,
    maxDepth: 50,
    maxItems: 10_000,
    maxMembers: 100,
    maxStringLength: 10_000,
    maxNumberLength: 100,
  })
  if (!written.ok) throw new Error('not writable')
  return { outcome: 'succeeded', body: JSON.parse(writeJsonText(written.value)) }
}

const JOB = '0d6c1f8e-2a4b-4c3d-8e5f-6a7b8c9d0e1f'
const summary = {
  jobId: JOB,
  revision: 3,
  acceptedAt: at,
  body: {
    kind: 'execution',
    executionRef: 'program:g:j',
    executionState: 'running',
    terminalReceiptRef: null,
    outcome: null,
  },
  stopState: 'none',
  stopOperationRef: null,
  stopReceiptRef: null,
}
const run = { origin: 'due', startedAt: at, endedAt: null }
const detail = {
  job: summary,
  run,
  scheduleId: ID,
  slot: null,
  purpose: {
    kind: 'execution',
    work: { kind: 'program', programRef: 'probe', input: {} },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'parallel',
    misfire: null,
  },
  definitionRevision: 1,
  reason: null,
  executionWhere: { kind: 'program', programRef: 'probe', executionRef: 'program:g:j' },
  events: [{ seq: 1, kind: 'accepted', at }],
  notices: [{ event: 'succeeded', state: 'handed', at, ref: 'notice-1', refusal: null }],
}
const shownJob = {
  job: JOB,
  state: 'running',
  outcome: null,
  stop: 'none',
  origin: 'due',
  acceptedAt: at,
  startedAt: at,
  endedAt: null,
  schedule: ID,
  slot: null,
  local: null,
  calendar: null,
  version: null,
  revision: 1,
  work: { kind: 'program', programRef: 'probe', input: {} },
  reason: null,
  where: { kind: 'program', program: 'probe', execution: 'program:g:j' },
  events: [{ seq: 1, kind: 'accepted', at }],
  notices: [{ event: 'succeeded', state: 'handed', at, ref: 'notice-1', refusal: null }],
}
const ok = (value: unknown) => ({ kind: 'ok', value })
const failed = (code: string) => ({ kind: 'error', error: error(code) })
const work = tree({ kind: 'program', programRef: 'probe', input: {} })

describe('Jobs: list, read, cancel, start', () => {
  it('lists the history of a schedule or the tenant, row by row; a malformed id is not visible without asking', async () => {
    const rows = [
      {
        kind: 'lapse',
        rowRef: 'lapse:1',
        scheduleId: ID,
        originalScheduledAt: at,
        through: at,
        cause: 'stopped',
        reason: 'catch-up-none',
        count: 2,
        selected: 0,
      },
      {
        kind: 'direct',
        rowRef: 'direct:1',
        originalScheduledAt: at,
        job: summary,
        run: { ...run, reason: 'interrupted' },
      },
    ]
    const w = world({ executions: ok({ items: rows, nextCursor: 'c-2' }) })
    const body = { tenant: tenantId, schedule: null, cursor: null, limit: 500 }
    expect(wire('list-jobs', await w.ops['list-jobs'](call, body))).toMatchObject({
      outcome: 'succeeded',
      body: {
        items: [
          { kind: 'lapse', row: 'lapse:1', count: 2, through: at },
          {
            kind: 'direct',
            row: 'direct:1',
            job: { job: JOB, state: 'running', reason: 'interrupted' },
          },
        ],
        next: 'c-2',
      },
    })
    expect(w.asked).toEqual([
      ['executions', { scheduleId: null, from: null, to: null, cursor: null, limit: 200 }],
    ])
    const malformed = world({})
    expect(
      wire('list-jobs', await malformed.ops['list-jobs'](call, { ...body, schedule: 'not-an-id' })),
    ).toEqual({
      outcome: 'not-visible',
      body: {},
    })
    expect(malformed.asked).toEqual([])
    expect(
      wire(
        'list-jobs',
        await world({ executions: failed('not_found') }).ops['list-jobs'](call, {
          ...body,
          schedule: ID,
        }),
      ),
    ).toEqual({ outcome: 'not-visible', body: {} })
    expect(
      wire(
        'list-jobs',
        await world({ executions: new Error('down') }).ops['list-jobs'](call, body),
      ),
    ).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('reads a Job that runs in a session with what its execution left, or with the session alone when that could not be read; the answer goes over the wire', async () => {
    const read = async (account: unknown) => {
      const where = { kind: 'session', sessionRef: 's-9', account }
      const { ops } = world({ 'job.get': ok({ ...detail, executionWhere: where }) })
      const answer = wire('read-job', await ops['read-job'](call, { tenant: tenantId, job: JOB }))
      return (answer as { body: { where: unknown } }).body.where
    }
    expect(await read(null)).toEqual({ kind: 'session', session: 's-9', account: null })
    expect(
      await read({
        adopted: { name: 'coding', version: 'v7' },
        outcome: 'achieved',
        deliverables: ['report.md'],
        since: 'entry-3',
        run: 'run-1',
      }),
    ).toEqual({
      kind: 'session',
      session: 's-9',
      account: {
        definition: { name: 'coding', version: 'v7' },
        outcome: 'achieved',
        deliverables: ['report.md'],
        since: 'entry-3',
        run: 'run-1',
      },
    })
  })

  it('reads the Jobs a session carries out or carried out, as Job details; a refusal or a throw is an unavailable basis', async () => {
    const body = { tenant: tenantId, session: 's-9' }
    const { ops, asked } = world({ 'job.ofExecution': ok([detail, detail]) })
    expect(wire('read-session-jobs', await ops['read-session-jobs'](call, body))).toEqual({
      outcome: 'succeeded',
      body: { items: [shownJob, shownJob] },
    })
    expect(asked).toEqual([['job.ofExecution', { executionRef: 's-9', limit: 20 }]])
    for (const answer of [failed('not_found'), new Error('x')])
      expect(
        await world({ 'job.ofExecution': answer }).ops['read-session-jobs'](call, body),
      ).toEqual({ outcome: 'basis-unavailable' })
    expect(await world({ 'job.ofExecution': ok([]) }).ops['read-session-jobs'](call, body)).toEqual(
      { outcome: 'succeeded', body: { items: [] } },
    )
  })

  it('reads one Job in full; another tenant and a missing one answer the same; a throw is an unavailable basis', async () => {
    const body = { tenant: tenantId, job: JOB }
    expect(
      wire('read-job', await world({ 'job.get': ok(detail) }).ops['read-job'](call, body)),
    ).toEqual({
      outcome: 'succeeded',
      body: shownJob,
    })
    expect(
      wire('read-job', await world({ 'job.get': failed('not_found') }).ops['read-job'](call, body)),
    ).toEqual({
      outcome: 'not-visible',
      body: {},
    })
    expect(
      wire('read-job', await world({ 'job.get': new Error('x') }).ops['read-job'](call, body)),
    ).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('hands the publication, return and archive of a Job as the domain answers them, each on its own; a domain that reads none gives none', async () => {
    const result = { ref: `series-1:${at}`, seriesId: 'series-1', scheduledAt: at }
    const deliveries = [
      {
        item: 'publication',
        state: 'handed',
        at,
        operationKey: 'k-publication',
        target: null,
        result,
        ref: 'published-1',
        refusal: null,
      },
      {
        item: 'return',
        state: 'unknown',
        at,
        operationKey: 'k-return',
        target: 'session-master',
        result,
        ref: null,
        refusal: null,
      },
      {
        item: 'archive',
        state: 'refused',
        at,
        operationKey: 'k-archive',
        target: 'drb-1:reports.save:2026-11.md',
        result: { ref: JOB, seriesId: null, scheduledAt: null },
        ref: null,
        refusal: 'the author is an agent',
      },
    ]
    const body = { tenant: tenantId, job: JOB }
    const read = async (answer: unknown) =>
      wire('read-job', await world({ 'job.get': ok(answer) }).ops['read-job'](call, body))
    expect(await read({ ...detail, deliveries })).toEqual({
      outcome: 'succeeded',
      body: { ...shownJob, deliveries },
    })
    expect(await read({ ...detail, deliveries: [] })).toEqual({
      outcome: 'succeeded',
      body: { ...shownJob, deliveries: [] },
    })
    expect(await read(detail)).toEqual({ outcome: 'succeeded', body: shownJob })
  })

  it('leaves out the two events of a published result: schedule/v3 cannot say them, and they reach their audience through Notification', async () => {
    const result = (event: string) => ({ event, state: 'pending', at, ref: null, refusal: null })
    const notices = [...detail.notices, result('result.notify'), result('result.inbox')]
    const body = { tenant: tenantId, job: JOB }
    const ops = world({ 'job.get': ok({ ...detail, notices }) }).ops
    expect(wire('read-job', await ops['read-job'](call, body))).toEqual({
      outcome: 'succeeded',
      body: shownJob,
    })
  })

  it('cancels with a key from the tenant, the client id and the Job; unknown and a throw are unknown', async () => {
    const body = { tenant: tenantId, actionId: 'c-1', job: JOB }
    const committed = world({ 'job.cancel': ok({ outcome: 'committed', detail }) })
    expect(wire('cancel-job', await committed.ops['cancel-job'](call, body))).toEqual({
      outcome: 'succeeded',
      body: { changed: true, job: shownJob },
    })
    const again = world({ 'job.cancel': ok({ outcome: 'noChange', detail }) })
    expect(wire('cancel-job', await again.ops['cancel-job'](call, body))).toEqual({
      outcome: 'succeeded',
      body: { changed: false, job: shownJob },
    })
    expect(committed.asked[0]?.[1]).toEqual(again.asked[0]?.[1])
    const unknown = { outcome: 'unknown', detail: null }
    expect(
      wire('cancel-job', await world({ 'job.cancel': ok(unknown) }).ops['cancel-job'](call, body)),
    ).toEqual({
      outcome: 'unknown',
    })
    expect(
      wire(
        'cancel-job',
        await world({ 'job.cancel': new Error('x') }).ops['cancel-job'](call, body),
      ),
    ).toEqual({
      outcome: 'unknown',
    })
    expect(
      wire(
        'cancel-job',
        await world({ 'job.cancel': failed('not_found') }).ops['cancel-job'](call, body),
      ),
    ).toEqual({ outcome: 'not-visible', body: {} })
  })

  it('recalls a cancel: committed is the Job, otherwise not committed', async () => {
    const body = { tenant: tenantId, actionId: 'c-1', job: JOB }
    expect(
      wire(
        'query-cancel-job',
        await world({ 'job.queryCancel': ok({ committed: true, detail }) }).ops['query-cancel-job'](
          call,
          body,
        ),
      ),
    ).toEqual({ outcome: 'succeeded', body: shownJob })
    expect(
      wire(
        'query-cancel-job',
        await world({ 'job.queryCancel': ok({ committed: false, detail }) }).ops[
          'query-cancel-job'
        ](call, body),
      ),
    ).toEqual({ outcome: 'not-committed', body: {} })
    expect(
      wire(
        'query-cancel-job',
        await world({ 'job.queryCancel': new Error('x') }).ops['query-cancel-job'](call, body),
      ),
    ).toEqual({ outcome: 'basis-unavailable' })
  })

  it('starts a Job directly: work that is not work is refused before asking; other work under the id is a conflict; unknown stays unknown', async () => {
    const body = { tenant: tenantId, startId: 's-1', work }
    expect(
      wire(
        'start-job',
        await world({ 'job.start': ok({ outcome: 'committed', detail }) }).ops['start-job'](
          call,
          body,
        ),
      ),
    ).toEqual({ outcome: 'succeeded', body: shownJob })
    const refusedWork = world({})
    expect(
      await refusedWork.ops['start-job'](call, { ...body, work: tree({ kind: 'script' }) }),
    ).toEqual({ outcome: 'invalid', body: { code: 'invalid_input' } })
    expect(refusedWork.asked).toEqual([])
    expect(
      wire(
        'start-job',
        await world({ 'job.start': failed('operation_key_conflict') }).ops['start-job'](call, body),
      ),
    ).toEqual({ outcome: 'conflict', body: { code: 'operation_key_conflict' } })
    expect(
      wire(
        'start-job',
        await world({ 'job.start': ok({ outcome: 'unknown', detail: null }) }).ops['start-job'](
          call,
          body,
        ),
      ),
    ).toEqual({ outcome: 'unknown' })
    expect(
      wire('start-job', await world({ 'job.start': new Error('x') }).ops['start-job'](call, body)),
    ).toEqual({
      outcome: 'unknown',
    })
  })

  it('recalls a direct start: committed, not committed, or a conflict', async () => {
    const body = { tenant: tenantId, startId: 's-1', work }
    expect(
      wire(
        'query-start-job',
        await world({ 'job.queryStart': ok({ committed: true, detail }) }).ops['query-start-job'](
          call,
          body,
        ),
      ),
    ).toEqual({ outcome: 'succeeded', body: shownJob })
    expect(
      wire(
        'query-start-job',
        await world({ 'job.queryStart': ok({ committed: false, detail: null }) }).ops[
          'query-start-job'
        ](call, body),
      ),
    ).toEqual({ outcome: 'not-committed', body: {} })
    expect(
      wire(
        'query-start-job',
        await world({ 'job.queryStart': failed('operation_key_conflict') }).ops['query-start-job'](
          call,
          body,
        ),
      ),
    ).toEqual({ outcome: 'conflict', body: { code: 'operation_key_conflict' } })
  })
})

describe('a Job that cannot be told now', () => {
  const one = { tenant: tenantId, job: JOB }
  const cancel = { ...one, actionId: 'c-1' }
  const start = { tenant: tenantId, startId: 's-1', work }

  it.each(['provider_failure', 'deadline_exceeded', 'dependency_blocked', 'stale_basis'])(
    '%s is an unavailable basis in every read, cancel and recall: never a missing Job, a write not known or one not committed',
    async code => {
      const names = ['get', 'ofExecution', 'cancel', 'queryCancel']
      const { ops } = world(Object.fromEntries(names.map(name => [`job.${name}`, failed(code)])))
      const session = { tenant: tenantId, session: 's-9' }
      expect([
        wire('read-job', await ops['read-job'](call, one)),
        wire('read-session-jobs', await ops['read-session-jobs'](call, session)),
        wire('cancel-job', await ops['cancel-job'](call, cancel)),
        wire('query-cancel-job', await ops['query-cancel-job'](call, cancel)),
      ]).toEqual([1, 2, 3, 4].map(() => ({ outcome: 'basis-unavailable' })))
    },
  )

  it('a start the authority could not judge is an unavailable basis, one it refused is denied; its recall says the same', async () => {
    const answers = async (code: string) => {
      const { ops } = world({ 'job.start': failed(code), 'job.queryStart': failed(code) })
      return [
        wire('start-job', await ops['start-job'](call, start)),
        wire('query-start-job', await ops['query-start-job'](call, start)),
      ]
    }
    const unavailable = { outcome: 'basis-unavailable' }
    expect(await answers('authority_unavailable')).toEqual([unavailable, unavailable])
    expect(await answers('not_found')).toEqual([{ outcome: 'denied' }, { outcome: 'denied' }])
  })

  it('a commit whose Job cannot be given is not said to be not committed', async () => {
    const given = ok({ committed: true, detail: null })
    const { ops } = world({ 'job.queryCancel': given, 'job.queryStart': given })
    const unavailable = { outcome: 'basis-unavailable' }
    expect(await ops['query-cancel-job'](call, cancel)).toEqual(unavailable)
    expect(await ops['query-start-job'](call, start)).toEqual(unavailable)
  })
})

describe('observe-jobs', () => {
  it('opens with a frame, sends one more each time the tenant changes, and ends when the schedule row goes', async () => {
    const w = world({})
    const controller = new AbortController()
    const opened = await w.observe?.({ principal: {}, signal: controller.signal } as never, {
      tenant: tenantId,
    })
    if (opened === undefined || !('frames' in opened)) throw new Error('not opened')
    const frames = opened.frames
    expect(await frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
    const encoded = tenantCodec.encode(tenantId)
    expect(w.watchers.map(item => item.tenantText)).toEqual([encoded.ok ? encoded.value : null])
    w.watchers[0]?.listener.changed()
    expect(await frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
    w.watchers[0]?.listener.closed()
    expect(await frames.next()).toEqual({ done: true, value: 'unavailable' })
    expect(w.unwatched.count).toBe(1)
  })

  it('answers a refused login and a missing row before watching', async () => {
    const signal = new AbortController().signal
    const denied = world({}, 'denied')
    expect(
      await denied.observe?.({ principal: {}, signal } as never, { tenant: tenantId }),
    ).toEqual({
      outcome: 'denied',
    })
    const gone = world(null)
    expect(await gone.observe?.({ principal: {}, signal } as never, { tenant: tenantId })).toEqual({
      outcome: 'basis-unavailable',
    })
    expect([...denied.watchers, ...gone.watchers]).toEqual([])
  })
})

describe('agent work a person writes is completed before it is read', () => {
  const instruction = { purpose: '写周报' }
  const REST = { materials: [], returnTo: null, resultPolicy: DEFAULT_AGENT_RESULT_POLICY }
  const agent = (session: unknown) => ({ kind: 'agent', instruction, session })
  const definitionOf = (session: unknown) =>
    tree({
      ...(JSON.parse(writeJsonText(DEFINITION)) as object),
      purpose: {
        kind: 'execution',
        work: agent(session),
        scope: { kind: 'fleet' },
        catchUp: { kind: 'none' },
        overlap: 'skip',
        misfire: null,
      },
    })
  const committed = { kind: 'committed', operationRef: 'o', value: view('active'), replayed: false }
  const started = { kind: 'ok', value: { outcome: 'committed', detail } }
  const current = { mode: 'existing', sessionRef: 'current' }
  const refusal = {
    outcome: 'invalid',
    body: {
      code: 'invalid_input',
      reason:
        'session.sessionRef: current names the session of the caller, and this caller is in none',
    },
  }

  it('a new session takes the definition and modes the release defaults to, and no workspace; what is saved is whole', async () => {
    const { ops, asked } = world({ create: committed, 'job.start': started })
    const made = await ops['create-schedule'](call, {
      ...create,
      definition: definitionOf({ mode: 'new' }),
    })
    expect(made).toMatchObject({ outcome: 'succeeded' })
    const [, created] = asked[0] as [string, { definition: { purpose: { work: unknown } } }]
    expect(created.definition.purpose.work).toEqual({
      ...agent({ mode: 'new', ...FOR_NEW }),
      ...REST,
    })
    const body = { tenant: tenantId, startId: 's-1', work: tree(agent({ mode: 'new' })) }
    await ops['start-job'](call, body)
    expect(((asked[1] ?? [])[1] as { work: unknown }).work).toEqual({
      ...agent({ mode: 'new', ...FOR_NEW }),
      ...REST,
    })
  })

  it('refuses `current` from a person in every operation that reads work, saying why, and asks the domain nothing', async () => {
    const { ops, asked } = world({ create: committed, execute: committed, 'job.start': started })
    const definition = definitionOf(current)
    expect(await ops['create-schedule'](call, { ...create, definition })).toEqual(refusal)
    expect(
      await ops['manage-schedule'](call, manage({ kind: 'replace', definition, reason: '换' })),
    ).toEqual(refusal)
    expect(
      await ops['preview'](call, {
        tenant: tenantId,
        source: { kind: 'definition', definition },
        count: 3,
      }),
    ).toEqual(refusal)
    expect(
      await ops['start-job'](call, {
        tenant: tenantId,
        startId: 's-1',
        work: tree(agent(current)),
      }),
    ).toEqual(refusal)
    expect(asked).toEqual([])
  })

  it.each([
    ['cannot be read', async () => undefined],
    [
      'fails to read',
      async () => {
        throw new Error('down')
      },
    ],
  ])(
    'has no basis when the defaults of the release %s and the work leaves something out; a recall of it has none either',
    async (_, defaults) => {
      const { ops, asked } = world({ create: committed, 'job.start': started }, undefined, defaults)
      const definition = definitionOf({ mode: 'new' })
      const basis = { outcome: 'basis-unavailable' }
      expect(await ops['create-schedule'](call, { ...create, definition })).toEqual(basis)
      expect(await ops['query-create-schedule'](call, { ...create, definition })).toEqual(basis)
      const start = { tenant: tenantId, startId: 's-1', work: tree(agent({ mode: 'new' })) }
      expect(await ops['start-job'](call, start)).toEqual(basis)
      expect(await ops['query-start-job'](call, start)).toEqual(basis)
      expect(asked).toEqual([])
      const whole = tree({ ...agent({ mode: 'new', ...FOR_NEW }), ...REST })
      expect(await ops['start-job'](call, { ...start, work: whole })).toMatchObject({
        outcome: 'succeeded',
      })
    },
  )

  it('a recall of what a person could never have written answers that nothing was committed', async () => {
    const { ops } = world({})
    expect(
      await ops['query-create-schedule'](call, { ...create, definition: definitionOf(current) }),
    ).toEqual({ outcome: 'not-committed', body: {} })
    expect(
      await ops['query-start-job'](call, {
        tenant: tenantId,
        startId: 's-1',
        work: tree(agent(current)),
      }),
    ).toEqual({ outcome: 'not-committed', body: {} })
  })
})

describe('system features', () => {
  const params = (value: object) => {
    const read = tree(value)
    if (read.kind !== 'object') throw new TypeError('parameters')
    return read
  }
  const catalog = ScheduleFeatureCatalogSchema.parse({
    features: [
      {
        name: 'daily-digest',
        version: 2,
        title: '每日摘要',
        description: '每天早上汇总昨天的事',
        controllable: true,
        parameters: {
          hour: { kind: 'number', title: '几点', default: 9 },
          topic: { kind: 'string', title: '主题', default: '全部' },
          quiet: { kind: 'boolean', title: '安静', default: false },
        },
        staggerWindowMs: 600000,
        policyVersion: 'p-1',
      },
    ],
  })
  const subscription = ScheduleSubscriptionSchema.parse({
    feature: 'daily-digest',
    featureVersion: 2,
    parameters: { hour: 8 },
    staggerOffsetMs: 250000,
    policyVersion: 'p-1',
  })
  const next = ScheduleCandidateSchema.parse({
    sourceKeys: ['daily'],
    originalLocals: ['2026-11-30T08:00:00'],
    adjustedLocal: '2026-11-30T08:00:00',
    scheduledAt: '2026-11-30T00:00:00.000Z',
    dueAt: '2026-11-30T00:04:10.000Z',
    utcOffset: '+08:00',
    dstDisposition: 'unique',
    dateExplanation: [],
    basis: {
      calendarId: null,
      calendarVersionId: null,
      timezone: 'Asia/Shanghai',
      tzdbVersion: '2025b',
      publicationGeneration: null,
      environmentRevision: null,
      ruleEngineVersion: 'r1',
      definitionRevision: 0,
    },
    eligibleOrdinal: 1,
  })
  const subscribed = { ...view('active'), nextOccurrence: next, subscription }
  const instant = (text: string) => {
    const parsed = parseInstant(text)
    if (!parsed.ok) throw new TypeError(text)
    return parsed.value
  }
  const answered = {
    outcome: 'succeeded',
    body: {
      schedule: ID,
      label: 'active',
      control: 'active',
      standing: 'ready',
      author: { kind: 'agent', session: 'session-1' },
      next: {
        at: instant('2026-11-30T00:00:00.000Z'),
        local: '2026-11-30T08:00:00',
        calendar: null,
        version: null,
        dueAt: instant('2026-11-30T00:04:10.000Z'),
      },
      revision: 2,
      recurrence: tree(RULE),
      subscription: { ...subscription, parameters: tree({ hour: 8 }) },
      createdAt: instant(at),
      definition: tree({ label: 'active', purpose: REMINDER, recurrence: RULE }),
    },
  }
  const subscribe = {
    tenant: tenantId,
    subscribeId: 's-1',
    feature: 'daily-digest',
    parameters: params({ hour: 8 }),
  }
  const change = {
    tenant: tenantId,
    actionId: 'a-1',
    schedule: ID,
    revision: 2,
    parameters: params({ hour: 7, quiet: true }),
  }
  const committed = { kind: 'committed', operationRef: 'op-1', value: subscribed, replayed: false }

  it('lists each feature with its parameters by name and their defaults; an empty catalog is an empty list, an unreadable one is no basis', async () => {
    const { ops, asked } = world({ features: { kind: 'ok', value: catalog } })
    expect(await ops['list-features'](call, { tenant: tenantId })).toEqual({
      outcome: 'succeeded',
      body: {
        items: [
          {
            name: 'daily-digest',
            version: 2,
            title: '每日摘要',
            description: '每天早上汇总昨天的事',
            controllable: true,
            parameters: [
              { name: 'hour', kind: 'number', title: '几点', default: tree(9) },
              { name: 'topic', kind: 'string', title: '主题', default: tree('全部') },
              { name: 'quiet', kind: 'boolean', title: '安静', default: tree(false) },
            ],
            staggerWindowMs: 600000,
            policyVersion: 'p-1',
          },
        ],
      },
    })
    expect(asked).toEqual([['features', {}]])
    const empty = world({ features: { kind: 'ok', value: { features: [] } } })
    expect(await empty.ops['list-features'](call, { tenant: tenantId })).toEqual({
      outcome: 'succeeded',
      body: { items: [] },
    })
    for (const failed of [
      { kind: 'error', error: error('provider_failure') },
      new Error('point unreadable'),
    ]) {
      const { ops: down } = world({ features: failed })
      expect(await down['list-features'](call, { tenant: tenantId })).toEqual({
        outcome: 'basis-unavailable',
      })
    }
  })

  it('subscribes with the parameters as the schedule takes them, and answers the schedule it made with its subscription and when it is really due', async () => {
    const { ops, asked } = world({ subscribe: committed })
    expect(await ops['subscribe-feature'](call, subscribe)).toEqual(answered)
    expect(asked).toEqual([
      [
        'subscribe',
        {
          feature: 'daily-digest',
          parameters: { hour: 8 },
          meta: {
            operationKey: expect.stringMatching(/^subscribe:[0-9a-f]{64}$/),
            expectedRevision: null,
          },
        },
      ],
    ])
    await ops['subscribe-feature'](call, subscribe)
    const keys = asked.map(
      ([, input]) => (input as { meta: { operationKey: string } }).meta.operationKey,
    )
    expect(new Set(keys).size).toBe(1)
  })

  it('changes the parameters of a subscription as one revision of its schedule', async () => {
    const { ops, asked } = world({ changeSubscription: committed })
    expect(await ops['change-subscription'](call, change)).toEqual(answered)
    expect(asked).toEqual([
      [
        'changeSubscription',
        {
          scheduleId: ID,
          parameters: { hour: 7, quiet: true },
          meta: {
            operationKey: expect.stringMatching(/^change-subscription:[0-9a-f]{64}$/),
            expectedRevision: 2,
          },
        },
      ],
    ])
  })

  it.each([
    [
      'unknown_feature',
      { outcome: 'invalid', body: { code: 'unknown_feature', reason: 'unknown_feature' } },
    ],
    [
      'invalid_parameters',
      { outcome: 'invalid', body: { code: 'invalid_parameters', reason: 'invalid_parameters' } },
    ],
    ['not_controllable', { outcome: 'unsupported', body: { code: 'not_controllable' } }],
    ['feature_unavailable', { outcome: 'unsupported', body: { code: 'feature_unavailable' } }],
    ['already_subscribed', { outcome: 'conflict', body: { code: 'already_subscribed' } }],
    ['capacity_exceeded', { outcome: 'limited', body: {} }],
    ['search_limit', { outcome: 'unsupported', body: { code: 'search_limit' } }],
    ['deadline_exceeded', { outcome: 'basis-unavailable' }],
  ])('a subscription refused with %s answers it in its outcome', async (code, outcome) => {
    const rejected = { kind: 'rejected', error: error(code) }
    const { ops } = world({ subscribe: rejected, changeSubscription: rejected })
    expect(await ops['subscribe-feature'](call, subscribe)).toEqual(outcome)
    expect(await ops['change-subscription'](call, change)).toEqual(outcome)
  })

  it('a change of a schedule that is not visible, or not a schedule id, answers not visible; a subscription has no such outcome', async () => {
    const { ops, asked } = world({
      changeSubscription: { kind: 'rejected', error: error('not_found') },
    })
    expect(await ops['change-subscription'](call, change)).toEqual({
      outcome: 'not-visible',
      body: {},
    })
    expect(await ops['change-subscription'](call, { ...change, schedule: 'not an id' })).toEqual({
      outcome: 'not-visible',
      body: {},
    })
    expect(asked).toHaveLength(1)
    const other = world({ subscribe: { kind: 'rejected', error: error('forbidden') } })
    expect(await other.ops['subscribe-feature'](call, subscribe)).toEqual({ outcome: 'denied' })
  })

  it('refuses a feature name the schedule cannot take and parameters that are not text, numbers or truth values, before the domain', async () => {
    const { ops, asked } = world({ subscribe: committed, changeSubscription: committed })
    expect(await ops['subscribe-feature'](call, { ...subscribe, feature: '' })).toEqual({
      outcome: 'invalid',
      body: { code: 'unknown_feature' },
    })
    const nested = params({ hour: { at: 8 } })
    expect(await ops['subscribe-feature'](call, { ...subscribe, parameters: nested })).toEqual({
      outcome: 'invalid',
      body: { code: 'invalid_parameters' },
    })
    expect(await ops['change-subscription'](call, { ...change, parameters: nested })).toEqual({
      outcome: 'invalid',
      body: { code: 'invalid_parameters' },
    })
    expect(asked).toEqual([])
  })

  it('a subscription whose answer is not known, or whose call threw, is unknown', async () => {
    const unknown = { kind: 'unknown', operationRef: 'op-1', retryAfterMs: 0 }
    for (const reply of [unknown, new Error('lost')]) {
      const { ops } = world({ subscribe: reply, changeSubscription: reply })
      expect(await ops['subscribe-feature'](call, subscribe)).toEqual({ outcome: 'unknown' })
      expect(await ops['change-subscription'](call, change)).toEqual({ outcome: 'unknown' })
    }
  })
})
