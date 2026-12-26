import { describe, expect, it, vi } from 'vitest'
import { createScheduleDefinitionRef, type ReadScheduleSessionMarks } from '@omne-harness/schedule'
import {
  newSessionOf,
  ScheduleCommandSchema,
  ScheduleDefinitionSchema,
  type ScheduleCallContext,
  type ScheduleCommand,
} from '@omne-harness/schedule-contract'
import { protocolFixture } from './application-fixture.ts'
import {
  access,
  command,
  context,
  createInput,
  definition,
  record,
  scope,
  successorId,
} from './fixtures.ts'

const OWN = 'session-own'
const KEPT = 'root/api/repo#1'
const NOW = 'root/api/docs#4'
const WRITTEN = 'root/made-up#9'
const AGENT = {
  ...context,
  actor: { kind: 'agent', actorRef: 'agent:coding' },
  originatingSessionRef: OWN,
} as const
const AUTHOR = {
  kind: 'agent',
  actorRef: AGENT.actor.actorRef,
  originatingSessionRef: OWN,
  originatingCallRef: 'call-1',
} as const

const workOf = (session: object, purpose = '写周报') => ({
  kind: 'agent',
  instruction: { purpose },
  session,
  materials: [],
  returnTo: null,
  resultPolicy: {
    audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
    publication: { kind: 'provider', providerRef: 'publication:test' },
    resultSeriesId: null,
    attention: 'silent',
    archive: { kind: 'none' },
  },
})
const newSession = (carried?: readonly string[], drbRef = 'drb_1') => ({
  mode: 'new',
  agentDefinitionRef: 'coding',
  modes: { permission: 'never', environmentAdoptionRef: 'env@1', collaboration: 'auto-drive' },
  workspace: null,
  drbRef,
  ...(carried === undefined ? {} : { carried }),
})
const definitionOf = (session: object, purpose?: string) =>
  ScheduleDefinitionSchema.parse({
    ...definition,
    purpose: {
      kind: 'execution',
      work: workOf(session, purpose),
      scope: { kind: 'fleet' },
      catchUp: { kind: 'none' },
      overlap: 'parallel',
      misfire: { kind: 'lapse' },
    },
  })

/** One schedule, or none yet, with the marks it keeps; who asks; and what the session of the agent carries now. */
function world(
  before: readonly string[] | null,
  by: ScheduleCallContext,
  now: Awaited<ReturnType<ReadScheduleSessionMarks>> | Error = [NOW],
  control: 'active' | 'draft' = 'active',
) {
  const marks = vi.fn<ReadScheduleSessionMarks>(async (_owner, _session, kept) => {
    if (now instanceof Error) throw now
    return now === 'unknown' ? now : [...kept.filter(each => !now.includes(each)), ...now]
  })
  const found = record(control)
  const agent = by.actor.kind === 'agent'
  const author = agent ? AUTHOR : found.view.author
  const view = { ...found.view, author, definition: definitionOf(newSession(before ?? undefined)) }
  const current = { ...found, view, definitionRef: createScheduleDefinitionRef(view) }
  const fixture = protocolFixture(before === null ? null : current, { marks })
  if (agent) {
    const granted = access()
    const { actor, originatingSessionRef } = AGENT
    const authority = {
      ...granted.authority,
      scope: { ...scope, actor, originatingSessionRef },
      authorOnCreate: AUTHOR,
      role: 'author',
    } as const
    fixture.dependency.authorizer.authorize = async () => ({
      kind: 'ok',
      value: { ...granted, authority },
    })
  }
  const create = (session: object) => {
    const { request } = createInput()
    if (request.kind !== 'create') throw new Error('fixture')
    return fixture.commands.create(by, { ...request.input, definition: definitionOf(session) })
  }
  const execute = (asked: ScheduleCommand) => {
    if (asked.action === 'replace')
      vi.mocked(fixture.dependency.ids.schedule).mockReturnValue(successorId)
    return fixture.commands.execute(by, asked)
  }
  const written = () => {
    const now = fixture.current()?.view.definition.purpose
    return now?.kind === 'execution' ? newSessionOf(now.work)?.carried : undefined
  }
  return { fixture, marks, create, execute, written }
}

const text = ScheduleCommandSchema.parse({
  ...command('update'),
  patch: {
    kind: 'executionText',
    instruction: { purpose: '新的' },
    label: null,
    carried: [WRITTEN],
  },
})
const label = command('update')
const revise = (session: object) =>
  ({ ...command('reviseDraft'), definition: definitionOf(session, '改过') }) as ScheduleCommand
const replace = (session: object) =>
  ({ ...command('replace'), successor: definitionOf(session, '改过') }) as ScheduleCommand

describe('the marks for reading only a schedule keeps for its new session', () => {
  it('are what the session of the agent carries as it makes the schedule, whatever the caller wrote', async () => {
    const w = world(null, AGENT)
    expect(await w.create(newSession([WRITTEN]))).toMatchObject({ kind: 'committed' })
    expect(w.written()).toEqual([NOW])
    expect(w.marks).toHaveBeenCalledExactlyOnceWith(AGENT.owner, OWN, [])
  })

  it('are none for a schedule a person makes, whatever the caller wrote', async () => {
    const w = world(null, context)
    expect(await w.create(newSession([WRITTEN]))).toMatchObject({ kind: 'committed' })
    expect(w.written()).toBeUndefined()
    expect(w.marks).not.toHaveBeenCalled()
  })

  const elsewhere = newSession([WRITTEN], 'drb_2')
  it.each([
    ['what it does', 'active', text],
    ['a draft', 'draft', revise(newSession([WRITTEN]))],
    ['a draft, to another place', 'draft', revise(elsewhere)],
    ['by replacing it', 'active', replace(newSession([WRITTEN]))],
    ['by replacing it, in another place', 'active', replace(elsewhere)],
  ] as const)(
    'gain what the agent carries now and lose nothing when it changes %s',
    async (_name, control, asked) => {
      const w = world([KEPT], AGENT, [NOW, KEPT], control)
      expect(await w.execute(asked)).toMatchObject({ kind: 'committed' })
      expect(w.written()).toEqual([NOW, KEPT])
    },
  )

  it('keep what the session of the agent does not carry any more', async () => {
    const w = world([KEPT], AGENT, [NOW])
    expect(await w.execute(text)).toMatchObject({ kind: 'committed' })
    expect(w.written()).toEqual([KEPT, NOW])
  })

  it.each([
    ['what it does', 'active', text, [KEPT]],
    ['its name', 'active', label, [KEPT]],
    ['a draft that stays where it is', 'draft', revise(newSession()), [KEPT]],
    ['a draft, to another place', 'draft', revise(elsewhere), undefined],
    ['by replacing it where it is', 'active', replace(newSession()), [KEPT]],
    ['by replacing it, in another place', 'active', replace(elsewhere), undefined],
  ] as const)(
    'stay when a person changes %s, unless it is where the work is done',
    async (_name, control, asked, kept) => {
      const w = world([KEPT], context, [NOW], control)
      expect(await w.execute(asked)).toMatchObject({ kind: 'committed' })
      expect(w.written()).toEqual(kept)
      expect(w.marks).not.toHaveBeenCalled()
    },
  )

  it.each([['unknown' as const], [new Error('down')]])(
    'let no agent write a schedule while they cannot be read: %s',
    async now => {
      for (const w of [world(null, AGENT, now), world([KEPT], AGENT, now)]) {
        const answer = w.fixture.current() === null ? w.create(newSession()) : w.execute(text)
        expect(await answer).toMatchObject({
          kind: 'rejected',
          error: { code: 'dependency_blocked', retryable: true },
        })
        expect(w.fixture.calls).not.toContain('commit')
      }
    },
  )

  it('do not tell one operation from another: asked again after they changed, it is the same one', async () => {
    const w = world(null, AGENT)
    const first = await w.create(newSession())
    w.marks.mockResolvedValue([KEPT])
    expect(await w.create(newSession([WRITTEN]))).toEqual({ ...first, replayed: true })
    expect(w.written()).toEqual([NOW])
  })
})
