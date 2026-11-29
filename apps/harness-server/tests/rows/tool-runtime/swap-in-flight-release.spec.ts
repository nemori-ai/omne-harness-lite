// @module-tag slow
// Starts the release tree: the operator swaps a row of the Tool runtime while a run waits on a tool call (C504).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { askControl } from '../../../src/control-port.ts'
import { inWorkspace } from '../../self-extension/support.ts'
import { cliOk, direct, plan } from '../../support/planned-model.ts'
import { history, pollUntil } from '../../support/release-tree.ts'
import { publisher, versionDirectory } from '../../support/version-directory.ts'

/** A Shell call that marks each time it runs, then waits until the test writes the file `go`. */
const waitFor = (project: string) =>
  direct('Shell', {
    command: 'execute',
    intent: 'wait until the test lets the call end',
    params: {
      script: `echo ran >> ${join(project, 'runs.txt')}; while [ ! -f ${join(project, 'go')} ]; do sleep 0.2; done; cat ${join(project, 'go')}`,
    },
  })

const SHIPPED = (row: string) => `export const row = kit => kit.shipped('${row}')\n`

describe('发行树：一个工具调用在等时换 Tool 运行时的行（C504）', () => {
  it(
    '换 tool-host：照重跑换上，在等的调用照常收场，那一轮跑到结束，那个命令只跑了一次；另两行换不了，写明理由',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const key = publisher()
      const version = (row: string) => versionDirectory(SHIPPED(row), key)
      await inWorkspace(
        async (_ask, tree, project, session) => {
          const swap = (row: string) =>
            askControl(tree.env.stateRoot, { op: 'swap', row, directory: version(row) })
          await cliOk(tree, [
            'send-input',
            '--session',
            session,
            '--text',
            plan([waitFor(project)], []),
          ])
          await pollUntil(
            'the tool to run',
            async () => existsSync(join(project, 'runs.txt')),
            Boolean,
          )
          const answer = await swap('tool-host')
          expect(answer[0]).toMatchObject({ kind: 'impact', way: 'rerun', reruns: ['tool-host'] })
          expect(answer.at(-1)).toMatchObject({ outcome: 'swapped', row: 'tool-host' })
          for (const [row, why] of [
            ['tool-executor', 'the Tool instance host is created once per composition'],
            ['tool-runtime', 'its forwarding and program runtimes are one per composition'],
          ] as const) {
            const refused = await swap(row)
            expect(refused.at(-1), row).toMatchObject({
              outcome: 'refused',
              reason: 'needs-new-process',
            })
            expect(String(refused.at(-1)?.['detail']), row).toContain(`restart-only:${row}: ${why}`)
          }

          writeFileSync(join(project, 'go'), 'RELEASED')
          const after = await pollUntil(
            'the run to end',
            () => history(tree.port, tree.home, session),
            seen => seen.some(entry => entry.kind === 'run.terminal'),
          )
          expect(JSON.stringify(after.filter(entry => entry.kind === 'message.tool'))).toContain(
            'RELEASED',
          )
          expect(readFileSync(join(project, 'runs.txt'), 'utf8').trim().split('\n')).toEqual([
            'ran',
          ])
          const stray = ['swap-mismatch', 'supervision-exit']
          expect(tree.records.filter(r => stray.includes(r.kind))).toEqual([])
        },
        { publisherKeys: [key.publicKey], extraHistoryKinds: ['run.attempt-started'] },
      )
    },
  )
})
