import { describe, expect, it } from 'vitest'
import {
  admitDerived,
  admitDerivedOf,
  admitSource,
  createInputSourceRegistry,
  inputSourceName,
  intakeTermsOf,
  prepareEntriesTerms,
  prepareIntakeTerms,
  withIntakeTerms,
  parseInputSourceName,
  type InputSourceDeclaration,
  type InputSources,
  type IntakeSubject,
} from '@omne-harness/session-contract'

const ANY_TENANT = null as never

const MEMBER: IntakeSubject = { kind: 'member' }
const PROBE: IntakeSubject = { kind: 'system', component: 'probe' }
const OTHER: IntakeSubject = { kind: 'system', component: 'other' }

function declaration(
  accepts: InputSourceDeclaration['accepts'],
  wake: InputSourceDeclaration['wake'],
): InputSourceDeclaration {
  return { name: inputSourceName('probe.task'), label: 'Probe task', accepts, wake }
}

const FROM_MEMBER = { subject: 'member' } as const
const FROM_PROBE = { subject: 'system', component: 'probe', screened: false } as const

describe('admitSource: subject kind x accepted subject x wake rule', () => {
  const person = { role: 'user', entry: 'login', countsTowardCapacity: true }
  const system = { role: 'system_reminder', entry: 'trusted', countsTowardCapacity: false }
  const cases = [
    // a member, to a source that accepts members
    [FROM_MEMBER, 'always', MEMBER, {}, { ...person, wakes: true }],
    [FROM_MEMBER, 'never', MEMBER, {}, { ...person, wakes: false }],
    [FROM_MEMBER, 'as-requested', MEMBER, {}, { ...person, wakes: true }],
    [FROM_MEMBER, 'as-requested', MEMBER, { wake: true }, { ...person, wakes: true }],
    [FROM_MEMBER, 'as-requested', MEMBER, { wake: false }, { ...person, wakes: false }],
    [FROM_MEMBER, 'always', MEMBER, { wake: false }, { ...person, wakes: false }],
    [FROM_MEMBER, 'always', MEMBER, { wake: true }, 'wake-flag-not-allowed'],
    [FROM_MEMBER, 'never', MEMBER, { wake: true }, 'wake-flag-not-allowed'],
    // a system component, to a source that accepts that component
    [FROM_PROBE, 'always', PROBE, {}, { ...system, wakes: true }],
    [FROM_PROBE, 'never', PROBE, {}, { ...system, wakes: false }],
    [FROM_PROBE, 'as-requested', PROBE, {}, { ...system, wakes: true }],
    [FROM_PROBE, 'as-requested', PROBE, { wake: false }, { ...system, wakes: false }],
    [FROM_PROBE, 'always', PROBE, { wake: true }, 'wake-flag-not-allowed'],
    // the subject is not the one the declaration accepts
    [FROM_MEMBER, 'always', PROBE, {}, 'subject-not-accepted'],
    [FROM_MEMBER, 'as-requested', PROBE, { wake: true }, 'subject-not-accepted'],
    [FROM_PROBE, 'always', MEMBER, {}, 'subject-not-accepted'],
    [FROM_PROBE, 'always', OTHER, {}, 'subject-not-accepted'],
    [FROM_PROBE, 'never', OTHER, {}, 'subject-not-accepted'],
  ] as const

  it.each(cases)('%j %s <- %j %j', (accepts, wake, subject, request, expected) => {
    const answer = admitSource(declaration(accepts, wake), subject, request)
    if (typeof expected === 'string') expect(answer).toEqual({ kind: 'refused', reason: expected })
    else
      expect(answer).toMatchObject({
        kind: 'admitted',
        source: { name: 'probe.task', label: 'Probe task', ...expected },
      })
  })

  it('a system subject never gets the user role, whatever the declaration says (SE-28)', () => {
    for (const accepts of [FROM_MEMBER, FROM_PROBE])
      for (const wake of ['always', 'never', 'as-requested'] as const) {
        const answer = admitSource(declaration(accepts, wake), PROBE, {})
        if (answer.kind === 'admitted') expect(answer.source.role).toBe('system_reminder')
      }
  })

  it('a member input is parsed and screened; a system one is screened only when declared', () => {
    expect(admitSource(declaration(FROM_MEMBER, 'always'), MEMBER, {})).toMatchObject({
      parse: true,
      screened: true,
    })
    expect(admitSource(declaration(FROM_PROBE, 'always'), PROBE, {})).toMatchObject({
      parse: false,
      screened: false,
    })
    const screened = { ...FROM_PROBE, screened: true }
    expect(admitSource(declaration(screened, 'always'), PROBE, {})).toMatchObject({
      parse: false,
      screened: true,
    })
  })

  it('the component that acted for a member changes none of the values (SE-58)', () => {
    for (const wake of ['always', 'never', 'as-requested'] as const)
      for (const request of [{}, { wake: false }]) {
        const bare = admitSource(declaration(FROM_MEMBER, wake), MEMBER, request)
        for (const actor of ['server-entry', 'other-entry'])
          expect(
            admitSource(declaration(FROM_MEMBER, wake), { kind: 'member', actor }, request),
          ).toEqual(bare)
      }
  })
})

describe('input source names and the registry', () => {
  it('a name is <domain>.<name>; anything else is not a name', () => {
    expect(parseInputSourceName('session.member')).toBe('session.member')
    const textLike = { toString: () => 'session.member' }
    for (const bad of ['member', 'Session.member', 'a.b.c', '.x', 'a.', '', 7, null, textLike])
      expect(parseInputSourceName(bad)).toBeNull()
    expect(() => inputSourceName('login-entry')).toThrow(
      /"login-entry" is not an input source name/u,
    )
  })

  it('looks a declaration up by name and forgets it at withdrawal', () => {
    const registry = createInputSourceRegistry()
    const name = inputSourceName('probe.task')
    expect(registry.lookup(name, ANY_TENANT)).toEqual({ kind: 'absent' })
    const withdraw = registry.register(declaration(FROM_PROBE, 'always'))
    expect(registry.lookup(name, ANY_TENANT)).toMatchObject({
      kind: 'registered',
      declaration: { name },
    })
    withdraw()
    expect(registry.lookup(name, ANY_TENANT)).toEqual({ kind: 'absent' })
  })

  it('two declarations of a name are both there and the name is absent; withdrawing one, the other stands', () => {
    const registry = createInputSourceRegistry()
    const first = registry.register(declaration(FROM_PROBE, 'always'))
    registry.register(declaration(FROM_MEMBER, 'never'))
    expect(registry.lookup(inputSourceName('probe.task'), ANY_TENANT)).toEqual({ kind: 'absent' })
    first()
    const found = registry.lookup(inputSourceName('probe.task'), ANY_TENANT)
    expect(found).toMatchObject({ declaration: { wake: 'never' } })
  })

  it('a stale withdrawal does not remove a later declaration of the same name', () => {
    const registry = createInputSourceRegistry()
    const first = registry.register(declaration(FROM_PROBE, 'always'))
    first()
    registry.register(declaration(FROM_PROBE, 'never'))
    first()
    expect(registry.lookup(inputSourceName('probe.task'), ANY_TENANT)).toMatchObject({
      kind: 'registered',
    })
  })

  it('refuses a declaration with no label, no wake rule or no accepted subject', () => {
    const registry = createInputSourceRegistry()
    const good = declaration(FROM_PROBE, 'always')
    const accepting = (accepts: unknown) => () =>
      registry.register({ ...good, accepts: accepts as never })
    expect(() => registry.register({ ...good, label: ' ' })).toThrow(/probe\.task has no label/u)
    expect(() => registry.register({ ...good, label: 7 as never })).toThrow(/has no label/u)
    expect(() => registry.register({ ...good, wake: 'sometimes' as never })).toThrow(
      /probe\.task has no wake rule/u,
    )
    const noSubject = /probe\.task names no accepted subject/u
    expect(accepting({ subject: 'system', component: '', screened: false })).toThrow(noSubject)
    expect(accepting({ subject: 'system', component: 7, screened: false })).toThrow(noSubject)
    expect(accepting({ subject: 'robot', component: 'probe', screened: false })).toThrow(noSubject)
    expect(() => registry.register({ ...good, name: 'nodot' as never })).toThrow(TypeError)
    expect(registry.lookup(good.name, ANY_TENANT)).toEqual({ kind: 'absent' })
  })

  it('keeps exactly the declared members, and screened only when it is true', () => {
    const registry = createInputSourceRegistry()
    const extra = { ...FROM_PROBE, screened: 'yes', note: 'x' } as never
    registry.register({ ...declaration(extra, 'always'), role: 'user' } as never)
    expect(registry.lookup(inputSourceName('probe.task'), ANY_TENANT)).toEqual({
      kind: 'registered',
      declaration: {
        name: 'probe.task',
        label: 'Probe task',
        accepts: { subject: 'system', component: 'probe', screened: false },
        wake: 'always',
      },
    })
    const screened = createInputSourceRegistry()
    screened.register(declaration({ ...FROM_PROBE, screened: true }, 'never'))
    expect(screened.lookup(inputSourceName('probe.task'), ANY_TENANT)).toMatchObject({
      declaration: { accepts: { screened: true } },
    })
  })
})

describe('intake terms are computed where the command is committed', () => {
  const name = 'probe.task' as InputSourceDeclaration['name']
  const asRequested = {
    name,
    label: 'Probe task',
    accepts: FROM_PROBE,
    wake: 'as-requested',
  } as const
  const find = (asked: InputSourceDeclaration['name']) =>
    asked === name
      ? ({ kind: 'registered', declaration: asRequested } as const)
      : ({ kind: 'absent' } as const)
  const registry: InputSources = { lookup: find, official: find }
  const outcome = { declaration: asRequested, subject: PROBE }
  const derived = { admission: () => outcome }
  const base = { tenant: null as never, session: 's' as never, operation: 'op' as never }
  const value = {
    kind: 'ordinary',
    input: 'i' as never,
    message: { id: 'm', role: 'system_reminder', blocks: [] } as never,
    origin: { owner: 'o', record: 'r', revision: '1', digest: 'd' },
    source: name,
  } as const
  const accept = { kind: 'accept', input: { ...base, value } } as const
  const basis = { subject: PROBE, sources: registry, derived }

  it('admits the input of a command and carries the terms as one guard', () => {
    const terms = prepareIntakeTerms(accept, basis)
    const source = {
      name: 'probe.task',
      label: 'Probe task',
      role: 'system_reminder',
      wakes: true,
      entry: 'trusted',
      countsTowardCapacity: false,
    }
    expect(terms).toEqual({ source: { kind: 'admitted', source } })
    expect(withIntakeTerms([], terms)).toEqual([
      {
        owner: 'session-intake',
        participant: 'session',
        protocol: {
          owner: 'session',
          name: 'intake-terms',
          revision: '1',
          digest: 'sha256:session-intake-terms@1',
        },
        facts: terms,
      },
    ])
    expect(intakeTermsOf(withIntakeTerms([], terms))).toEqual(terms)
  })

  it('prepares no terms for a routed input that is not ordinary', () => {
    const card = { kind: 'card-decision', card: {}, decision: {}, destination: {} }
    const command = { kind: 'accept', input: { ...base, value: card } }
    expect(prepareIntakeTerms(command as never, basis)).toBeNull()
  })

  it('carries the wake the request asked for, and a refusal with its reason', () => {
    const quiet = { kind: 'accept', input: { ...base, value: { ...value, wake: false } } } as const
    expect(prepareIntakeTerms(quiet, basis)).toMatchObject({
      source: { kind: 'admitted', source: { wakes: false } },
    })
    expect(prepareIntakeTerms(accept, { ...basis, subject: MEMBER })).toEqual({
      source: { kind: 'refused', reason: 'subject-not-accepted' },
    })
  })

  it('answers unavailable terms for no subject, no registry and an unregistered source', () => {
    const absent = { source: { kind: 'unavailable', reason: 'source-absent' } }
    expect(prepareIntakeTerms(accept, { ...basis, subject: undefined })).toEqual({
      source: { kind: 'unavailable', reason: 'subject-absent' },
    })
    expect(prepareIntakeTerms(accept, { ...basis, sources: null })).toEqual(absent)
    const other = { ...value, source: inputSourceName('probe.other') }
    const command = { kind: 'accept', input: { ...base, value: other } } as const
    expect(prepareIntakeTerms(command, basis)).toEqual(absent)
  })

  it('a stop of a call gets the stop terms; any other command gets none', () => {
    const stop = { kind: 'stopCall', input: { ...base, producer: { kind: 'tool', call: 'c' } } }
    expect(prepareIntakeTerms(stop as never, basis)).toEqual({
      derived: { 'background-stop': outcome },
    })
    expect(prepareIntakeTerms(stop as never, { ...basis, derived: null })).toBeNull()
    expect(prepareIntakeTerms({ kind: 'recordIdle', input: base } as never, basis)).toBeNull()
    expect(prepareEntriesTerms(derived)).toEqual({
      'background-outcome': outcome,
      'live-call': outcome,
      'live-trace': outcome,
    })
    expect(prepareEntriesTerms(null)).toEqual({})
  })

  it('drops terms a caller brought and reads no terms from a forged shape', () => {
    const forged = withIntakeTerms([], {
      source: { kind: 'admitted', source: { name: 'probe.task', role: 'owner' } as never },
    })
    expect(intakeTermsOf(forged)).toBeNull()
    expect(withIntakeTerms(forged, null)).toEqual([])
    expect(intakeTermsOf([])).toBeNull()
  })

  it('reads the admitted values only in their exact shape, member by member', () => {
    const admitted = prepareIntakeTerms(accept, basis)
    const good = admitted?.source?.kind === 'admitted' ? admitted.source.source : null
    const withSource = (source: unknown) =>
      intakeTermsOf(withIntakeTerms([], { source: { kind: 'admitted', source: source as never } }))
    expect(withSource(good)).not.toBeNull()
    for (const [member, value] of [
      ['name', 'nodot'],
      ['label', 7],
      ['role', 'owner'],
      ['wakes', 'yes'],
      ['entry', 'side-door'],
      ['countsTowardCapacity', 0],
    ] as const)
      expect(withSource({ ...good, [member]: value }), member).toBeNull()
    expect(withSource(null)).toBeNull()
    expect(withSource('probe.task')).toBeNull()
    const guard = withIntakeTerms([], admitted)[0]!
    expect(intakeTermsOf([{ ...guard, facts: 'terms' as never }])).toBeNull()
    expect(intakeTermsOf([{ ...guard, facts: null as never }])).toBeNull()
  })

  it('a derived input is admitted by the same formula, with the wake Session asks for', () => {
    expect(admitDerived(outcome, { wake: false })).toMatchObject({
      wakes: false,
      role: 'system_reminder',
    })
    expect(admitDerived(outcome, { wake: true })).toMatchObject({ wakes: true })
    expect(admitDerived({ ...outcome, subject: OTHER }, {})).toBeNull()
    expect(admitDerived(undefined, {})).toBeNull()
    expect(admitDerivedOf(undefined, 'background-stop', {})).toBeNull()
    expect(admitDerivedOf({}, 'background-stop', {})).toBeNull()
    expect(admitDerivedOf({ 'background-stop': outcome }, 'background-stop', {})).toMatchObject({
      name: 'probe.task',
    })
  })

  describe('the verdict that let an intake through is prepared with its terms (SE-58)', () => {
    const allowed = { ...basis, access: 'allowed' } as const
    const verdict = { access: 'allowed', subject: PROBE }
    const card = {
      kind: 'card-decision',
      card: value.origin,
      decision: value.origin,
      destination: value.origin,
    }
    const create = (initial: typeof value | null) =>
      ({ kind: 'create', input: { ...base, creation: { initial } } }) as never
    const interrupt = { kind: 'interrupt', input: { ...base, urgent: value } } as never

    it('an accept, a create and an interrupt get the verdict of the check they are bound to', () => {
      expect(prepareIntakeTerms(accept, allowed)).toMatchObject({
        source: { kind: 'admitted' },
        verdict,
      })
      const routed = { kind: 'accept', input: { ...base, value: card } } as never
      expect(prepareIntakeTerms(routed, allowed)).toEqual({ verdict })
      expect(prepareIntakeTerms(create(null), allowed)).toEqual({ verdict })
      expect(prepareIntakeTerms(create(value), allowed)).toMatchObject({ verdict })
      expect(prepareIntakeTerms(interrupt, allowed)).toMatchObject({ verdict })
      expect(prepareIntakeTerms(routed, { ...allowed, subject: undefined })).toEqual({
        verdict: { access: 'allowed', subject: null },
      })
    })

    it('no check bound, no verdict; no other command gets one', () => {
      expect(prepareIntakeTerms(accept, basis)).not.toHaveProperty('verdict')
      expect(prepareIntakeTerms(create(null), basis)).toBeNull()
      const stop = { kind: 'stopCall', input: { ...base, producer: { kind: 'tool', call: 'c' } } }
      expect(prepareIntakeTerms(stop as never, allowed)).toEqual({
        derived: { 'background-stop': outcome },
      })
      expect(prepareIntakeTerms({ kind: 'recordIdle', input: base } as never, allowed)).toBeNull()
    })

    it('a verdict a caller brought is dropped with its guard', () => {
      const forged = withIntakeTerms([], { verdict: { access: 'allowed', subject: MEMBER } })
      expect(withIntakeTerms(forged, null)).toEqual([])
    })

    it('reads a verdict only in its exact shape', () => {
      const read = (verdict: unknown) =>
        intakeTermsOf(withIntakeTerms([], { verdict: verdict as never }))
      for (const good of [
        verdict,
        { access: 'allowed', subject: null },
        { access: 'allowed', subject: MEMBER },
        { access: 'allowed', subject: { kind: 'member', actor: 'server-entry' } },
      ])
        expect(read(good), JSON.stringify(good)).toEqual({ verdict: good })
      for (const bad of [
        null,
        { access: 'denied', subject: MEMBER },
        { subject: MEMBER },
        { access: 'allowed' },
        { access: 'allowed', subject: { kind: 'member', actor: '' } },
        { access: 'allowed', subject: { kind: 'member', actor: 7 } },
        { access: 'allowed', subject: { kind: 'system', component: '' } },
        { access: 'allowed', subject: { kind: 'owner' } },
      ])
        expect(read(bad), JSON.stringify(bad)).toBeNull()
    })
  })
})
