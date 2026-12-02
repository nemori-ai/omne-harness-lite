import { describe, expect, it } from 'vitest'
import {
  ScheduleControlSchema,
  ScheduleDefinitionSchema,
  ScheduleViewSchema,
  archiveStandingOf,
  type ScheduleAuthor,
  type ScheduleDefinition,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import { createScheduleManagementIdentity, decideScheduleManagement } from '@omne-harness/schedule'
import type { ManagementDecisionInput } from '../../src/management/types.ts'
import { access, context, decisionInput, definition, now, scope } from './fixtures.ts'

const TARGET = 'drb_spring:products.keep:daily.md'
const AGENT: ScheduleAuthor = {
  kind: 'agent',
  actorRef: 'agent:coding',
  originatingSessionRef: 'session:1',
  originatingCallRef: 'call:1',
}

/** A schedule of agent work that archives each period into `targetRef`, or nowhere. */
const working = (targetRef: string | null): ScheduleDefinition =>
  ScheduleDefinitionSchema.parse({
    ...definition,
    recurrence: {
      kind: 'cron',
      expression: '0 9 * * *',
      begin: '2026-11-05T00:00:00',
      until: null,
    },
    purpose: {
      kind: 'execution',
      work: {
        kind: 'agent',
        instruction: { purpose: 'Write the daily note' },
        session: { mode: 'existing', sessionRef: 'session:1' },
        materials: [],
        returnTo: null,
        resultPolicy: {
          audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
          publication: { kind: 'provider', providerRef: 'session' },
          resultSeriesId: null,
          attention: 'silent',
          archive:
            targetRef === null
              ? { kind: 'none' }
              : { kind: 'provider', providerRef: 'drb', targetRef },
        },
      },
      scope: { kind: 'fleet' },
      catchUp: { kind: 'none' },
      overlap: 'skip',
      misfire: null,
    },
  })

type Action = 'confirmArchive' | 'withdrawArchiveConfirmation'
/** The owner's command on a schedule whose view is changed by `over`. */
function asked(action: Action, over: Partial<ScheduleView>, control = 'active') {
  const input = decisionInput(action, ScheduleControlSchema.parse(control))
  if (input.current === null) throw new Error('fixture')
  const view = ScheduleViewSchema.parse({ ...input.current.view, ...over })
  return { ...input, current: { ...input.current, view } } satisfies ManagementDecisionInput
}
const byAgent = { author: AGENT, definition: working(TARGET) }
const confirmed = { by: 'alice', at: now, targetRef: TARGET }

function saved(input: ManagementDecisionInput) {
  const result = decideScheduleManagement(input)
  if (result.kind !== 'save') throw new Error(JSON.stringify(result))
  return result
}
const refusal = (input: ManagementDecisionInput) => {
  const result = decideScheduleManagement(input)
  return result.kind === 'rejected' ? result.error.code : result.kind
}
const why = (input: ManagementDecisionInput) => {
  const result = decideScheduleManagement(input)
  return result.kind === 'rejected' ? result.error.message : result.kind
}

describe('whether an archive waits for the owner', () => {
  it('waits only under a schedule an agent made that archives somewhere, until that very target is confirmed', () => {
    const view = (over: Partial<ScheduleView>) => asked('confirmArchive', over).current.view
    expect([
      archiveStandingOf(view({ definition: working(TARGET) })),
      archiveStandingOf(view({ author: AGENT, definition: working(null) })),
      archiveStandingOf(view({ author: AGENT })),
      archiveStandingOf(view({ ...byAgent, author: { kind: 'system', principalRef: 'system' } })),
      archiveStandingOf(view(byAgent)),
      archiveStandingOf(view({ ...byAgent, archiveConfirmation: confirmed })),
      archiveStandingOf(
        view({
          ...byAgent,
          archiveConfirmation: { ...confirmed, targetRef: 'drb_other:a.keep:x' },
        }),
      ),
    ]).toEqual([
      { kind: 'not-needed' },
      { kind: 'not-needed' },
      { kind: 'not-needed' },
      { kind: 'not-needed' },
      { kind: 'awaiting', targetRef: TARGET },
      { kind: 'confirmed', by: 'alice', at: now, targetRef: TARGET },
      { kind: 'awaiting', targetRef: TARGET },
    ])
  })
})

describe('the owner confirms the archive of a schedule an agent made', () => {
  it('records who, when and the target, as one state revision that leaves the definition alone', () => {
    const input = asked('confirmArchive', byAgent)
    const result = saved(input)
    const before = input.current.view
    expect(result.result).toEqual({
      ...before,
      archiveConfirmation: confirmed,
      revision: before.revision + 1,
      stateRevision: before.stateRevision + 1,
    })
    expect(result.revisions.map(each => [each.view.action, each.view.actor])).toEqual([
      ['confirmArchive', context.actor],
    ])
  })

  it('changes nothing when that target is already confirmed, and keeps the first confirmation', () => {
    const earlier = { ...confirmed, by: 'bob', at: '2026-11-01T00:00:00.000Z' }
    const input = asked('confirmArchive', { ...byAgent, archiveConfirmation: earlier as never })
    const result = saved(input)
    expect([result.mutation.kind, result.result.archiveConfirmation]).toEqual(['noChange', earlier])
  })

  it('confirms the target the schedule archives into now, over a confirmation of another', () => {
    const other = { ...confirmed, targetRef: 'drb_other:a.keep:x' }
    const result = saved(asked('confirmArchive', { ...byAgent, archiveConfirmation: other }))
    expect(result.result.archiveConfirmation).toEqual(confirmed)
  })

  it('is withdrawn by the owner: back to none, and withdrawing none changes nothing', () => {
    const input = asked('withdrawArchiveConfirmation', {
      ...byAgent,
      archiveConfirmation: confirmed,
    })
    const result = saved(input)
    expect([result.result.archiveConfirmation, result.result.stateRevision]).toEqual([
      null,
      input.current.view.stateRevision + 1,
    ])
    expect(saved(asked('withdrawArchiveConfirmation', byAgent)).mutation.kind).toBe('noChange')
  })

  it('is given by no one but the owner: the agent that made the schedule is refused', () => {
    const agentScope = {
      ...scope,
      actor: { kind: 'agent', actorRef: AGENT.actorRef },
      originatingSessionRef: AGENT.originatingSessionRef,
    } as const
    for (const action of ['confirmArchive', 'withdrawArchiveConfirmation'] as const) {
      const input = asked(action, { ...byAgent, archiveConfirmation: confirmed })
      const authority = { ...access().authority, scope: agentScope, authorOnCreate: AGENT }
      const refused = refusal({
        ...input,
        operation: createScheduleManagementIdentity(agentScope, input.request),
        access: { ...input.access, authority: { ...authority, role: 'author' } },
      })
      const asAgent = { ...input.access, authority: { ...authority, role: 'author' as const } }
      const said = why({
        ...input,
        operation: createScheduleManagementIdentity(agentScope, input.request),
        access: asAgent,
      })
      expect([action, refused, said]).toEqual([
        action,
        'forbidden',
        'Only the owner confirms the archive of a schedule',
      ])
    }
  })

  it('is refused where no archive waits: a schedule a person made, and one that archives nowhere', () => {
    expect([
      refusal(asked('confirmArchive', { definition: working(TARGET) })),
      refusal(asked('confirmArchive', { author: AGENT, definition: working(null) })),
      refusal(asked('withdrawArchiveConfirmation', { definition: working(TARGET) })),
    ]).toEqual(['invalid_transition', 'invalid_transition', 'invalid_transition'])
    expect(why(asked('confirmArchive', { definition: working(TARGET) }))).toBe(
      'No archive of this schedule waits for its owner',
    )
  })

  it('can be given while the schedule is a draft, runs, or has ended and still owes periods; never once discarded', () => {
    const controls = ScheduleControlSchema.options
    expect(controls.map(control => refusal(asked('confirmArchive', byAgent, control)))).toEqual(
      controls.map(control => (control === 'discarded' ? 'invalid_transition' : 'save')),
    )
  })
})
