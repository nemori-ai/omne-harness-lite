// @module-tag slow
// Starts the release tree: what a call came to reaches the person who reads the history, and never the model.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { command, files, plannedModel, planner } from '../../support/planned-model.ts'
import { history, onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { registered, sessionIn } from '../../support/workspace-guidance.ts'

const TOTALS = ' Test Files  1 passed (1)\n      Tests  12 passed (12)\n'
const BRIEF = '12 条都过'

it(
  'a test run and a search end with a short result in the history, in the foreground and in the background; no model request holds it',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'brief-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    writeFileSync(join(root, 'totals.txt'), TOTALS)
    writeFileSync(join(root, 'vitest'), '#!/bin/sh\ncat totals.txt\n', { mode: 0o755 })
    const requests: string[] = []
    const shell = (params: object) =>
      command('Shell', 'execute', { script: './vitest run', ...params }, 'run the tests')
    await onReleaseTree(
      {
        script: request => {
          requests.push(request.asked.transcript)
          return plannedModel(request)
        },
        permission: 'bypass-permissions',
        extraHistoryKinds: ['intake.routed'],
      },
      async tree => {
        const session = await sessionIn(tree, await registered(tree, root))
        const behind = shell({ script: 'sleep 1; ./vitest run' })
        await planner(tree)(
          session,
          [shell({})],
          [files('find', { path: '.', pattern: 'totals.*', match: 'name' })],
          [{ ...behind, arguments: { ...behind.arguments, run_in_background: true } }],
        )
        const entries = await pollUntil(
          'the call in the background to end',
          () => history(tree.port, tree.home, session),
          read =>
            JSON.stringify(read.filter(each => each.kind === 'intake.routed')).includes(BRIEF),
        )
        const results = entries.filter(each => each.kind === 'message.tool')
        expect(results.map(each => /"brief":"([^"]*)"/u.exec(JSON.stringify(each))?.[1])).toEqual([
          BRIEF,
          'totals.txt',
          undefined,
        ])
        expect(requests.length).toBeGreaterThanOrEqual(4)
        expect(requests.at(-1)).toContain('12 passed (12)')
        for (const request of requests) expect(request).not.toContain('条都过')
      },
    )
  },
)
