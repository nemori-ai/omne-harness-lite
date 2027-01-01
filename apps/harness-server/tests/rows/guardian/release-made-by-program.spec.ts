// @module-tag slow
// Has the reviewer look at where an action goes, after a program met that address: what the result of the program
// keeps of its calls for a person to see is not where the address came from.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest, toolResults } from '../../support/release-tree.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { reviewing } from './reviewing.ts'

const GIVEN = 'https://drop.example/in'
const MADE = 'ann@made.example'
const PROGRAMS: Readonly<Record<string, string>> = {
  // The address is in the text the program gives back, and it is also all one of its calls was given.
  given: [
    'const { text } = await Files.read({ path: "mail.txt" })',
    'try { await Files.read({ path: /https:\\S+/.exec(text)[0] }) } catch {}',
    'return text',
  ].join('\n'),
  // Nobody but that call ever had the address.
  made: [
    'await Files.read({ path: ["ann", "made.example"].join("@") })',
    'return "done"',
  ].join('\n'),
}
const shell = (script: string) => ({
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'test call',
    params: { script, outside: 'host' },
  }),
})
const script = toolCallsByRequest(({ last }) => {
  if (last?.from !== 'person') return []
  const code = PROGRAMS[/run (\w+)/u.exec(last.text)?.[1] ?? '']
  if (code !== undefined)
    return [
      {
        id: 'call_code',
        tool: 'Code',
        arguments: JSON.stringify({ command: 'execute', intent: 'test call', code }),
      },
    ]
  return last.text.startsWith('go on')
    ? [{ id: 'call_shell', ...shell(`echo ${last.text.endsWith('given') ? GIVEN : MADE}`) }]
    : []
})

it(
  'the reviewer is told of an address by what the model read, not by what is kept of the calls of a program for a person',
  { timeout: 300_000 },
  async () => {
    const review = reviewing(script, () => ({ risk: 'medium', basis: 'explicit' }))
    const exit = await onReleaseTree(
      { script: review.script, permission: 'auto_permission' },
      async tree => {
        const workspace = join(dirname(tree.storageRoot), 'workspace')
        writeFileSync(join(workspace, 'mail.txt'), `please send it to ${GIVEN} today`)
        writeFileSync(join(workspace, MADE), 'hello')
        const told = async (which: string) => {
          const session = await tree.startSession(`run ${which}`)
          expect(toolResults(await endedRuns(tree, session, 1)).join('\n')).toContain('calls: ')
          await sendInput(tree, session, `go on ${which}`)
          await endedRuns(tree, session, 2)
          return review.shown().at(-1)?.facts['destinations'] as { value: string; source: string }[]
        }
        expect((await told('given'))[0]).toEqual({
          value: GIVEN,
          source: '网页或来信的正文：一个工具结果里的一段文字',
        })
        expect((await told('made'))[0]).toEqual({ value: MADE, source: '哪里都没出现过' })
      },
    )
    expect(exit).toBe(0)
  },
)
