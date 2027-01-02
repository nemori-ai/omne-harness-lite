// @module-tag slow
// A tool a workspace brings runs in the sandbox: its copy is kept where a command sees nothing else. Only on macOS.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COUNT_PY, endedCall, inWorkspace, WORDCOUNT } from '../../self-extension/support.ts'
import { tools } from '../../support/planned-model.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { openOutside, sandboxGoingOutBy } from './outside.ts'

// Says whether it can look into where the system keeps its copy: a command in the sandbox cannot.
const LOOKING_PY = `${COUNT_PY}
import pathlib
try:
    print("looked at", len(list(pathlib.Path(__file__).resolve().parents[4].iterdir())))
except OSError:
    print("nothing to look at")
`

describe('a tool a workspace brings', { skip: process.platform !== 'darwin' }, () => {
  let outside: Awaited<ReturnType<typeof openOutside>>
  beforeAll(async () => {
    outside = await openOutside()
  })
  afterAll(() => outside.close())

  it('runs where commands are kept in a sandbox', { timeout: 200_000 }, async () => {
    const options = {
      permission: 'auto_permission',
      rowConfigAt: sandboxGoingOutBy(outside.upstream),
    }
    await inWorkspace(async (ask, tree, project, session) => {
      const at = join(project, '.omne/tools/wordcount')
      mkdirSync(at, { recursive: true })
      writeFileSync(join(at, 'tool.json'), JSON.stringify(WORDCOUNT))
      writeFileSync(join(at, 'count.py'), LOOKING_PY)
      const call = { name: 'wordcount', command: null, arguments: { text: 'one two three' } }
      const called = endedCall(ask, tools('execute', call))
      const card = await pendingCard(tree, session, 'the call of the tool')
      await answerCard(tree, card, ['--option', 'allow-once'], 'reply-once')
      const said = await called
      expect(said).toMatch(/^3/mu)
      expect(said).toContain('nothing to look at')
    }, options)
  })
})
