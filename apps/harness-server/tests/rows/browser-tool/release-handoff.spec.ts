// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { describe, expect, it } from 'vitest'
import { BROWSER_HOST, browsable, browserApi, serveTestSite } from '../../support/lab-browser.ts'
import { onReleaseTree, toolCallsByRequest, toolResults } from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'

const HANDOFF = 'hand the check to the person'
// Showing the tab puts a window on the screen: only in the one run the person was told of.
const shown = process.env['OMNE_BROWSER_FLASH'] === '1'
const tabIn = (asked: Asked) =>
  /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u.exec(asked.transcript)?.[1] ?? ''

/** The agent opens the check page, hands its tab to the person, and reads the page once it is back. */
const handingOff = (site: string) =>
  toolCallsByRequest(asked => {
    if (!asked.mentions(HANDOFF)) return []
    const results = asked.by('tool').length
    const call = (id: string, command: string, params: object) => [
      { id, tool: 'Browser', arguments: JSON.stringify({ command, params }) },
    ]
    if (results === 0) return call('call_open', 'open', { url: `${site}/check` })
    if (results === 1)
      return call('call_handoff', 'handoff', { tab: tabIn(asked), reason: 'a check for humans' })
    if (results === 2) return call('call_read', 'read', { tab: tabIn(asked), what: 'text' })
    return []
  })

describe('Browser handoff on the release tree', () => {
  it(
    'gives the tab to the person on a card, and the agent goes on with the page the person gave back',
    { tags: ['slow'], timeout: 480_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      try {
        const options = {
          script: handingOff(site.origin),
          permission: 'bypass-permissions',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const session = await tree.startSession(HANDOFF)
          const card = await pendingCard(tree, session, 'the hand-off')
          const listed = await browserApi(tree, 'list-tabs', { session })
          expect(listed).toMatchObject({
            outcome: 'succeeded',
            body: {
              tabs: [
                {
                  url: `${site.origin}/check`,
                  title: 'Check',
                  holder: 'person',
                  window: 'hidden',
                  why: 'card',
                },
              ],
            },
          })
          const tab = String(listed.body['tabs'][0]['tab'])
          expect(card.question).toMatchObject({
            kind: 'question',
            title: 'a check for humans',
            detail: {
              state: 'given',
              rows: [
                { label: '页面', value: 'Check' },
                { label: '网站', value: site.origin },
              ],
              typed: { kind: 'browser-tab', value: JSON.stringify({ tab }) },
            },
            options: [
              { id: 'o1', label: '交回' },
              { id: 'o2', label: '做不了' },
            ],
          })
          if (shown)
            for (const operation of ['show-tab', 'hide-tab'])
              expect(await browserApi(tree, operation, { tab }), operation).toMatchObject({
                outcome: 'succeeded',
              })
          await answerCard(tree, card, ['--option', 'o1'], 'reply-handoff')
          const [opened = '', handed = '', read = ''] = toolResults(
            await endedRuns(tree, session, 1),
          )
          expect(opened).toContain('why: needs a person (a turnstile check for humans)')
          expect(handed.split('\n')[0]).toBe(
            `done Browser handoff tab=${tab}: the person gave the page back`,
          )
          expect(handed).toContain(`url=${site.origin}/check title="Check"`)
          expect(handed).toContain('- a person had this page; read it again before acting on it')
          expect(read).toContain('Check\nContinue')
          expect(await browserApi(tree, 'list-tabs', { session })).toMatchObject({
            body: { tabs: [{ tab, holder: 'agent' }] },
          })
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )
})
