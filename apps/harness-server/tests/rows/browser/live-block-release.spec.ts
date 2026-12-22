// @module-tag slow
import { describe, expect, it } from 'vitest'
import { BROWSER_HOST, browsable, serveTestSite } from '../../support/lab-browser.ts'
import { blockIn } from '../../support/reminder-blocks.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
} from '../../support/release-tree.ts'

const KEY = 'execution.browser'

describe('execution.browser on the release tree', () => {
  it(
    'tells the model the open tabs of the session and reminds it only when they change',
    { tags: ['slow'], timeout: 480_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      try {
        const bodies: string[] = []
        const script = toolCallsByRequest(body => {
          bodies.push(body)
          return bodies.length === 1
            ? [
                {
                  id: 'call-open',
                  tool: 'Browser',
                  arguments: JSON.stringify({
                    command: 'open',
                    params: { url: `${site.origin}/form` },
                  }),
                },
              ]
            : []
        })
        await onReleaseTree(
          { script, permission: 'bypass-permissions', hostBrowser: BROWSER_HOST },
          async tree => {
            const session = await tree.startSession('open the form')
            await pollUntil(
              'first run terminal',
              () => historyOf(tree, session),
              entries => entries.filter(entry => entry.kind === 'run.terminal').length >= 1,
            )
            expect(bodies).toHaveLength(2)
            expect(blockIn(bodies[0], KEY)).toEqual({ tabs: [], used: 0, limit: 20 })
            const opened = blockIn(bodies[1], KEY) as {
              tabs: readonly { tab: string; url: string; title: string; holder: string }[]
              used: number
              limit: number
            }
            expect(opened.tabs).toHaveLength(1)
            expect(opened.tabs[0]).toMatchObject({
              url: `${site.origin}/form`,
              title: 'Profile',
              holder: 'agent',
            })
            expect(opened.used).toBe(1)
            expect(opened.limit).toBe(20)
            expect(bodies[1]).toContain('Runtime context: these values changed')

            const sent = await tree.cli([
              'send-input',
              '--session',
              session,
              '--text',
              'say hello without tools',
            ])
            expect(sent.status, sent.stderr).toBe(0)
            await pollUntil(
              'second run terminal',
              () => historyOf(tree, session),
              entries => entries.filter(entry => entry.kind === 'run.terminal').length >= 2,
            )
            expect(bodies).toHaveLength(3)
            expect(blockIn(bodies[2], KEY)).toEqual(opened)
            const changes = (body: string | undefined) =>
              [...(body ?? '').matchAll(/Runtime context: these values changed/gu)].length
            expect(changes(bodies[2])).toBe(changes(bodies[1]))
          },
        )
      } finally {
        await site.close()
      }
    },
  )
})
