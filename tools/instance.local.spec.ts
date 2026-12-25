// @module-tag slow
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { accessProtocol } from '@omne-harness/public-contract'
import { Stage } from '@omne-harness/computer-testbed/stage'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { it } from 'vitest'
import { onReleaseTree } from '../../support/release-tree.ts'
import { again, doing, open, round } from './support.ts'

const D = process.env['LOOK_DIR']!
const root = join(import.meta.dirname, '../../../../..')
const HELPER = join(root, 'packages/computer/computer-helper/out/trial/OMNE Trial Helper.app')
it('an instance to look at', { tags: ['slow'], timeout: 5_400_000 }, async () => {
  const at = (path: string) => import(join(root, 'apps/desktop/dist', path))
  const { createForwarding } = await at('forwarding/app.js')
  const { createForwardingRules, httpServer } = await at('forwarding/rules.js')
  const { domainProtocols } = await at('shared/protocols.js')
  const { createStandalone } = await at('standalone/server.js')
  const stage = new Stage()
  // `walk`: two applications of the system. `live`: windows that count, one covered whole. `hour`: one of them for long.
  const mode = process.env['LOOK_MODE'] ?? 'walk'
  const pids = () => ['TextEdit', 'Calculator'].flatMap(name => spawnSync('pgrep', ['-x', name], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number))
  const theirs = new Set(pids())
  if (mode === 'walk' && theirs.size > 0) throw new Error('TextEdit or Calculator is open, and is somebody\'s')
  const seconds = mode === 'hour' ? 4500 : 1200
  const subject =
    mode === 'walk' ? undefined : await stage.subject({ trial: 'subject', seconds, left: 340, top: 120 })
  if (mode === 'live') {
    await stage.modern({ seconds, left: 340, top: 160 })
    await stage.person({ trial: 'person', seconds, left: 300, top: 80, width: 900, height: 800 })
  }
  const opened = {
    walk: [open('TextEdit', { file: join(D, 'note.rtf') }), open('Calculator')],
    live: [open('Testbed Modern'), open(SUBJECT.name)],
    hour: [open(SUBJECT.name)],
  }[mode]!
  try {
    await onReleaseTree(
      {
        script: doing,
        permission: 'bypass-permissions',
        hostDevices: { computer: { helper: HELPER, stopped: join(stage.directory, 'stopped.json') } },
      },
      async tree => {
        const log = (line: string) => process.stdout.write(`${line}\n`)
        const host = createStandalone({
          log,
          forwarding: createForwarding({
            log,
            rules: createForwardingRules({
              connect: httpServer(`http://127.0.0.1:${String(tree.port)}`),
              contracts: [accessProtocol, ...domainProtocols],
            }),
            readPageFile: (segments: string[]) =>
              readFile(join(root, 'apps/desktop/dist/release/page', ...segments)).then(
                content => new Uint8Array(content),
                () => undefined,
              ),
          }),
        })
        const port = await host.listen(0)
        const { session, results } = await round(tree, opened)
        const window = /window=(w\S+)/u.exec(results[0]!)?.[1]
        writeFileSync(join(D, 'state.json'), JSON.stringify({ page: `http://127.0.0.1:${port}/`, server: tree.port, home: tree.home, session, window, results, log: subject?.window.log, pid: subject?.pid, clock: Number(process.hrtime.bigint()) / 1e6 - (performance.timeOrigin + performance.now()) }))
        let done = 0
        let rounds = 1
        while (!existsSync(join(D, 'stop'))) {
          const asks = existsSync(join(D, 'do.jsonl')) ? readFileSync(join(D, 'do.jsonl'), 'utf8').split('\n').filter(Boolean) : []
          for (; done < asks.length; done += 1) {
            const { calls, wait = true } = JSON.parse(asks[done]!)
            rounds += 1
            if (wait) writeFileSync(join(D, `did-${done}.json`), JSON.stringify(await again(tree, session, calls, { rounds }).catch(String)))
            else await tree.cli(['send-input', '--session', session, '--text', `DO ${JSON.stringify(calls)}`])
          }
          await sleep(300)
        }
        await host.close()
      },
    )
  } finally {
    // Only what came with this is ended with it.
    if (mode === 'walk') for (const pid of pids()) if (!theirs.has(pid)) process.kill(pid, 'SIGTERM')
    await stage.close()
  }
})
