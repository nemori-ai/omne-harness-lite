// @module-tag slow
// A command that can run in the background, called through Tools: each one the release has, and what becomes of it.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { loadProductionRelease } from '../../../src/entry/tool-release.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallFacts,
  toolCallsByRequest,
  toolLedger,
  toolResults,
  type ReleaseTree,
  type ReleaseTreeOptions,
} from '../../support/release-tree.ts'
import { lastResult, outcomeCame, toolsCall } from '../../support/tools-flow.ts'
import { releaseCatalog } from '../authorization/release-catalog.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  setShell,
} from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import { reaching } from './reaching.ts'

const LIMIT = { timeout: 300_000 }
type Target = Readonly<{ name: string; command: string; conditions: boolean }>

/** Read from the release itself, so a command it gains is called here without being named. */
async function backgroundCommands(): Promise<readonly Target[]> {
  const release = await loadProductionRelease()
  if (release.kind !== 'trusted') throw new Error('Production release unavailable')
  const catalog = releaseCatalog(release)
  const found = await Promise.all(
    release.manifest.entries.map(async ({ asset: { name } }) => {
      const inspected = await catalog.inspect({ name } as never)
      if (!('ok' in inspected) || inspected.ok.kind !== 'available') throw new Error(name)
      const { definition } = inspected.ok
      if (definition.kind !== 'commands') {
        expect(definition.backgroundAllowed, `${name} is a function in the background`).toBe(false)
        return []
      }
      return definition.commands
        .filter(command => command.background !== undefined)
        .map(command => ({
          name,
          command: command.name,
          conditions: command.conditions !== undefined,
        }))
    }),
  )
  return found.flat()
}

it(
  'each command of the release that can run in the background is taken when it is called through Tools, unless this session may not use it at all',
  LIMIT,
  async () => {
    const commands = await backgroundCommands()
    expect(commands.length).toBeGreaterThan(0)
    // Without its arguments each of them is taken, says what it lacks, and does nothing.
    const calls = commands.map(({ name, command }) =>
      toolsCall(`call-${name}-${command}`, 'execute', { name, command, arguments: {} }),
    )
    const script = toolCallsByRequest(asked =>
      calls.filter(({ id }) => !asked.mentions(id)).slice(0, 1),
    )
    const addedRows = [reaching(commands.map(({ name }) => name))]
    const options = { script, permission: 'bypass-permissions', addedRows }
    const exitCode = await onReleaseTree(options, async tree => {
      const session = await tree.startSession('go', 'reaching')
      const answers = toolResults(await endedRuns(tree, session, 1))
      expect(answers).toHaveLength(commands.length)
      const facts = toolCallFacts(tree.storageRoot)
      const taken = toolLedger(tree.storageRoot).flatMap(({ call, tool }) => {
        const { command } = JSON.parse(facts.get(call)?.arguments ?? '{}') as { command?: string }
        return tool === 'Tools' ? [] : [`${tool} ${String(command)}`]
      })
      const closed = commands.filter(({ name, command, conditions }) => {
        const says = `${name}: the command "${command}" is not available here`
        return conditions && answers.some(answer => answer.includes(says))
      })
      const open = commands.filter(one => !closed.includes(one))
      expect(taken.sort()).toEqual(open.map(one => `${one.name} ${one.command}`).sort())
    })
    expect(exitCode).toBe(0)
  },
)

const WHY = 'see what the shell says'
const shell = (args: Readonly<Record<string, unknown>>, why: object = { intent: WHY }) => ({
  id: 'call-shell-through',
  tool: 'Tools',
  arguments: JSON.stringify({
    command: 'execute',
    ...why,
    params: { name: 'Shell', command: 'execute', arguments: { outside: 'host', ...args } },
  }),
})
type Scripted = ReturnType<typeof shell>

/** Makes the one call when the person first asks, and has nothing to add later. */
const calling = (call: Scripted, more: Partial<ReleaseTreeOptions> = {}) => ({
  script: toolCallsByRequest(asked =>
    asked.mentions('begin') && !asked.mentions(call.id) ? [call] : [],
  ),
  permission: 'bypass-permissions',
  addedRows: [reaching(['Shell', 'DynamicWorkflow', 'Code'])],
  extraHistoryKinds: ['message.system_reminder'],
  ...more,
})
const begin = (tree: ReleaseTree) => tree.startSession('begin', 'reaching')
const ledgerWhen = (
  tree: ReleaseTree,
  tool: string,
  what: string,
  done: (row: ReturnType<typeof toolLedger>[number]) => boolean,
) =>
  pollUntil(
    `${tool} to be ${what}`,
    () => toolLedger(tree.storageRoot).find(row => row.tool === tool),
    row => row !== undefined && done(row),
  )
const running = (tree: ReleaseTree) =>
  ledgerWhen(tree, 'Shell', 'running', row => row.phase === 'running')
/** Stopped for good: the call says so, and its process is gone. */
const stopped = (tree: ReleaseTree) =>
  ledgerWhen(tree, 'Shell', 'stopped', row => row.released && row.terminal === 'interrupted')

describe('Shell execute through Tools is let run as a direct call of it is', () => {
  const asking = { permission: 'auto_permission' }

  it(
    'asks with a card that says what runs and why, and runs once it is allowed',
    LIMIT,
    async () => {
      const exitCode = await onReleaseTree(
        calling(shell({ script: 'echo through-tools' }), asking),
        async tree => {
          const session = await begin(tree)
          const card = await pendingCard(tree, session, 'Shell')
          expect(card.question).toMatchObject({
            kind: 'release',
            target: { tool: 'Shell', command: 'execute', preview: 'echo through-tools' },
          })
          expect(JSON.stringify(card.question)).toContain(WHY)
          await answerCard(tree, card, ['--option', 'allow-once'], 'allow-the-shell')
          expect(await lastResult(tree, session, 1)).toMatch(/^through-tools$/mu)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it('asks nobody and says what is missing when it is not told why', LIMIT, async () => {
    const exitCode = await onReleaseTree(
      calling(shell({ script: 'echo through-tools' }, {}), asking),
      async tree => {
        const session = await begin(tree)
        expect(await lastResult(tree, session, 1)).toContain(
          'Tools execute did not run: one thing to correct. intent: Shell execute needs it: one line saying why you make this call, beside command and outside params.',
        )
        expect(await tree.cards({ sessionRef: session })).toEqual([])
      },
    )
    expect(exitCode).toBe(0)
  })

  it('is refused before anything else when Shell is prohibited', LIMIT, async () => {
    const exitCode = await onReleaseTree(
      calling(shell({ script: 'echo through-tools' }, {}), asking),
      async tree => {
        await setShell(tree, 'deny', 'no-shell')
        const session = await begin(tree)
        expect(await lastResult(tree, session, 1)).toContain(
          'a rule or a prohibition does not allow it',
        )
        expect(toolLedger(tree.storageRoot)).toEqual([])
      },
    )
    expect(exitCode).toBe(0)
  })
})

const atRest = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'the session to be at rest',
    () => historyOf(tree, session),
    found =>
      found.filter(entry => entry.kind === 'run.started').length ===
      found.filter(entry => entry.kind === 'run.terminal').length,
  )
const turnsOf = async (tree: ReleaseTree, session: string) =>
  (await historyOf(tree, session)).filter(entry => entry.kind === 'run.started').length

/** Words for a script that wait for the test, not for a clock. */
function gate() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'late-')))
  const file = join(root, 'open')
  const open = () => writeFileSync(file, '')
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return {
    open,
    before: (script: string) => `until [ -e '${file}' ]; do sleep 0.1; done; ${script}`,
  }
}
const toldTexts = async (tree: ReleaseTree, session: string) =>
  reminders(await historyOf(tree, session)).filter(text =>
    /^The .+ call you made through Tools has ended\./u.test(text),
  )
/** The session is at rest and was told of the outcome once, whichever turn it came in. */
async function toldOnce(tree: ReleaseTree, session: string, words: string) {
  await outcomeCame(tree, session, words)
  const told = await toldTexts(tree, session)
  expect(told).toHaveLength(1)
  expect(told[0]).toContain(words)
}

describe('what becomes of it when Tools waits no more', () => {
  it(
    'its outcome opens another turn when it comes after the turn has ended, once',
    LIMIT,
    async () => {
      const late = gate()
      const slow = shell({ script: late.before('echo late-done') })
      const exitCode = await onReleaseTree(calling(slow), async tree => {
        const session = await begin(tree)
        expect(await lastResult(tree, session, 1)).toContain('"state":"pending"')
        late.open()
        await endedRuns(tree, session, 2)
        await toldOnce(tree, session, 'late-done')
      })
      expect(exitCode).toBe(0)
    },
  )

  it('its outcome joins the turn that still goes on when it comes, once', LIMIT, async () => {
    const late = gate()
    const held = gate()
    const slow = shell({ script: late.before('echo late-done') })
    // A program is waited for, so the turn does not end before this one does.
    const code = `await Shell.execute({ script: ${JSON.stringify(held.before('echo held'))}, outside: 'host' })`
    const program = { name: 'Code', command: 'execute', arguments: { code } }
    const calls = [slow, toolsCall('call-hold-the-turn', 'execute', program)]
    const script = toolCallsByRequest(asked =>
      asked.mentions('begin') ? calls.filter(({ id }) => !asked.mentions(id)).slice(0, 1) : [],
    )
    const exitCode = await onReleaseTree(calling(slow, { script }), async tree => {
      const session = await begin(tree)
      const shells = () => toolLedger(tree.storageRoot).filter(row => row.tool === 'Shell')
      await pollUntil('both commands to run', shells, rows => rows.length === 2)
      late.open()
      await pollUntil('the outcome to be handed on', shells, rows => rows.some(row => row.released))
      held.open()
      await endedRuns(tree, session, 1)
      await toldOnce(tree, session, 'late-done')
    })
    expect(exitCode).toBe(0)
  })

  it(
    'one asked to run in the background is there at once, as a direct call is',
    LIMIT,
    async () => {
      const late = gate()
      const slow = shell({ script: late.before('echo late-done'), run_in_background: true })
      // Far longer than the test may take: only an answer that did not wait comes in time.
      const options = calling(slow, { toolsAttemptMs: 600_000 })
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await begin(tree)
        expect(await lastResult(tree, session, 1)).toContain('"reason":"background"')
        late.open()
        await toldOnce(tree, session, 'late-done')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a turn stopped while Tools waits stops the command, and its outcome opens no turn',
    LIMIT,
    async () => {
      const options = calling(shell({ script: 'sleep 90' }), { toolsAttemptMs: 120_000 })
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await begin(tree)
        await running(tree)
        const run = (await historyOf(tree, session)).findLast(entry => entry.kind === 'run.started')
        const named = ['--session', session, '--run', String(run?.payload['run'])]
        const cancelled = await tree.cli(['cancel-run', ...named, '--urgency', 'force'])
        expect(cancelled.status, cancelled.stderr).toBe(0)
        await stopped(tree)
        await toldOnce(tree, session, 'Shell execute')
        expect(await turnsOf(tree, session)).toBe(1)
      })
      expect(exitCode).toBe(0)
    },
  )

  const inProgram = (script: string) => {
    const code = `return (await Shell.execute({ script: ${JSON.stringify(script)}, outside: 'host' })).stdout.trim()`
    return toolsCall('call-background-through', 'execute', {
      name: 'Code',
      command: 'execute',
      arguments: { code },
    })
  }
  it.each([
    ['a command', (script: string) => shell({ script })],
    ['a program', inProgram],
  ] as const)(
    'a person who cuts in moves %s to the background: it goes on, and its outcome opens one more turn, once',
    LIMIT,
    async (_, made) => {
      const late = gate()
      const options = calling(made(late.before('echo late-done')), { toolsAttemptMs: 120_000 })
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await begin(tree)
        await running(tree)
        const sent = ['--session', session, '--text', 'one more thing']
        const cut = await tree.cli(['interrupt-input', ...sent])
        expect(cut.status, cut.stderr).toBe(0)
        await ledgerWhen(tree, 'Tools', 'settled', row => row.phase === 'settled')
        expect(await running(tree)).toMatchObject({ terminal: null })
        await atRest(tree, session)
        const before = await turnsOf(tree, session)
        late.open()
        await toldOnce(tree, session, 'late-done')
        expect(await turnsOf(tree, session)).toBe(before + 1)
        expect(await ledgerWhen(tree, 'Shell', 'over', row => row.released)).toMatchObject({
          terminal: 'completed',
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'one that cannot go to the background and comes to its longest time has its outcome open another turn',
    LIMIT,
    async () => {
      const shellCall = (id: string, command: string, args: object) =>
        toolsCall(id, 'execute', { name: 'Shell', command, arguments: args })
      let terminal: unknown
      const script = toolCallsByRequest(asked => {
        if (!asked.mentions('begin')) return []
        if (!asked.mentions('call-terminal'))
          return [shellCall('call-terminal', 'create_session', {})]
        terminal ??= JSON.parse(
          /terminal=(\{[^{}]*\})/u.exec(asked.answerTo('call-terminal') ?? '')?.[1] ?? 'null',
        )
        return asked.mentions('call-in-terminal')
          ? []
          : [shellCall('call-in-terminal', 'execute', { terminal, script: 'sleep 30' })]
      })
      const options = calling(shell({}), {
        script,
        toolsAttemptMs: 3_000,
        toolSettings: { Shell: { foregroundMs: 10_000 } },
      })
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await begin(tree)
        expect(await lastResult(tree, session, 1)).toContain('"state":"pending"')
        await toldOnce(tree, session, 'the longest time its tool may run in the foreground')
        expect(await turnsOf(tree, session)).toBe(2)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'it is listed with why it was made, and a stop by that name ends it without waking the agent',
    LIMIT,
    async () => {
      const exitCode = await onReleaseTree(calling(shell({ script: 'sleep 90' })), async tree => {
        const session = await begin(tree)
        await endedRuns(tree, session, 1)
        const { stdout } = await tree.cli(['calls', 'list', '--session', session])
        const id = /^(t[0-9a-f]{8}) {2}running {2}see what the shell says {2}Shell execute/mu.exec(
          stdout,
        )?.[1]
        expect(id, stdout).toBeDefined()
        const stop = await tree.cli(['calls', 'stop', '--session', session, '--call', id!])
        expect(stop.status, stop.stderr).toBe(0)
        await stopped(tree)
        await toldOnce(tree, session, 'Shell execute')
        expect(await turnsOf(tree, session)).toBe(1)
      })
      expect(exitCode).toBe(0)
    },
  )

  it('archiving the session stops it', LIMIT, async () => {
    const exitCode = await onReleaseTree(calling(shell({ script: 'sleep 90' })), async tree => {
      const session = await begin(tree)
      await endedRuns(tree, session, 1)
      const archived = await tree.cli(['archive-session', '--session', session])
      expect(archived.status, archived.stderr).toBe(0)
      expect(JSON.parse(archived.stdout)).toMatchObject({ body: { backgroundCalls: 1 } })
      await stopped(tree)
    })
    expect(exitCode).toBe(0)
  })
})

it(
  'a workflow started through Tools runs in the background, and its outcome comes back once',
  LIMIT,
  async () => {
    const graph = {
      start: 'take',
      vars: { heard: null },
      nodes: {
        take: {
          kind: 'take',
          exits: { taken: { set: { heard: "answer.inputs.map(m, m.text).join('')" }, to: 'end' } },
        },
        end: {
          kind: 'finish',
          reply: "'heard: ' + heard",
          exits: { vetoed: { to: 'end', back: 'budget' } },
        },
      },
    }
    const call = toolsCall('call-flow-through', 'execute', {
      name: 'DynamicWorkflow',
      command: 'run',
      arguments: { graph, input: 'the sums' },
    })
    const exitCode = await onReleaseTree(calling(call), async tree => {
      const session = await begin(tree)
      expect(await lastResult(tree, session, 1)).toContain('"reason":"background"')
      await toldOnce(tree, session, 'heard: the sums')
    })
    expect(exitCode).toBe(0)
  },
)
