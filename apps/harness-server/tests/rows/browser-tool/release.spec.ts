// @module-tag slow
import { describe, expect, it } from 'vitest'
import { parseModelScript, scriptedAnswer } from '../../../src/lab/model-gateway/script.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import {
  BROWSE,
  BROWSE_STEPS,
  BROWSER_HOST,
  browsable,
  browseScript,
  inRoundsOfOneStep,
  serveTestSite,
} from '../../support/lab-browser.ts'
import { onReleaseTree, toolCallsThenText, toolResults } from '../../support/release-tree.ts'

describe('Browser on the release tree', () => {
  it.skipIf(!browsable)(
    'does a thing of three steps on the local test site: the outline, what changed and a picture reach the model',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const site = await serveTestSite()
      try {
        const script = parseModelScript(JSON.stringify(browseScript(site.origin)))
        const options = {
          script: ((request: Parameters<GatewayScript>[0]) =>
            scriptedAnswer(script, request)) satisfies GatewayScript,
          permission: 'bypass-permissions',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { entries } = await inRoundsOfOneStep(tree, BROWSE, BROWSE_STEPS)
          const [opened, acted, read, shot] = toolResults(entries)
          expect(opened).toMatch(/^done Browser open tab=/u)
          expect(opened).toContain('outline')
          expect(acted).toContain('step 1 done')
          expect(acted).toContain('step 2 done')
          expect(read).toContain('Your profile was saved.')
          expect(shot).toMatch(/^done Browser shot/u)
          const withPictures = entries
            .filter(entry => entry.kind === 'message.tool')
            .map(entry => JSON.stringify(entry.payload).includes('"kind":"image"'))
          expect(withPictures).toEqual([false, false, false, true])
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )

  it(
    'where the host row offers no browser, Browser stays and answers that it is not available now',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const open = JSON.stringify({ command: 'open', params: { url: 'http://127.0.0.1:9/form' } })
      const options = {
        script: toolCallsThenText(() => [{ id: 'call-open', tool: 'Browser', arguments: open }]),
        permission: 'bypass-permissions',
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const { entries } = await inRoundsOfOneStep(tree, 'open a page', 1)
        expect(toolResults(entries)).toEqual([
          'Browser is not available now (dependency-unavailable:browser.use). Continue without it.',
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
