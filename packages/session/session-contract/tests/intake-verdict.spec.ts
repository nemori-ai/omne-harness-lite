import { describe, expect, it } from 'vitest'
import {
  INTAKE_ACCESS_VERDICT_ABSENT,
  decide,
  prepareIntakeTerms,
  withIntakeTerms,
  type IntakeSubject,
  type SessionCommand,
} from '@omne-harness/session-contract'
import {
  createPolicySessionAccessCheck,
  creation,
  evidence,
  operationId,
  ordinaryInput,
  succeeded,
  testingDerivedInputs,
  testingInputSources,
} from '@omne-harness/session-contract/testing'
import { decodeEntry, type SessionEntry } from '../src/entries.ts'
import { initializationGuards } from './initialization-fixture.ts'
import { open, scene } from './scene.ts'

const ACTED: IntakeSubject = { kind: 'member', actor: 'entry-x' }
const LET_THROUGH = { access: 'allowed', subject: ACTED }

const checkNaming = (subject: IntakeSubject) =>
  createPolicySessionAccessCheck<string>(() => ({
    kind: 'allowed',
    evidence: evidence('access'),
    subject,
  }))

type Scene = ReturnType<typeof scene>

function logged(s: Scene, kind: SessionEntry['kind']): SessionEntry[] {
  return s.port.controls
    .entriesOf(s.access.tenant, s.access.session)
    .filter(row => row.kind === kind)
    .map(row => {
      const decoded = decodeEntry(row)
      if (!('ok' in decoded)) throw new Error(JSON.stringify(decoded))
      return decoded.ok
    })
}

const verdicts = (s: Scene, kind: SessionEntry['kind']) =>
  logged(s, kind).map(entry => ('verdict' in entry ? entry.verdict : undefined))

type Accept = Extract<SessionCommand, { kind: 'accept' }>

const cardDecision = (name: string): Accept => ({
  kind: 'accept',
  input: {
    tenant: null as never,
    session: null as never,
    operation: operationId(name),
    value: {
      kind: 'card-decision',
      card: evidence(`${name}/card`),
      decision: evidence(`${name}/decision`),
      destination: evidence(`${name}/destination`),
    },
  },
})

describe('the verdict that let an intake through is recorded with it (SE-55)', () => {
  it('an ordinary input and a card decision carry the verdict the check gave, subject and actor', async () => {
    const s = scene({ accessCheck: checkNaming(ACTED) })
    await s.create()
    await s.accept('person')
    const card = cardDecision('card')
    const routed: Accept = { ...card, input: { ...card.input, ...s.base } }
    succeeded(await s.commit(routed), 'card')
    expect(verdicts(s, 'intake.routed')).toEqual([LET_THROUGH, LET_THROUGH])
  })

  it('a create records it once, on the created entry; its initial input carries none', async () => {
    const bare = scene({ accessCheck: checkNaming(ACTED) })
    await bare.create()
    expect(verdicts(bare, 'session.created')).toEqual([LET_THROUGH])
    const s = scene({ accessCheck: checkNaming(ACTED) })
    await s.create(creation({ initial: ordinaryInput('initial') }))
    expect(verdicts(s, 'session.created')).toEqual([LET_THROUGH])
    expect(verdicts(s, 'intake.routed')).toEqual([undefined])
  })

  it('an urgent input to the Run there carries it', async () => {
    const s = await open({ accessCheck: checkNaming(ACTED) })
    const before = verdicts(s, 'intake.routed').length
    succeeded(
      await s.commit({
        kind: 'interrupt',
        input: {
          ...s.base,
          operation: operationId('urgent'),
          run: null,
          urgent: ordinaryInput('urgent'),
          decision: evidence('person'),
        },
      }),
      'interrupt',
    )
    expect(verdicts(s, 'intake.routed').slice(before)).toEqual([LET_THROUGH])
  })

  it('a recall writes no second verdict', async () => {
    const s = scene({ accessCheck: checkNaming(ACTED) })
    await s.create()
    await s.accept('person')
    await s.accept('person')
    expect(verdicts(s, 'intake.routed')).toEqual([LET_THROUGH])
  })

  it('without the verdict an accept or a create is unavailable and writes nothing', async () => {
    const unavailable = {
      kind: 'rejected',
      failure: {
        kind: 'unavailable',
        owner: 'session-intake',
        diagnostic: INTAKE_ACCESS_VERDICT_ABSENT,
      },
    }
    const sources = testingInputSources()
    const unbound = (command: SessionCommand) =>
      withIntakeTerms(
        [],
        prepareIntakeTerms(command, {
          subject: { kind: 'member' },
          sources,
          derived: testingDerivedInputs(sources),
        }),
      )
    const s = scene()
    await s.create()
    const snapshot = await s.read()
    const accept: SessionCommand = {
      kind: 'accept',
      input: { ...s.base, operation: operationId('accept'), value: ordinaryInput('person') },
    }
    const card = cardDecision('card')
    const routed = { ...card, input: { ...card.input, ...s.base } } as SessionCommand
    const reads = { compaction: null, ingress: { withdrawn: false, admitted: null } }
    for (const command of [accept, routed])
      expect(decide(snapshot, command, unbound(command), null, reads)).toEqual(unavailable)
    const create: SessionCommand = {
      kind: 'create',
      input: { ...s.base, operation: operationId('create'), creation: creation() },
    }
    const guards = [...initializationGuards(create, null), ...unbound(create)]
    expect(decide(null, create, guards, null, { compaction: null })).toEqual(unavailable)
  })
})
