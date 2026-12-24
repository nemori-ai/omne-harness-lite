// @module-tag slow
// The whole way from a model call to a window on this screen and back, by the native helper: runs only where somebody
// said the screen may be used, with the testbed and the trial helper built.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { historyOf, onReleaseTree } from '../../support/release-tree.ts'
import { filesUnder, storedTexts } from '../../support/stored-texts.ts'
import { again, doing, open, round } from './support.ts'

const HELPER = join(
  import.meta.dirname,
  '../../../../../packages/computer/computer-helper/dist/trial/OMNE Trial Helper.app',
)
const SECRET = 'hunter-7f3a91c2'

it(
  'reads and pictures a real window; the password in it reaches neither the model nor any file of the server',
  { skip: !MAY_USE_THE_SCREEN, tags: ['slow'], timeout: 480_000 },
  async () => {
    const stage = new Stage()
    await stage.subject({ show: 'controls', seconds: 300 })
    const sent: Asked[] = []
    const script: GatewayScript = request => {
      sent.push(request.asked)
      return doing(request)
    }
    const options = {
      script,
      permission: 'bypass-permissions',
      hostDevices: { computer: { helper: HELPER, stopped: join(stage.directory, 'stopped.json') } },
    }
    try {
      const exitCode = await onReleaseTree(options, async tree => {
        const { session, results } = await round(tree, [open(SUBJECT.name)])
        expect(results[0]).toMatch(/password field "Password" value="\[password\]"/u)
        const window = /window=(w\S+)/u.exec(results[0]!)![1]
        const at = { app: SUBJECT.name, window }
        const more = await again(tree, session, [
          { command: 'find', params: { ...at, query: 'quarterly plan' } },
          { command: 'read', params: { ...at, what: 'text' } },
          { command: 'read', params: { ...at, what: 'structure' } },
          { command: 'shot', params: at },
        ])
        expect(more[1]).toContain('matches=1')
        expect(more[2]).toMatch(/City: Lisbon[^]*Item 40/u)
        expect(more[3]).toContain('button "Submit order"')
        expect(more[4]).toMatch(/^done Computer shot .*image_pixels=/u)

        const places = {
          history: JSON.stringify(await historyOf(tree, session)),
          'tables of the server': storedTexts(tree.storageRoot).join('\n'),
          telemetry: JSON.stringify(tree.records),
          output: tree.serverOutput().join('\n'),
          files: filesUnder(tree.home, () => true)
            .map(file => readFileSync(file, 'latin1'))
            .join('\n'),
        }
        const holding = (words: string) => [
          ...Object.entries(places).flatMap(([name, text]) => (text.includes(words) ? [name] : [])),
          ...(sent.some(asked => asked.carries(words)) ? ['requests of the model'] : []),
        ]
        // The words beside the password are there, so that a search which finds nothing means something.
        expect(holding('Orange harbour')).toEqual(
          expect.arrayContaining(['history', 'requests of the model', 'tables of the server']),
        )
        expect(holding(SECRET)).toEqual([])
      })
      expect(exitCode).toBe(0)
    } finally {
      await stage.close()
    }
  },
)
