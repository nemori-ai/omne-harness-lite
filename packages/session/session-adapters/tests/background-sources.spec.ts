import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { admitSource, createInputSourceRegistry } from '@omne-harness/session-contract'
import {
  sessionDerivedInputsKey,
  sessionInputSourcesKey,
  sessionInputSourcesPlugin,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  BACKGROUND_CALLS_COMPONENT,
  BACKGROUND_OUTCOME_SOURCE,
  BACKGROUND_STOP_SOURCE,
  GOES_ON_SOURCE,
  createBackgroundDerivedInputs,
  createSessionCallControlPlugin,
  LIVE_CALL_SOURCE,
  LIVE_TRACE_SOURCE,
  COMPACTION_REQUEST_SOURCE,
} from '@omne-harness/session-adapters/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'

const SESSION = { kind: 'system', component: BACKGROUND_CALLS_COMPONENT } as const

describe('the two input sources of background calls', () => {
  it('admit Session itself, as system reminders that count against no capacity', () => {
    expect(admitSource(BACKGROUND_OUTCOME_SOURCE, SESSION, { wake: true })).toMatchObject({
      kind: 'admitted',
      source: {
        name: 'session.background-outcome',
        role: 'system_reminder',
        wakes: true,
        entry: 'trusted',
        countsTowardCapacity: false,
      },
    })
    expect(admitSource(BACKGROUND_OUTCOME_SOURCE, SESSION, { wake: false })).toMatchObject({
      source: { wakes: false },
    })
    expect(admitSource(BACKGROUND_STOP_SOURCE, SESSION, {})).toMatchObject({
      source: { name: 'session.background-stop', wakes: false },
    })
  })

  it('admit the events of a live call as Session, waking only when asked to', () => {
    expect(admitSource(LIVE_CALL_SOURCE, SESSION, { wake: true })).toMatchObject({
      kind: 'admitted',
      source: {
        name: 'session.live-call',
        label: 'Live call',
        role: 'system_reminder',
        wakes: true,
        countsTowardCapacity: false,
      },
    })
    expect(admitSource(LIVE_CALL_SOURCE, SESSION, { wake: false })).toMatchObject({
      source: { wakes: false },
    })
  })

  it('admit what a live call says as it goes as Session, never waking and taking no wake flag', () => {
    expect(admitSource(LIVE_TRACE_SOURCE, SESSION, {})).toEqual({
      kind: 'admitted',
      source: {
        name: 'session.live-trace',
        label: 'Live call trace',
        role: 'system_reminder',
        wakes: false,
        entry: 'trusted',
        countsTowardCapacity: false,
      },
      parse: false,
      screened: false,
    })
    expect(admitSource(LIVE_TRACE_SOURCE, SESSION, { wake: true })).toEqual({
      kind: 'refused',
      reason: 'wake-flag-not-allowed',
    })
  })

  it('refuse a member and another component, and the stop takes no wake flag', () => {
    const refused = { kind: 'refused', reason: 'subject-not-accepted' }
    expect(admitSource(BACKGROUND_OUTCOME_SOURCE, { kind: 'member' }, {})).toEqual(refused)
    expect(admitSource(BACKGROUND_STOP_SOURCE, { kind: 'system', component: 'other' }, {})).toEqual(
      refused,
    )
    expect(admitSource(BACKGROUND_STOP_SOURCE, SESSION, { wake: true })).toEqual({
      kind: 'refused',
      reason: 'wake-flag-not-allowed',
    })
  })
})

describe('the admissions of the inputs Session derives from background calls', () => {
  it('answer the declaration registered now, with Session as the subject', () => {
    const registry = createInputSourceRegistry()
    const derived = createBackgroundDerivedInputs(() => registry)
    expect(derived.admission('background-outcome')).toBeNull()
    const withdraw = registry.register(BACKGROUND_OUTCOME_SOURCE)
    expect(derived.admission('background-outcome')).toEqual({
      declaration: BACKGROUND_OUTCOME_SOURCE,
      subject: SESSION,
    })
    expect(derived.admission('background-stop')).toBeNull()
    withdraw()
    expect(derived.admission('background-outcome')).toBeNull()
  })

  it('answer null while the registration point is away', () => {
    const derived = createBackgroundDerivedInputs(() => undefined)
    expect(derived.admission('background-outcome')).toBeNull()
    expect(derived.admission('background-stop')).toBeNull()
  })

  it('answer what goes on with the work whoever is registered: a handoff waits for nobody', () => {
    const goesOn = { declaration: GOES_ON_SOURCE, subject: SESSION }
    expect(createBackgroundDerivedInputs(() => undefined).admission('goes-on')).toEqual(goesOn)
  })
})

describe('the call control plugin registers the sources and provides their admissions', () => {
  const control = () =>
    createSessionCallControlPlugin<unknown>({
      tools: () => null,
      principal: () => Promise.resolve({ ok: 'coordinator' }),
    })

  it('registers the derived sources while the point is there, and withdraws them when it unloads', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    await root.plugin(sessionInputSourcesPlugin, { scopeOf: () => ['tenant', 't'] })
    const fiber = await root.plugin(control())
    const sources = root.get(sessionInputSourcesKey)!
    const derived = [
      BACKGROUND_OUTCOME_SOURCE,
      BACKGROUND_STOP_SOURCE,
      LIVE_CALL_SOURCE,
      LIVE_TRACE_SOURCE,
      COMPACTION_REQUEST_SOURCE,
    ]
    for (const declared of derived)
      expect(sources.official(declared.name)).toEqual({ kind: 'registered', declaration: declared })
    expect(root.get(sessionDerivedInputsKey)?.admission('live-call')).toEqual({
      declaration: LIVE_CALL_SOURCE,
      subject: SESSION,
    })
    expect(root.get(sessionDerivedInputsKey)?.admission('live-trace')).toEqual({
      declaration: LIVE_TRACE_SOURCE,
      subject: SESSION,
    })
    expect(root.get(sessionDerivedInputsKey)?.admission('background-stop')).toEqual({
      declaration: BACKGROUND_STOP_SOURCE,
      subject: SESSION,
    })
    // The input that opens a run that only compacts is the session's own, and it always wakes.
    expect(COMPACTION_REQUEST_SOURCE).toMatchObject({ name: 'session.compaction', wake: 'always' })
    expect(root.get(sessionDerivedInputsKey)?.admission('compaction-request')).toEqual({
      declaration: COMPACTION_REQUEST_SOURCE,
      subject: SESSION,
    })
    await fiber.dispose()
    expect(sources.official(COMPACTION_REQUEST_SOURCE.name)).toEqual({ kind: 'absent' })
    expect(sources.official(BACKGROUND_OUTCOME_SOURCE.name)).toEqual({ kind: 'absent' })
    expect(sources.official(BACKGROUND_STOP_SOURCE.name)).toEqual({ kind: 'absent' })
    expect(sources.official(LIVE_CALL_SOURCE.name)).toEqual({ kind: 'absent' })
    expect(sources.official(LIVE_TRACE_SOURCE.name)).toEqual({ kind: 'absent' })
    expect(root.get(sessionDerivedInputsKey)).toBeUndefined()
  })

  it('without the point it still provides the admissions, and they answer null', async () => {
    const root = new Context()
    await root.plugin(control())
    expect(root.get(sessionDerivedInputsKey)?.admission('background-outcome')).toBeNull()
  })

  it('registers when the point comes later, and loses the admissions when the point goes', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    await root.plugin(control())
    const point = await root.plugin(sessionInputSourcesPlugin, { scopeOf: () => ['tenant', 't'] })
    const derived = root.get(sessionDerivedInputsKey)!
    expect(derived.admission('background-outcome')).toMatchObject({ subject: SESSION })
    await point.dispose()
    expect(derived.admission('background-outcome')).toBeNull()
  })
})
