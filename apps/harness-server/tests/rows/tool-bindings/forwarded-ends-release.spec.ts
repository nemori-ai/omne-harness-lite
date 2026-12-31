// @module-tag slow
// What a person stops reaches the call the agent made through Tools: the proposal of a goal, which waits on a card.
import { expect, it } from 'vitest'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { toolsCall } from '../../support/tools-flow.ts'
import { ASKED, count, DRAFT, proposed, reminders } from '../goal/journey.ts'

const THROUGH = toolsCall('call-propose-through', 'execute', {
  name: 'Goal',
  command: 'propose',
  arguments: { body: DRAFT },
})
const LINGER = {
  id: 'call-linger',
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'keep the turn open',
    params: { script: 'sleep 90' },
  }),
}
const script = toolCallsByRequest(asked => {
  if (!asked.mentions(ASKED)) return []
  if (!asked.mentions(THROUGH.id)) return [THROUGH]
  return asked.mentions(LINGER.id) ? [] : [LINGER]
})
const options = { script, permission: 'bypass-permissions' }

const quietly = {
  ...options,
  script: toolCallsByRequest(asked =>
    asked.mentions(ASKED) && !asked.mentions(THROUGH.id) ? [THROUGH] : [],
  ),
}

const rowOf = (tree: ReleaseTree, tool: string) =>
  toolLedger(tree.storageRoot).find(row => row.tool === tool)
const phase = (tree: ReleaseTree, tool: string, wanted: string) =>
  pollUntil(
    `${tool} to be ${wanted}`,
    () => rowOf(tree, tool),
    row => row?.phase === wanted,
  )

async function cancelRun(tree: ReleaseTree, session: string): Promise<void> {
  const run = (await historyOf(tree, session)).findLast(entry => entry.kind === 'run.started')
  const named = ['--session', session, '--run', String(run?.payload['run'])]
  const cancelled = await tree.cli(['cancel-run', ...named, '--urgency', 'force'])
  expect(cancelled.status, cancelled.stderr).toBe(0)
}

it(
  'a turn stopped while Tools waits for the call it made: that call ends with it, and its card is closed',
  { timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ ...options, toolsAttemptMs: 120_000 }, async tree => {
      const { session } = await proposed(tree, 'coding')
      await phase(tree, 'Goal', 'suspended')
      await cancelRun(tree, session)
      expect(await phase(tree, 'Goal', 'settled')).toMatchObject({ terminal: 'interrupted' })
      await pollUntil(
        'the card to go',
        () => tree.cards({ sessionRef: session }),
        cards => cards.length === 0,
      )
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a turn stopped after Tools said that the call goes on leaves that call alone: its card still waits',
  { timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree(options, async tree => {
      const { session } = await proposed(tree, 'coding')
      await phase(tree, 'Shell', 'running')
      await cancelRun(tree, session)
      await phase(tree, 'Shell', 'settled')
      expect(rowOf(tree, 'Goal')).toMatchObject({ phase: 'suspended' })
      expect(await tree.cards({ sessionRef: session })).toHaveLength(1)
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a call that goes on after Tools answered is listed with the calls in the background, and a stop of it by that name ends it without waking the agent',
  { timeout: 300_000 },
  async () => {
    const seen = { ...quietly, extraHistoryKinds: ['message.system_reminder'] }
    const exitCode = await onReleaseTree(seen, async tree => {
      const { session } = await proposed(tree, 'coding')
      await phase(tree, 'Tools', 'settled')
      const list = await tree.cli(['calls', 'list', '--session', session])
      expect(list.status, list.stderr).toBe(0)
      const id = /^(t[0-9a-f]{8})  running  .*Goal propose/mu.exec(list.stdout)?.[1]
      expect(id, list.stdout).toBeDefined()
      const stopped = await tree.cli(['calls', 'stop', '--session', session, '--call', id!])
      expect(stopped.status, stopped.stderr).toBe(0)
      expect(await phase(tree, 'Goal', 'settled')).toMatchObject({ terminal: 'interrupted' })
      const told = () =>
        historyOf(tree, session).then(entries =>
          reminders(entries).filter(text => text.includes('Goal propose call you made')),
        )
      await pollUntil('the outcome to come back', told, found => found.length > 0)
      expect(await told()).toHaveLength(1)
      expect(count(await historyOf(tree, session), 'run.started')).toBe(2)
      expect((await tree.cli(['calls', 'list', '--session', session])).stdout).not.toContain(id)
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'archiving the session ends the call that goes on after Tools answered, and says that it took one in',
  { timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree(quietly, async tree => {
      const { session } = await proposed(tree, 'coding')
      await phase(tree, 'Tools', 'settled')
      const archived = await tree.cli(['archive-session', '--session', session])
      expect(archived.status, archived.stderr).toBe(0)
      expect(JSON.parse(archived.stdout)).toMatchObject({ body: { backgroundCalls: 1 } })
      expect(await phase(tree, 'Goal', 'settled')).toMatchObject({ terminal: 'interrupted' })
    })
    expect(exitCode).toBe(0)
  },
)
