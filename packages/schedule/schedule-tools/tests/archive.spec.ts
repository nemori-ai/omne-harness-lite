import { describe, expect, it } from 'vitest'
import { summaryOf, written } from '../src/text.ts'
import { DEFINITION, NOW, committed, view } from './world.ts'

const TARGET = 'drb_1:products.keep:daily.md'
const archiving = (archiveConfirmation: unknown) =>
  view('active', {
    definition: {
      ...DEFINITION,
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

describe('what Schedules says of an archive that waits for the owner', () => {
  it('tells the agent that made the schedule that its owner confirms the archive, and what happens until then', () => {
    const answer = written(
      { tool: 'Schedules', command: 'create', params: {} },
      committed(archiving(null)),
    )
    if ('failure' in answer) throw new Error('refused')
    const answered = JSON.parse(answer.ok.split('\n')[1]!)
    expect(answered.archive).toEqual({
      state: 'awaiting',
      target: TARGET,
      next: 'the owner confirms this archive once on the schedule; until then each period waits and nothing is stored',
    })
  })

  it('says who confirmed it and when once the owner has, and waits again when the confirmation is of another target', () => {
    const confirmed = { by: 'acc-a', at: NOW, targetRef: TARGET }
    expect([
      summaryOf(archiving(confirmed)).archive,
      summaryOf(archiving({ ...confirmed, targetRef: 'drb_2:a.keep:x' })).archive?.state,
    ]).toEqual([{ state: 'confirmed', target: TARGET, by: 'acc-a', at: NOW }, 'awaiting'])
  })

  it('says nothing of an archive for a schedule that archives nowhere', () => {
    expect('archive' in summaryOf(view())).toBe(false)
  })
})
