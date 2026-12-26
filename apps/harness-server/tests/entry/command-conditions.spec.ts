import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import {
  closedCommands,
  goalClosedCommands,
  heldConditions,
  judgeCallConditions,
  type SessionCommandReads,
  type SessionFacts,
} from '../../src/entry/command-conditions.ts'
import { loadProductionRelease } from '../../src/entry/tool-release.ts'
import { releaseCatalog } from '../rows/authorization/release-catalog.ts'

const access = { principal: 'p', tenant: 't', session: 's' } as never

// `look` needs nothing; the others each need one of the three names, and `odd` a name nobody knows.
const tool = {
  kind: 'commands',
  name: 'Fixture',
  commands: [
    { name: 'look' },
    { name: 'ask', conditions: ['person-answers'] },
    { name: 'tell', conditions: ['person-present'] },
    { name: 'report', conditions: ['dispatched'] },
    { name: 'odd', conditions: ['never-heard-of'] },
    { name: 'run', conditions: ['room-below'] },
  ],
} as unknown as ToolDefinition

const ATTENDED: SessionFacts = {
  attendance: 'attended',
  humanInteraction: true,
  child: false,
  deepest: false,
}
const QUIET: SessionFacts = { ...ATTENDED, humanInteraction: false }
const CHILD: SessionFacts = {
  attendance: 'unattended',
  humanInteraction: false,
  child: true,
  deepest: false,
}
const DEEPEST: SessionFacts = { ...CHILD, deepest: true }

function reads(facts: SessionFacts | 'unreadable') {
  const asked: unknown[] = []
  const read: SessionCommandReads = {
    interaction: async given => {
      asked.push(given)
      return facts === 'unreadable' ? fail('the session is gone') : succeed(facts)
    },
  }
  return { read, asked }
}

const verdict = async (facts: SessionFacts, command: string) =>
  (await judgeCallConditions(reads(facts).read, access, tool, command)).kind

describe('the commands of the released Ask', () => {
  it.each(['ask', 'form'])(
    '%s is open where a person answers, and closed with the reason where none can be asked',
    async command => {
      const release = await loadProductionRelease()
      if (release.kind !== 'trusted') throw new Error('Production release unavailable')
      const inspected = await releaseCatalog(release).inspect({ name: 'Ask' } as never)
      if (!('ok' in inspected) || inspected.ok.kind !== 'available') throw new Error('catalog')
      const { definition } = inspected.ok
      expect(await judgeCallConditions(reads(ATTENDED).read, access, definition, command)).toEqual({
        kind: 'open',
      })
      expect(await judgeCallConditions(reads(QUIET).read, access, definition, command)).toEqual({
        kind: 'closed',
        answer: `Ask: the command "${command}" is not available here: no person can be asked for an answer in this session now. Continue without it, or stop and report what you need.`,
      })
    },
  )
})

describe('the facts a session publishes, under the names a command may declare', () => {
  it.each([
    [ATTENDED, ['person-present', 'goal-settable', 'person-answers', 'room-below']],
    [QUIET, ['person-present', 'goal-settable', 'room-below']],
    [CHILD, ['dispatched', 'room-below']],
    [DEEPEST, ['dispatched']],
  ])('holds for %o exactly %j', (facts, names) => {
    expect([...heldConditions(facts)].sort()).toEqual([...names].sort())
  })
})

describe('whether a goal can be set in a session', () => {
  // Rows: who attends. Columns: the assembly does not say, does not let the agent set its goal, lets it.
  it.each([
    ['attended', [true, true, true]],
    ['unattended', [false, false, true]],
  ] as const)('where it is %s: %j', (attendance, expected) => {
    const held = [undefined, false, true].map(agentSetsGoal =>
      heldConditions({ ...CHILD, attendance, agentSetsGoal }).has('goal-settable'),
    )
    expect(held).toEqual(expected)
  })

  it('is, where the assembly does not let the agent set its goal, the same as whether a person is present, on every fact a session publishes', () => {
    const flags = [true, false] as const
    for (const attendance of ['attended', 'unattended'] as const)
      for (const humanInteraction of flags)
        for (const child of flags)
          for (const deepest of flags)
            for (const examining of [true, false, undefined])
              for (const goalActive of [true, false, undefined])
                for (const agentSetsGoal of [false, undefined]) {
                  const facts = {
                    attendance,
                    humanInteraction,
                    child,
                    deepest,
                    examining,
                    goalActive,
                    agentSetsGoal,
                  }
                  const held = heldConditions(facts)
                  expect(held.has('goal-settable')).toBe(held.has('person-present'))
                }
  })

  it('closes the command with the reason that nobody is there to confirm a goal', async () => {
    const goal = {
      kind: 'commands',
      name: 'Goal',
      commands: [{ name: 'propose', conditions: ['goal-settable'] }],
    } as unknown as ToolDefinition
    expect(await judgeCallConditions(reads(CHILD).read, access, goal, 'propose')).toEqual({
      kind: 'closed',
      answer:
        'Goal: the command "propose" is not available here: no person attends this session to confirm a goal. Continue without it, or stop and report what you need.',
    })
    const lets = { ...CHILD, agentSetsGoal: true }
    expect(await judgeCallConditions(reads(lets).read, access, goal, 'propose')).toEqual({
      kind: 'open',
    })
    expect(closedCommands([goal], lets, 'session')).toEqual([])
  })
})

describe('a call is judged by the conditions its command declares', () => {
  it('is open without reading the session when the command declares none', async () => {
    const { read, asked } = reads(CHILD)
    expect(await judgeCallConditions(read, access, tool, 'look')).toEqual({ kind: 'open' })
    expect(await judgeCallConditions(read, access, tool, null)).toEqual({ kind: 'open' })
    expect(asked).toEqual([])
  })

  // Rows: the session. Columns: ask, tell, report, odd, run.
  it.each([
    [ATTENDED, ['open', 'open', 'closed', 'closed', 'open']],
    [QUIET, ['closed', 'open', 'closed', 'closed', 'open']],
    [CHILD, ['closed', 'closed', 'open', 'closed', 'open']],
    [DEEPEST, ['closed', 'closed', 'open', 'closed', 'closed']],
  ] as const)('in %o the commands are %j', async (facts, expected) => {
    const answered = await Promise.all(
      ['ask', 'tell', 'report', 'odd', 'run'].map(command => verdict(facts, command)),
    )
    expect(answered).toEqual(expected)
  })

  it('reads the session of the call, and answers a closed command with its name and the reason', async () => {
    const { read, asked } = reads(CHILD)
    expect(await judgeCallConditions(read, access, tool, 'ask')).toEqual({
      kind: 'closed',
      answer:
        'Fixture: the command "ask" is not available here: no person can be asked for an answer in this session now. Continue without it, or stop and report what you need.',
    })
    expect(asked).toEqual([access])
    expect(await judgeCallConditions(read, access, tool, 'tell')).toMatchObject({
      answer: expect.stringContaining('no person attends this session'),
    })
    expect(await judgeCallConditions(reads(ATTENDED).read, access, tool, 'report')).toMatchObject({
      answer: expect.stringContaining('this session was not dispatched by another agent'),
    })
    expect(await judgeCallConditions(read, access, tool, 'odd')).toMatchObject({
      answer: expect.stringContaining('"never-heard-of" does not hold here'),
    })
  })

  it('names every condition that does not hold, and says "this tool" for a tool without commands', async () => {
    const both = {
      kind: 'commands',
      name: 'Fixture',
      commands: [{ name: 'page', conditions: ['person-present', 'person-answers'] }],
    } as unknown as ToolDefinition
    expect(await judgeCallConditions(reads(CHILD).read, access, both, 'page')).toEqual({
      kind: 'closed',
      answer:
        'Fixture: the command "page" is not available here: no person attends this session; no person can be asked for an answer in this session now. Continue without it, or stop and report what you need.',
    })
    const fn = { kind: 'function', name: 'Report', conditions: ['dispatched'] }
    expect(
      await judgeCallConditions(
        reads(ATTENDED).read,
        access,
        fn as unknown as ToolDefinition,
        null,
      ),
    ).toEqual({
      kind: 'closed',
      answer:
        'Report: this tool is not available here: this session was not dispatched by another agent. Continue without it, or stop and report what you need.',
    })
  })

  it('answers unreadable when the session cannot be read', async () => {
    const { read } = reads('unreadable')
    expect(await judgeCallConditions(read, access, tool, 'ask')).toEqual({
      kind: 'unreadable',
      diagnostic: 'the standing of the session is unreadable: the session is gone',
    })
  })
})

describe('the commands a session cannot use now, as it is told them', () => {
  const goal = {
    kind: 'commands',
    name: 'Goal',
    commands: [
      { name: 'show', conditions: ['working'] },
      { name: 'propose', conditions: ['goal-settable', 'working'] },
      { name: 'submit', conditions: ['examining'] },
    ],
  } as unknown as ToolDefinition
  const whole = {
    kind: 'function',
    name: 'Whole',
    conditions: ['dispatched'],
  } as unknown as ToolDefinition

  it('are those a condition of the session closes, each with why, in the order of the tools and their commands', () => {
    expect(closedCommands([tool, whole], ATTENDED, 'session')).toEqual([
      {
        tool: 'Fixture',
        command: 'report',
        reason: 'this session was not dispatched by another agent',
      },
      { tool: 'Fixture', command: 'odd', reason: '"never-heard-of" does not hold here' },
      { tool: 'Whole', command: null, reason: 'this session was not dispatched by another agent' },
    ])
    expect(closedCommands([tool], DEEPEST, 'session').map(each => each.command)).toEqual([
      'ask',
      'tell',
      'odd',
      'run',
    ])
  })

  it('leave what the goal domain answers to the goal: a command both close is listed by each with its own reason', async () => {
    const quiet = { ...CHILD, examining: false }
    expect(closedCommands([goal], quiet, 'session')).toEqual([
      {
        tool: 'Goal',
        command: 'propose',
        reason: 'no person attends this session to confirm a goal',
      },
    ])
    expect(closedCommands([goal], quiet, 'goal')).toEqual([
      { tool: 'Goal', command: 'submit', reason: 'this session does not examine for a goal' },
    ])
    expect(closedCommands([goal], { ...CHILD, examining: true }, 'goal')).toEqual([
      {
        tool: 'Goal',
        command: 'show',
        reason: 'this session examines for a goal: it reads the brief and hands in its readings',
      },
      {
        tool: 'Goal',
        command: 'propose',
        reason: 'this session examines for a goal: it reads the brief and hands in its readings',
      },
    ])
    expect(closedCommands([tool], quiet, 'goal')).toEqual([])
    const activeAttended: SessionFacts = { ...ATTENDED, examining: false, goalActive: true }
    expect([...heldConditions(activeAttended)].sort()).toEqual(
      ['person-present', 'goal-settable', 'room-below', 'working'].sort(),
    )
    expect(await judgeCallConditions(reads(activeAttended).read, access, tool, 'ask')).toEqual({
      kind: 'closed',
      answer:
        'Fixture: the command "ask" is not available here: an active goal drives without asking the person. Continue without it, or stop and report what you need.',
    })
    expect(goalClosedCommands([tool, goal], false, true)).toEqual([
      {
        tool: 'Fixture',
        command: 'ask',
        reason: 'an active goal drives without asking the person',
      },
      { tool: 'Goal', command: 'submit', reason: 'this session does not examine for a goal' },
    ])
  })
})
