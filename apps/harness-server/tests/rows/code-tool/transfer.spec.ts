// @module-tag slow
// Starts the release tree with a Model script that runs Code in the foreground, moves the call to the
// background while its program runs, and reads what the program did after that.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  likeARealModel,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolLedgerText,
  toolResults,
  unsettledExecutions,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  AFTER_THE_RUN,
  REMINDER,
  callsOf,
  codeReference,
  runsEnded,
  soon,
  workspace,
} from './background-support.ts'

const ASKS_A_PERSON = [
  'const out = await Shell.execute({ script: "echo asked-done", outside: "host" })',
  'return { out: out.stdout.trim() }',
].join('\n')

const inForeground = (opening: string, code: string) =>
  likeARealModel(
    toolCallsByRequest(asked =>
      asked.mentions(opening) && asked.by('tool').length === 0
        ? [
            {
              id: 'call_foreground_code',
              tool: 'Code',
              arguments: JSON.stringify({ command: 'execute', intent: 'run it', code }),
            },
          ]
        : [],
    ),
    { ownReply: 0 },
  )

const backgroundCalls = async (tree: ReleaseTree, session: string) => {
  const listed = await tree.clients.session['list-background-calls']({
    tenant: tenantOf(savedTenant(tree.home)),
    session: sessionRef(session),
  })
  if (listed.outcome !== 'succeeded') throw new Error(`the list answered ${listed.outcome}`)
  return listed.body.calls
}

/** Starts the program that waits on a file, and gives the session once its first command runs in the foreground. */
async function waitingProgram(tree: ReleaseTree, opening: string) {
  const directory = workspace(tree)
  writeFileSync(join(directory, 'a.txt'), 'hello world')
  const session = await tree.startSession(opening)
  const reference = await codeReference(tree)
  await soon(
    tree,
    'the command of the program to run',
    async () => callsOf(tree, 'Shell'),
    rows => rows.length === 1,
  )
  expect(await backgroundCalls(tree, session)).toEqual([])
  return { directory, session, reference }
}

/** The call is in the background from `source`; the program then makes its next call and its outcome comes back as one reminder. */
async function goesOnInBackground(
  tree: ReleaseTree,
  at: Readonly<{ directory: string; session: string }>,
  source: 'control' | 'threshold',
) {
  const { directory, session } = at
  const moved = await soon(
    tree,
    'the call of Code to be in the background',
    () => backgroundCalls(tree, session),
    calls => calls.length === 1,
  )
  expect(moved).toMatchObject([
    { label: { tool: 'Code', command: 'execute' }, source, status: 'running' },
  ])
  const placed = await pollUntil(
    'the placeholder of the call to reach the session log',
    () => historyOf(tree, session),
    entries => toolResults(entries).join('\n').includes('background'),
  )
  expect(toolResults(placed).join('\n')).not.toContain('hello world')
  // The program makes its next call only after the Run that started it ended: no step is left to tell its host that the call moved.
  await pollUntil(
    'the Run that started the program to end',
    () => historyOf(tree, session),
    entries => runsEnded(entries) >= 1,
  )
  expect(callsOf(tree, 'Files')).toHaveLength(0)

  writeFileSync(join(directory, 'go'), '')
  const outcomes = (entries: Awaited<ReturnType<typeof historyOf>>) =>
    entries.filter(
      entry => entry.kind === REMINDER && JSON.stringify(entry.payload).includes('hello world'),
    )
  await soon(
    tree,
    'the outcome of the program to reach the session log',
    () => historyOf(tree, session),
    entries => outcomes(entries).length > 0,
  )
  expect(callsOf(tree, 'Files')).toHaveLength(1)
  await pollUntil(
    'every execution to settle',
    async () => unsettledExecutions(tree.storageRoot, session),
    count => count === 0,
  )
  expect(outcomes(await historyOf(tree, session))).toHaveLength(1)
  expect(callsOf(tree, 'Code')).toHaveLength(1)
}

it(
  'CODE-A15 a person moves a running program to the background: the Run goes on with the placeholder, the program makes its next call and its outcome comes back',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a program a person moves to the background'
    const exit = await onReleaseTree(
      {
        script: inForeground(OPENING, AFTER_THE_RUN),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        const at = await waitingProgram(tree, OPENING)
        const asked = await tree.cli([
          'calls',
          'background',
          '--session',
          at.session,
          '--call',
          at.reference,
        ])
        expect(asked.status, asked.stderr).toBe(0)
        await goesOnInBackground(tree, at, 'control')
      },
    )
    expect(exit).toBe(0)
  },
)

it(
  'CODE-A15 an urgent input moves a running program to the background: the input is answered while the program goes on',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a program an urgent input moves to the background'
    const exit = await onReleaseTree(
      {
        script: inForeground(OPENING, AFTER_THE_RUN),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        const at = await waitingProgram(tree, OPENING)
        const sent = await tree.cli([
          'interrupt-input',
          '--session',
          at.session,
          '--text',
          'and meanwhile?',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        await goesOnInBackground(tree, at, 'control')
      },
    )
    expect(exit).toBe(0)
  },
)

it(
  'CODE-A15 a program that runs past the threshold of Code goes to the background by itself',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a program that runs past the threshold'
    const exit = await onReleaseTree(
      {
        script: inForeground(OPENING, AFTER_THE_RUN),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
        toolSettings: { Code: { backgroundAfterMs: 3000 } },
      },
      async tree => {
        const directory = workspace(tree)
        writeFileSync(join(directory, 'a.txt'), 'hello world')
        const session = await tree.startSession(OPENING)
        await goesOnInBackground(tree, { directory, session }, 'threshold')
      },
    )
    expect(exit).toBe(0)
  },
)

it(
  'CODE-A16 TL-87 while a person has the card of a call of the program, the program does not go to the background: not when asked, not past the threshold; answered, it ends in the foreground',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a program that asks a person'
    const THRESHOLD_MS = 12_000
    const exit = await onReleaseTree(
      {
        script: inForeground(OPENING, ASKS_A_PERSON),
        permission: 'auto_permission',
        toolSettings: { Code: { backgroundAfterMs: THRESHOLD_MS } },
      },
      async tree => {
        const session = await tree.startSession(OPENING)
        const card = await pendingCard(tree, session, 'the call of the program')
        expect(card.question).toMatchObject({
          kind: 'release',
          target: { tool: 'Shell', command: 'execute' },
          origin: { program: true },
        })
        const reference = await codeReference(tree)
        const asked = await tree.cli([
          'calls',
          'background',
          '--session',
          session,
          '--call',
          reference,
        ])
        expect(asked.status, asked.stderr).toBe(0)
        await new Promise(resolve => setTimeout(resolve, THRESHOLD_MS + 4000))
        expect(await backgroundCalls(tree, session)).toEqual([])
        expect(runsEnded(await historyOf(tree, session))).toBe(0)
        expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toHaveLength(1)
        expect(callsOf(tree, 'Shell')).toHaveLength(0)
        expect(toolLedgerText(tree.storageRoot)).toContain('asking-below')

        await answerCard(tree, card, ['--option', 'allow-once'], 'reply-asked')
        const ended = await pollUntil(
          'the Run to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) === 1,
        )
        expect(toolResults(ended).join('\n')).toContain('asked-done')
        expect(await backgroundCalls(tree, session)).toEqual([])
        expect(callsOf(tree, 'Shell')).toHaveLength(1)
      },
    )
    expect(exit).toBe(0)
  },
)
