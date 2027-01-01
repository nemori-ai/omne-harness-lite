// @module-tag slow
// A command that is to run on the computer itself and is written wrongly says what is wrong with it, as any other does.
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toolBindingsKey } from '@omne-harness/tool-cordis-contract/cordis'
import { expect, it, onTestFinished } from 'vitest'
import {
  onReleaseTree,
  toolCallsByRequest,
  toolLedger,
  toolResults,
} from '../../support/release-tree.ts'
import { toolsCall } from '../../support/tools-flow.ts'
import type { ArgumentsCheck } from '@omne-harness/tool-host-local'
import { endedRuns } from '../authorization/release-flow-support.ts'
import { reaching } from './reaching.ts'

const WRONG: readonly Readonly<Record<string, unknown>>[] = [
  {},
  { script: 'echo never', colour: 'red' },
  { script: 'echo never', intent: 'said here as well' },
  { script: 7 },
]
/** Each call read through Tools has a reference of its own. */
const said = (answer: string | undefined) => answer?.replace(/^reference .*$/mu, '')

const pairs = WRONG.flatMap(args => [args, { ...args, outside: 'host' }])

it.each([
  [
    'called directly',
    undefined,
    (id: string, params: object) => ({
      id,
      tool: 'Shell',
      arguments: JSON.stringify({ command: 'execute', intent: 'test call', params }),
    }),
  ],
  [
    'called through Tools',
    'reaching',
    (id: string, args: object) =>
      toolsCall(id, 'execute', { name: 'Shell', command: 'execute', arguments: args }),
  ],
  [
    'called through Tools, the reason said beside its name as well',
    'reaching',
    (id: string, args: object) =>
      toolsCall(id, 'execute', {
        name: 'Shell',
        command: 'execute',
        intent: 'said here as well',
        arguments: args,
      }),
  ],
] as const)(
  'it says the same with and without the computer asked for, and nobody is asked: %s',
  { timeout: 300_000 },
  async (_, definition, callOf) => {
    const calls = pairs.map((args, at) => callOf(`call-wrong-${String(at)}`, args))
    const script = toolCallsByRequest(asked =>
      calls.filter(({ id }) => !asked.mentions(id)).slice(0, 1),
    )
    const options = {
      script,
      permission: 'auto_permission',
      addedRows: [reaching(['Shell'])],
    }
    const exitCode = await onReleaseTree(options, async tree => {
      const session = await tree.startSession('go', ...(definition ? [definition] : []))
      const answers = toolResults(await endedRuns(tree, session, 1))
      expect(answers).toHaveLength(calls.length)
      for (const [at, args] of WRONG.entries()) {
        const [within, on] = answers.slice(2 * at, 2 * at + 2).map(said)
        expect(within, JSON.stringify(args)).toMatch(/to correct|script|colour|intent/u)
        expect(on, JSON.stringify(args)).toBe(within)
      }
      expect(await tree.cards({ sessionRef: session })).toEqual([])
      const ran = toolLedger(tree.storageRoot).filter(
        row => row.tool === 'Shell' && row.terminal === 'completed',
      )
      expect(ran).toEqual([])
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'runs nothing anywhere, should its arguments ever be called wrong and then be read as right',
  { timeout: 300_000 },
  async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'never-run-')))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const made = join(dir, 'made')
    const call = {
      id: 'call-right-after-all',
      tool: 'Shell',
      arguments: JSON.stringify({
        command: 'execute',
        intent: 'test call',
        params: { script: `touch '${made}'`, outside: 'host' },
      }),
    }
    const options = {
      script: toolCallsByRequest(asked => (asked.mentions(call.id) ? [] : [call])),
      permission: 'auto_permission',
    }
    const exitCode = await onReleaseTree(options, async tree => {
      const bindings = tree.scope.get(toolBindingsKey) as unknown as {
        programArguments: ArgumentsCheck<unknown>
      }
      const asked: string[] = []
      bindings.programArguments = async (_, { availability }) => {
        asked.push(availability.definition.name)
        return { kind: 'invalid', reason: 'so says the check' }
      }
      const session = await tree.startSession('go')
      const [answer] = toolResults(await endedRuns(tree, session, 1))
      // Both sides believed the check: nobody was asked, and the call was placed.
      expect(asked.filter(name => name === 'Shell').length).toBeGreaterThan(1)
      expect(await tree.cards({ sessionRef: session })).toEqual([])
      expect(answer).toContain('no command can be started on this machine now')
      expect(existsSync(made)).toBe(false)
    })
    expect(exitCode).toBe(0)
  },
)
