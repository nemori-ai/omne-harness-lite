import { describe, expect, it, vi } from 'vitest'
import {
  createScheduleDefinitionRef,
  withinReach,
  type ReadScheduleSessionReach,
  type ScheduleSessionReach,
} from '@omne-harness/schedule'
import {
  ScheduleCommandSchema,
  ScheduleDefinitionSchema,
  ScheduleWorkSchema,
  type ScheduleCommand,
  type ScheduleControl,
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
const NEW = {
  mode: 'new',
  agentDefinitionRef: 'coding',
  modes: { permission: 'never', environmentAdoptionRef: 'env@1', collaboration: 'auto-drive' },
}
const WORKSPACE = { workspaceRef: 'w', instanceRef: 'i', basisRef: 'b' }
const agentWork = (session: object) =>
  ScheduleWorkSchema.parse({
    kind: 'agent',
    instruction: { purpose: '写周报' },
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
const UNLIMITED = agentWork({ ...NEW, workspace: null })
const NAMED = agentWork({ ...NEW, workspace: WORKSPACE })
const carrying = (work: typeof UNLIMITED) =>
  ScheduleDefinitionSchema.parse({
    ...definition,
    purpose: {
      kind: 'execution',
      work,
      scope: { kind: 'fleet' },
      catchUp: { kind: 'none' },
      overlap: 'parallel',
      misfire: { kind: 'lapse' },
    },
  })
const reading = (reaches: Readonly<Record<string, ScheduleSessionReach | Error>>) =>
  vi.fn<ReadScheduleSessionReach>(async (_owner, session) => {
    const reach = reaches[session] ?? 'absent'
    if (reach instanceof Error) throw reach
    return reach
  })

describe('what an agent leaves to be carried out reaches no more files than its own session', () => {
  const to = (sessionRef: string) => agentWork({ mode: 'existing', sessionRef })
  it.each([
    ['a new session in a workspace', NAMED, 'accepted', 'accepted', 'accepted'],
    [
      'a new session through a DRB',
      agentWork({ ...NEW, workspace: null, drbRef: 'drb_1' }),
      'accepted',
      'accepted',
      'accepted',
    ],
    ['a new session without either', UNLIMITED, 'accepted', 'refused', 'unknown'],
    ['its own session', to(OWN), 'accepted', 'accepted', 'accepted'],
    ['a session that reaches every file', to('session-free'), 'accepted', 'refused', 'unknown'],
    ['a session with something attached', to('session-held'), 'accepted', 'accepted', 'accepted'],
    ['a session that is not there', to('session-gone'), 'accepted', 'accepted', 'accepted'],
    ['a session that cannot be read', to('session-dark'), 'unknown', 'unknown', 'unknown'],
    ['a session whose reading fails', to('session-lost'), 'unknown', 'unknown', 'unknown'],
    [
      'a program',
      ScheduleWorkSchema.parse({ kind: 'program', programRef: 'p', input: {} }),
      'accepted',
      'accepted',
      'accepted',
    ],
  ] as const)(
    '%s: judged by what the session of the agent reaches, and never for the owner',
    async (_name, work, free, attached, unread) => {
      const others = {
        'session-free': 'every-file',
        'session-held': 'attached',
        'session-dark': 'unknown',
        'session-lost': new Error('down'),
      } as const
      const answers: string[] = []
      for (const own of ['every-file', 'attached', 'unknown'] as const) {
        const read = reading({ ...others, [OWN]: own })
        answers.push((await withinReach(read, AGENT, work)).kind)
      }
      expect(answers).toEqual([free, attached, unread])
      const read = reading({ ...others, [OWN]: 'attached' })
      expect(await withinReach(read, context, work)).toEqual({ kind: 'accepted' })
      expect(read).not.toHaveBeenCalled()
    },
  )

  type Asked = Readonly<{ command: ScheduleCommand | null; control: ScheduleControl }>
  function world(
    { command: asked, control }: Asked,
    own: ScheduleSessionReach,
    work = UNLIMITED,
    by = AGENT as typeof context,
  ) {
    const agent = by.actor.kind === 'agent'
    const found = record(control)
    const author = agent ? AUTHOR : found.view.author
    const view = { ...found.view, author, definition: carrying(work) }
    const current = { ...found, view, definitionRef: createScheduleDefinitionRef(view) }
    const fixture = protocolFixture(asked === null ? null : current, {
      reach: reading({ [OWN]: own }),
    })
    if (asked?.action === 'replace')
      vi.mocked(fixture.dependency.ids.schedule).mockReturnValue(successorId)
    if (agent) {
      const granted = access()
      const { actor, originatingSessionRef } = AGENT
      const authority = {
        ...granted.authority,
        scope: { ...scope, actor, originatingSessionRef },
        authorOnCreate: AUTHOR,
        role: 'author',
      } as const
      const value = { ...granted, authority }
      fixture.dependency.authorizer.authorize = async () => ({ kind: 'ok', value })
    }
    const send = () => {
      if (asked !== null) return fixture.commands.execute(by, asked)
      const request = createInput().request
      if (request.kind !== 'create') throw new Error('fixture')
      return fixture.commands.create(by, { ...request.input, definition: carrying(work) })
    }
    return { fixture, send }
  }
  const edit = ScheduleCommandSchema.parse({
    ...command('update'),
    patch: { kind: 'executionText', instruction: { purpose: '新的' }, label: null },
  })
  const other = { ...carrying(UNLIMITED), label: 'Another' }
  const revised = { ...command('reviseDraft'), definition: other } as ScheduleCommand
  const replaced = { ...command('replace'), successor: carrying(UNLIMITED) } as ScheduleCommand
  const LEAVING: readonly (readonly [string, Asked])[] = [
    ['create', { command: null, control: 'active' }],
    ['replace', { command: replaced, control: 'active' }],
    ['revise a draft', { command: revised, control: 'draft' }],
    ['promote', { command: command('promote'), control: 'draft' }],
    ['resume', { command: command('resume'), control: 'paused' }],
    ['update of what it does', { command: edit, control: 'active' }],
    ['update of its name', { command: command('update'), control: 'active' }],
  ]
  it.each(LEAVING)(
    '%s of work without a workspace is refused to an agent that has one attached, waits while that cannot be told, and stands for an agent without one and for the owner',
    async (_name, asked) => {
      const refused = world(asked, 'attached')
      expect(await refused.send()).toMatchObject({
        kind: 'rejected',
        error: {
          code: 'invalid_input',
          message: expect.stringContaining('name the workspace or the DRB'),
        },
      })
      expect(refused.fixture.calls).not.toContain('commit')
      const blind = world(asked, 'unknown')
      expect(await blind.send()).toMatchObject({
        kind: 'rejected',
        error: { code: 'dependency_blocked', retryable: true },
      })
      expect(blind.fixture.calls).not.toContain('commit')
      for (const free of [world(asked, 'every-file'), world(asked, 'attached', UNLIMITED, context)])
        expect(await free.send()).toMatchObject({ kind: 'committed' })
    },
  )

  it.each([
    ['pause', 'active'],
    ['stop', 'active'],
    ['discard', 'draft'],
  ] as const)(
    '%s only quiets the work: an agent may, whatever it reaches',
    async (action, control) => {
      const ending = world({ command: command(action), control }, 'attached')
      expect(await ending.send()).toMatchObject({ kind: 'committed' })
    },
  )
})
