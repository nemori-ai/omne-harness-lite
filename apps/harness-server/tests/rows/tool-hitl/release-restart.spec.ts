// @module-tag slow
import { describe, expect, it, vi } from 'vitest'
import { fail } from '@omne-harness/operation-result'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import type { ToolDecisionBridge } from '@omne-harness/tool-contract/provider'
import {
  answerCard,
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCalls,
  toolCallsThenText,
  toolLedger,
  type ReleaseTree,
  unsettledExecutions,
} from '../../support/release-tree.ts'

type Shipped = 'same' | 'built-again' | 'asks-otherwise'
const shipped = vi.hoisted((): { next: Shipped } => ({ next: 'same' }))

// The release that ships next has another build of Ask, and in one of them `ask` has another effect: that is the one a call that waited is judged by.
vi.mock('../../../src/rows/tool-runtime/target-policy.ts', async importOriginal => {
  const original =
    await importOriginal<typeof import('../../../src/rows/tool-runtime/target-policy.ts')>()
  type Waited = Parameters<typeof original.admittedTargetResidency>[2]
  type View = Waited['view']
  const adoption = { owner: 'next-release', name: 'Ask', revision: '2', digest: 'sha256:next' }
  const asset = { name: 'Ask', adoption }
  const nextDefinition = ({ knownDefinition }: Readonly<{ knownDefinition?: ToolDefinition }>) => {
    if (knownDefinition?.kind !== 'commands') throw new Error('Ask declares commands')
    const commands = knownDefinition.commands.map(command =>
      shipped.next === 'asks-otherwise' && command.name === 'ask'
        ? { ...command, consequence: 'grave' as const }
        : command,
    )
    return { knownDefinition: { ...knownDefinition, adoption, commands } }
  }
  const nextView =
    (viewOf: View): View =>
    () => {
      const view = viewOf()
      return view === undefined || shipped.next === 'same'
        ? view
        : {
            ...view,
            async read(access) {
              const read = await view.read(access)
              if ('failure' in read) return read
              const entries = read.ok.entries.map(entry =>
                entry.key.asset.name === 'Ask'
                  ? { ...entry, key: { ...entry.key, asset }, ...nextDefinition(entry) }
                  : entry,
              )
              return { ok: { ...read.ok, entries } }
            },
          }
    }
  const nextRelease: (whole: Waited['release']) => Waited['release'] = whole => () => {
    const release = whole()
    if (shipped.next === 'same' || release.kind !== 'trusted') return release
    const entries = release.manifest.entries.map(entry =>
      entry.asset.name === 'Ask' ? { ...entry, asset } : entry,
    )
    return { ...release, manifest: { ...release.manifest, entries } }
  }
  const currentTargetResidency: typeof original.currentTargetResidency = (view, sourced) =>
    original.currentTargetResidency(nextView(view), sourced)
  const admittedTargetResidency: typeof original.admittedTargetResidency = (
    store,
    residency,
    { view, release, ...rest },
  ) =>
    original.admittedTargetResidency(store, residency, {
      ...rest,
      view: nextView(view),
      release: nextRelease(release),
    })
  return { ...original, currentTargetResidency, admittedTargetResidency }
})

const TITLE = 'Which port should the dev server use?'
const ASK = JSON.stringify({
  command: 'ask',
  params: {
    questions: [
      {
        title: TITLE,
        description: 'Port 8080 is in use by another process on this machine.',
        options: [
          { label: '8081 (Recommended)', description: 'The next free port.' },
          { label: '3000', description: 'The default port of the framework.' },
        ],
      },
    ],
  },
})
const options = {
  script: toolCallsThenText(() => [{ id: 'call_a', tool: 'Ask', arguments: ASK }]),
  permission: 'bypass-permissions',
}

const askOf = (world: ReleaseTree) => toolLedger(world.storageRoot).find(row => row.tool === 'Ask')

async function parkedAsk(world: ReleaseTree): Promise<string> {
  const session = await world.startSession('start: ask')
  await pollUntil(
    'the card',
    () => world.cards({ sessionRef: session }),
    cards => cards.length === 1,
  )
  await pollUntil(
    'the parked Ask',
    () => askOf(world),
    ask =>
      ask?.phase === 'suspended' &&
      toolCalls(world.storageRoot).find(row => row.tool === 'Ask')?.entry?.stage === 'parked',
  )
  return session
}

async function resumedOnce(world: ReleaseTree, session: string): Promise<void> {
  const ask = await pollUntil(
    'the Ask to settle and its result to reach the Agent',
    () => askOf(world),
    row => row?.phase === 'settled' && row.released && !row.tasks.includes('deliver'),
  )
  expect(ask).toMatchObject({ phase: 'settled', terminal: 'completed', released: true })
  expect(ask?.tasks).toEqual(['clock'])
  expect(ask?.waits).toEqual([{ phase: 'closed', cause: 'continued' }])
  const cards = await world.cards({ sessionRef: session, states: ['pending', 'decided'] })
  expect(cards.map(item => item.card.kind)).toEqual(['decided'])
}

function withBridge(world: ReleaseTree, replace: Partial<ToolDecisionBridge<unknown>>): void {
  const real = world.hitl.bridge
  if (real === null) throw new Error('no decision owner')
  world.hitl.bridge = { ...real, ...replace }
}

async function endedOnce(world: ReleaseTree, session: string): Promise<void> {
  const entries = await pollUntil(
    'the end of the Run of the session',
    () => historyOf(world, session),
    seen => seen.some(entry => entry.kind === 'run.terminal'),
  )
  expect(entries.filter(entry => entry.kind === 'run.terminal')).toHaveLength(1)
}

describe('a waiting Ask goes on after the service restarts on the same state', () => {
  it(
    'a card that was not answered before the restart is answered after it, and the call resumes once',
    { timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(options, [
        async world => {
          session = await parkedAsk(world)
        },
        async world => {
          expect(await world.cards({ sessionRef: session })).toHaveLength(1)
          await answerCard(world, session, 'Use 8081')
          await resumedOnce(world, session)
        },
      ])
      expect(exits).toEqual([0, 0])
    },
  )

  it(
    'an answer that holds in HITL and that Tool did not see before the stop is taken over after the restart, once',
    { timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(options, [
        async world => {
          const real = world.hitl.bridge
          if (real === null) throw new Error('no decision owner')
          withBridge(world, {
            async inspect(input) {
              const seen = await real.inspect(input)
              return 'ok' in seen ? { ok: { ...seen.ok, decision: null } } : seen
            },
          })
          session = await parkedAsk(world)
          await answerCard(world, session, 'Use 8081')
          const cards = await world.cards({ sessionRef: session, states: ['decided'] })
          expect(cards).toHaveLength(1)
          expect(askOf(world)).toMatchObject({ phase: 'suspended' })
        },
        async world => {
          await resumedOnce(world, session)
        },
      ])
      expect(exits).toEqual([0, 0])
    },
  )

  it(
    'the stop while the Ask waits hands the execution over (exit 0), and after the restart the Run goes on to its end',
    { timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(options, [
        async world => {
          session = await parkedAsk(world)
        },
        async world => {
          expect(await world.cards({ sessionRef: session })).toHaveLength(1)
          await answerCard(world, session, 'Use 8081')
          await resumedOnce(world, session)
          await endedOnce(world, session)
        },
      ])
      expect(exits).toEqual([0, 0])
    },
  )

  it(
    'a stop that finds a cancelled execution still finishing leaves it to the restart, where it ends',
    { timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(options, [
        async world => {
          withBridge(world, {
            ensure: async () =>
              fail({ kind: 'unavailable', dependency: 'tool-decisions', diagnostic: 'held' }),
          })
          session = await world.startSession('start: ask')
          await pollUntil(
            'the Ask to suspend with its wait opening',
            () => askOf(world),
            row => row?.phase === 'suspended' && row.waits.some(wait => wait.phase === 'opening'),
          )
          const started = (await historyOf(world, session)).find(e => e.kind === 'run.started')
          const cancelled = await world.cli([
            'cancel-run',
            '--session',
            session,
            '--run',
            String(started?.payload['run']),
            '--urgency',
            'force',
          ])
          expect(cancelled.status, cancelled.stderr).toBe(0)
          await endedOnce(world, session)
        },
        async world => {
          await pollUntil(
            'the cancelled execution to settle',
            () => unsettledExecutions(world.storageRoot, session),
            open => open === 0,
          )
          const read = await world.cli(['read-session-diagnostics', '--session', session])
          expect(read.stdout).toContain('reason: no-failure cancelled')
        },
      ])
      expect(exits[1]).toBe(0)
    },
  )

  it(
    'a registration that did not land before the stop lands once after the restart: one card, and the answer resumes the call',
    { timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(options, [
        async world => {
          withBridge(world, {
            ensure: async () =>
              fail({ kind: 'unavailable', dependency: 'tool-decisions', diagnostic: 'held' }),
          })
          session = await world.startSession('start: ask')
          const ask = await pollUntil(
            'the Ask to suspend with its wait opening',
            () => askOf(world),
            row => row?.phase === 'suspended' && row.waits.some(wait => wait.phase === 'opening'),
          )
          expect(ask?.waits).toEqual([{ phase: 'opening', cause: null }])
          expect(await world.cards({ sessionRef: session })).toEqual([])
        },
        async world => {
          await pollUntil(
            'the card',
            () => world.cards({ sessionRef: session, states: ['pending', 'decided'] }),
            cards => cards.length === 1,
          )
          await answerCard(world, session, 'Use 8081')
          await resumedOnce(world, session)
          await endedOnce(world, session)
        },
      ])
      expect(exits).toEqual([0, 0])
    },
  )
})

describe('a waiting Ask whose tool is another version after the restart', () => {
  it(
    'goes on with the answer where only the tool was built again and what it asked for is as it was',
    { timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(options, [
        async world => {
          session = await parkedAsk(world)
          shipped.next = 'built-again'
        },
        async world => {
          await answerCard(world, session, 'Use 8081')
          await resumedOnce(world, session)
          await endedOnce(world, session)
        },
      ]).finally(() => {
        shipped.next = 'same'
      })
      expect(exits).toEqual([0, 0])
    },
  )

  it(
    'ends once its card is answered where what it asked for changed, says so and the answer was not used, and the Run goes on to its end',
    { timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(options, [
        async world => {
          session = await parkedAsk(world)
          shipped.next = 'asks-otherwise'
        },
        async world => {
          expect(await world.cards({ sessionRef: session })).toHaveLength(1)
          await answerCard(world, session, 'Use 8081')
          await endedOnce(world, session)
          expect(askOf(world)).toMatchObject({
            phase: 'settled',
            terminal: 'interrupted',
            waits: [{ phase: 'closed', cause: 'terminal' }],
          })
          const told = (await historyOf(world, session)).filter(e => e.kind === 'message.tool')
          expect(told).toHaveLength(1)
          const text = JSON.stringify(told)
          expect(text).toContain('its tool was replaced by a version that has another effect')
          expect(text).toContain('Nobody turned it down or stopped it.')
          expect(text).toContain('The answer it waited for had arrived, but it was not used.')
          expect(text).toContain('Make the call again')
        },
      ]).finally(() => {
        shipped.next = 'same'
      })
      expect(exits).toEqual([0, 0])
    },
  )
})

describe('a waiting Ask whose card is answered', () => {
  // The Agent looks again ten minutes later, and Tool goes over its calls each minute: only the answer itself can end the Run this soon.
  it(
    'goes on because it was answered, with nothing else to wake the call or the Run',
    { timeout: 300_000 },
    async () => {
      const quiet = { ...options, reconciliationDelaysMs: [600_000] }
      const exit = await onReleaseTree(quiet, async world => {
        const session = await parkedAsk(world)
        const answeredAt = Date.now()
        await answerCard(world, session, 'Use 8081')
        await endedOnce(world, session)
        expect(Date.now() - answeredAt).toBeLessThan(20_000)
        await resumedOnce(world, session)
      })
      expect(exit).toBe(0)
    },
  )
})

describe('a waiting Ask goes on in the same process when the wake-up after the answer found nothing', () => {
  it(
    'the answer holds in HITL, the one wake-up ran before the Tool could see it, and the call still resumes once without a restart',
    { timeout: 300_000 },
    async () => {
      const exit = await onReleaseTree(options, async world => {
        const real = world.hitl.bridge
        if (real === null) throw new Error('no decision owner')
        let hidden = 0
        withBridge(world, {
          async inspect(input) {
            const seen = await real.inspect(input)
            if (!('ok' in seen) || seen.ok.decision === null) return seen
            hidden += 1
            return { ok: { ...seen.ok, decision: null } }
          },
        })
        const session = await parkedAsk(world)
        await answerCard(world, session, 'Use 8081')
        // The wake-up of this answer drove the call once, and the call saw no decision.
        await pollUntil(
          'the run the wake-up started',
          () => hidden,
          count => count >= 1,
        )
        expect(askOf(world)).toMatchObject({ phase: 'suspended' })
        expect(await world.cards({ sessionRef: session, states: ['decided'] })).toHaveLength(1)
        // No further answer will come and nobody wakes the call again on its behalf.
        world.hitl.bridge = real
        const since = Date.now()
        await resumedOnce(world, session)
        // The periodic scan of the tenant comes every 60 s; the Agent asking after its call comes sooner.
        expect(Date.now() - since).toBeLessThan(90_000)
        await endedOnce(world, session)
      })
      expect(exit).toBe(0)
    },
  )
})
