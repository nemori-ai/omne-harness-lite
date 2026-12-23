// @module-tag slow
import { describe, expect, it } from 'vitest'
import { parseModelScript, scriptedAnswer } from '../../../src/lab/model-gateway/script.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import {
  BROWSE,
  BROWSER_HOST,
  browsable,
  browseScript,
  inOneRound,
  serveTestSite,
} from '../../support/lab-browser.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  toolResults,
} from '../../support/release-tree.ts'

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
          const { entries } = await inOneRound(tree, BROWSE)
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

  it.skipIf(!browsable)(
    'gives the tabs of an archived session back to its tenant: another session opens one again',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const site = await serveTestSite()
      try {
        const open = (id: string) => ({
          id,
          tool: 'Browser',
          arguments: JSON.stringify({ command: 'open', params: { url: `${site.origin}/form` } }),
        })
        const filling = Array.from({ length: 20 }, (_, n) => open(`call-fill-${String(n)}`))
        const options = {
          script: toolCallsThenText(asked =>
            asked.mentions('fill the tabs') ? filling : [open('call-one-more')],
          ),
          permission: 'bypass-permissions',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const filler = await inOneRound(tree, 'fill the tabs')
          expect(toolResults(filler.entries)).toHaveLength(20)
          const refused = await inOneRound(tree, 'open one more')
          expect(toolResults(refused.entries)).toEqual([
            expect.stringContaining('too many tabs or browsers are open'),
          ])
          expect(await tree.archive(filler.session)).toHaveProperty('ok')
          await pollUntil(
            'the scope of the filler to be released',
            () => tree.work(filler.session),
            read =>
              'ok' in read &&
              read.ok.tasks.every(task => task.kind !== 'scope-release') &&
              (read.ok.releasedScopes ?? []).length > 0,
          )
          const after = await inOneRound(tree, 'open one more')
          expect(toolResults(after.entries)).toEqual([
            expect.stringMatching(/^done Browser open tab=/u),
          ])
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
        const { entries } = await inOneRound(tree, 'open a page')
        expect(toolResults(entries)).toEqual([
          'Browser is not available now (dependency-unavailable:browser.use). Continue without it.',
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
