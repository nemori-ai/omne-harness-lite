import { describe, expect, it } from 'vitest'
import {
  ScheduleAgendaRequestSchema,
  ScheduleExecutionRowSchema,
  SchedulePreviewRequestSchema,
} from '@omne-harness/schedule-contract'
import { createScheduleQueryApplication } from '@omne-harness/schedule'
import { agendaRequest, context, fixture, listRequest, now } from './fixtures.ts'

type Fixture = ReturnType<typeof fixture>
type Queries = ReturnType<typeof createScheduleQueryApplication>['queries']
const idOf = (f: Fixture) => f.records[0]!.view.scheduleId
const historyOf = (f: Fixture, cursor: string | null = null) => ({
  scheduleId: idOf(f),
  from: null,
  to: null,
  cursor,
  limit: 1,
})

/** Every query: how it is asked, the steps one reading takes, and the step during which the world moves. */
const QUERIES = {
  list: {
    ask: (q: Queries) => q.list(context, listRequest),
    steps: ['authorize', 'list', 'confirm'],
    during: 'list',
  },
  get: {
    ask: (q: Queries, f: Fixture) => q.get(context, { scheduleId: idOf(f) }),
    steps: ['authorize', 'get', 'confirm'],
    during: 'get',
  },
  revisions: {
    ask: (q: Queries, f: Fixture) =>
      q.revisions(context, { scheduleId: idOf(f), cursor: null, limit: 50 }),
    steps: ['authorize', 'get', 'revisions', 'confirm'],
    during: 'get',
  },
  executions: {
    ask: (q: Queries, f: Fixture) => q.executions(context, historyOf(f)),
    steps: ['authorize', 'get', 'history.observe', 'history.read', 'history.confirm', 'confirm'],
    during: 'history.read',
  },
  preview: {
    ask: (q: Queries, f: Fixture) =>
      q.preview(
        context,
        SchedulePreviewRequestSchema.parse({
          source: { kind: 'schedule', scheduleId: idOf(f) },
          after: now,
          count: 1,
        }),
      ),
    steps: ['authorize', 'get', 'prediction', 'get', 'confirm'],
    during: 'prediction',
  },
  agenda: {
    ask: (q: Queries) => q.agenda(context, ScheduleAgendaRequestSchema.parse(agendaRequest)),
    steps: [
      'authorize',
      'list',
      'history.observe',
      'get',
      'history.read',
      'prediction',
      'list',
      'history.confirm',
      'confirm',
    ],
    during: 'prediction',
  },
  features: {
    ask: (q: Queries) => q.features(context, {}),
    steps: ['authorize', 'confirm'],
    during: 'authorize',
  },
} as const
const NAMES = Object.keys(QUERIES) as (keyof typeof QUERIES)[]
const READINGS = 5

/** Moves all a query rests on right after the named step is answered, the first `times` times it is. */
function moves(f: Fixture, during: string, times: number) {
  let moved = 0
  const push = f.calls.push.bind(f.calls)
  f.calls.push = (...steps) => {
    if (moved < times && steps.includes(during)) {
      moved += 1
      // After the answer of this step is made from the state before the move.
      queueMicrotask(() => {
        const next = String(moved + 1)
        f.state.dataRevision = `data:${next}`
        f.state.historyRevision = `history:${next}`
        f.state.access = { ...f.state.access, authorityRevision: `auth:${next}` }
      })
    }
    return push(...steps)
  }
}

describe('a query whose basis changes while it is read', () => {
  it.each(NAMES)('%s reads each step once while nothing changes', async name => {
    const f = fixture()
    const { ask, steps } = QUERIES[name]
    expect(await ask(createScheduleQueryApplication(f.dependencies).queries, f)).toMatchObject({
      kind: 'ok',
    })
    expect(f.calls).toEqual(steps)
  })

  it.each(NAMES)('%s is read again from the start and answers of the later moment', async name => {
    const f = fixture()
    const { ask, steps, during } = QUERIES[name]
    moves(f, during, 1)
    const answer = await ask(createScheduleQueryApplication(f.dependencies).queries, f)
    expect(answer).toMatchObject({ kind: 'ok' })
    // The second reading is whole: none of its steps is taken over from the first.
    expect(f.calls.slice(-steps.length)).toEqual(steps)
    expect(f.calls.filter(step => step === 'authorize')).toHaveLength(2)
  })

  it.each(NAMES)('%s that never holds still is refused in the end, and says why', async name => {
    const f = fixture()
    const { ask, during } = QUERIES[name]
    moves(f, during, Number.POSITIVE_INFINITY)
    expect(await ask(createScheduleQueryApplication(f.dependencies).queries, f)).toMatchObject({
      kind: 'error',
      error: {
        code: 'stale_basis',
        message: 'It kept changing while it was read',
        retryable: true,
        details: { reason: 'kept_changing' },
      },
    })
    expect(f.calls.filter(step => step === 'authorize')).toHaveLength(READINGS)
  })
})

describe('what one answer of a query that was read again rests on', () => {
  it('a page of history never mixes two moments: its rows, total and revision are of the last reading', async () => {
    const f = fixture()
    const candidate = f.records[0]!.view.nextOccurrence!
    const row = (rowRef: string) =>
      ScheduleExecutionRowSchema.parse({
        kind: 'slot',
        rowRef,
        scheduleId: idOf(f),
        occurrenceKey: rowRef,
        originalScheduledAt: candidate.scheduledAt,
        candidate,
        preparation: null,
        receipt: null,
        job: null,
        run: null,
        notification: null,
      })
    f.state.rows = [row('row:1')]
    const { confirm } = f.dependencies.history
    f.dependencies.history.confirm = async input => {
      if (f.state.rows.length === 1) {
        f.state.rows = [row('row:2'), row('row:1')]
        f.state.historyRevision = 'history:2'
      }
      return confirm(input)
    }
    const { queries } = createScheduleQueryApplication(f.dependencies)
    expect(await queries.executions(context, { ...historyOf(f), limit: 50 })).toMatchObject({
      kind: 'ok',
      value: {
        items: [{ rowRef: 'row:2' }, { rowRef: 'row:1' }],
        total: { value: 2 },
        observationRevision: 'history:2',
      },
    })
  })

  it('an environment that changed while times were predicted is one more change', async () => {
    const f = fixture()
    const { preview } = f.dependencies.prediction
    let asked = 0
    f.dependencies.prediction.preview = async (ctx, input) => {
      asked += 1
      const error = {
        code: 'stale_basis' as const,
        message: 'Environment changed during observation',
        retryable: true,
        requestId: ctx.requestId,
        details: {},
      }
      return asked === 1 ? { kind: 'error', error } : preview(ctx, input)
    }
    const { queries } = createScheduleQueryApplication(f.dependencies)
    expect(await QUERIES.preview.ask(queries, f)).toMatchObject({ kind: 'ok' })
    expect(asked).toBe(2)
  })

  it('each reading has the whole budget of calls, and all of them together one deadline', async () => {
    const { ask, steps, during } = QUERIES.agenda
    const f = fixture()
    moves(f, during, 1)
    const limits = { ...f.dependencies.limits, maxDependencyCalls: steps.length }
    const { queries } = createScheduleQueryApplication({ ...f.dependencies, limits })
    expect(await ask(queries)).toMatchObject({ kind: 'ok', value: { complete: true } })

    const late = fixture()
    moves(late, 'history.read', Number.POSITIVE_INFINITY)
    late.dependencies = {
      ...late.dependencies,
      // One reading takes six of the ten units there are: the second runs out of them.
      monotonicClock: { now: () => late.calls.length },
      limits: { ...late.dependencies.limits, timeoutMs: 10 },
    }
    expect(
      await QUERIES.executions.ask(createScheduleQueryApplication(late.dependencies).queries, late),
    ).toMatchObject({ kind: 'error', error: { code: 'deadline_exceeded' } })
    expect(late.calls.filter(step => step === 'authorize')).toHaveLength(2)
  })

  it('a failure that is no change is answered at once', async () => {
    const f = fixture()
    f.dependencies.history.observe = async () => {
      throw new Error('down')
    }
    const { queries } = createScheduleQueryApplication(f.dependencies)
    expect(await QUERIES.executions.ask(queries, f)).toMatchObject({
      kind: 'error',
      error: { code: 'provider_failure' },
    })
    expect(f.calls.filter(step => step === 'authorize')).toHaveLength(1)
  })
})

describe('a page after a cursor', () => {
  const two = async () => {
    const f = fixture(2)
    const { queries } = createScheduleQueryApplication(f.dependencies)
    const first = await queries.list(context, { ...listRequest, limit: 1 })
    if (first.kind !== 'ok') throw new Error('Expected a first page')
    f.calls.length = 0
    const next = () =>
      queries.list(context, { ...listRequest, limit: 1, cursor: first.value.nextCursor })
    return { f, next }
  }
  const OLDER = {
    kind: 'error',
    error: {
      code: 'stale_cursor',
      message: 'This cursor is of an older list; read from the start',
    },
  }

  it.each(['before it is asked for', 'while it is read'])(
    'is refused, not read again, when the list changed %s',
    async when => {
      const { f, next } = await two()
      if (when === 'while it is read') moves(f, 'list', 1)
      else f.state.dataRevision = 'data:2'
      expect(await next()).toMatchObject(OLDER)
      expect(f.calls.filter(step => step === 'authorize')).toHaveLength(1)
    },
  )
})
