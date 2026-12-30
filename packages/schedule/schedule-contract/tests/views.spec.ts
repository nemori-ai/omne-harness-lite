import { describe, expect, it } from 'vitest'
import {
  ScheduleAuthorSchema,
  SchedulePurposeSchema,
  sessionBehind,
  type SchedulePurpose,
} from '../src/index.ts'

const agent = ScheduleAuthorSchema.parse({
  kind: 'agent',
  actorRef: 'agent:chat',
  originatingSessionRef: 'ses-author',
  originatingCallRef: 'call-1',
})
const human = ScheduleAuthorSchema.parse({ kind: 'human', actorRef: 'a-1' })
const NEW = {
  mode: 'new',
  agentDefinitionRef: 'agent:chat',
  modes: { permission: 'never', environmentAdoptionRef: 'env-1', collaboration: 'co-work' },
  workspace: null,
}
const execution = (session: unknown, returnTo: string | null): SchedulePurpose =>
  SchedulePurposeSchema.parse({
    kind: 'execution',
    work: {
      kind: 'agent',
      instruction: { purpose: 'read the mail' },
      session,
      materials: [],
      returnTo: returnTo === null ? null : { kind: 'external', targetRef: returnTo },
      resultPolicy: {
        audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
        publication: { kind: 'provider', providerRef: 'session' },
        resultSeriesId: null,
        attention: 'silent',
        archive: { kind: 'none' },
      },
    },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: null,
  })
const reminder = SchedulePurposeSchema.parse({
  kind: 'reminder',
  content: { title: null, body: 'tea' },
  admissionPolicy: 'reminder-window-v1',
  overlap: 'skip',
})

describe('the session behind a piece of scheduled work', () => {
  it.each([
    [
      'runs in one that is there',
      execution({ mode: 'existing', sessionRef: 'ses-1' }, 'ses-2'),
      agent,
      'ses-1',
    ],
    ['returns to one', execution(NEW, 'ses-2'), agent, 'ses-2'],
    ['was arranged by an agent', execution(NEW, null), agent, 'ses-author'],
    ['is a reminder an agent set', reminder, agent, 'ses-author'],
    ['was arranged by a person', execution(NEW, null), human, null],
    ['has no schedule to name its author', reminder, null, null],
  ] as const)('that %s', (_case, purpose, author, session) => {
    expect(sessionBehind(purpose, author)).toBe(session)
  })
})
