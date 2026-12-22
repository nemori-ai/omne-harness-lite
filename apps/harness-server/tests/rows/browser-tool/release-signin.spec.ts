// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { describe, expect, it } from 'vitest'
import { BROWSER_HOST, browsable, browserApi, serveTestSite } from '../../support/lab-browser.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { endedRuns, setGate } from '../authorization/release-flow-support.ts'

const SIGNIN = 'sign in to the test site'
const PASSWORD = 'hunter2-signin-fake'
const BROWSER = { kind: 'asset', category: 'tool', name: 'Browser' } as const
const tabIn = (asked: Asked) =>
  /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u.exec(asked.transcript)?.[1] ?? ''

/** The agent opens the sign-in page, signs in, and reads the page it lands on. */
const signingIn = (site: string) =>
  toolCallsByRequest(asked => {
    if (!asked.mentions(SIGNIN)) return []
    const results = asked.by('tool').length
    const call = (id: string, command: string, params: object) => [
      { id, tool: 'Browser', arguments: JSON.stringify({ command, params }) },
    ]
    if (results === 0) return call('call_open', 'open', { url: `${site}/login` })
    if (results === 1) return call('call_signin', 'signin', { tab: tabIn(asked) })
    if (results === 2) return call('call_read', 'read', { tab: tabIn(asked), what: 'text' })
    return []
  })

/** The one pending card of the session; a Run that ends first fails with what its calls answered. */
async function cardOrEnd(tree: ReleaseTree, session: string) {
  const seen = await pollUntil(
    'the sign-in card or the end of the Run',
    async () => ({
      cards: await tree.cards({ sessionRef: session, states: ['pending'] }),
      history: await historyOf(tree, session),
    }),
    ({ cards, history }) =>
      cards.length === 1 || history.some(entry => entry.kind === 'run.terminal'),
  )
  const [item] = seen.cards
  if (item === undefined)
    throw new Error(`the Run ended without a card: ${JSON.stringify(toolResults(seen.history))}`)
  return item.card
}

describe('Browser signin on the release tree', () => {
  it(
    'asks for the account on a form card once, and with it remembered a second session signs in without asking',
    { tags: ['slow'], timeout: 480_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      try {
        const options = {
          script: signingIn(site.origin),
          permission: 'auto_permission',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          await setGate(tree, BROWSER, 'network', 'auto', 'op-network')
          await setGate(tree, BROWSER, 'act', 'auto', 'op-act')
          const first = await tree.startSession(SIGNIN)
          const card = await cardOrEnd(tree, first)
          expect(card.question).toMatchObject({
            kind: 'form',
            title: `登录 ${new URL(site.origin).host}`,
            description: `agent 要登录 ${site.origin}。勾上记住，下次这个网站不再问你。`,
            fields: [
              { name: 'username', label: '用户名', secret: false, required: true },
              { name: 'password', label: '密码', secret: true, required: true },
            ],
            destination: { kind: 'browser-origin', origin: site.origin },
            remember: true,
          })
          const sent = await tree.cli(
            [
              'submit-form',
              '--request',
              card.ref.request.requestId,
              '--card',
              card.ref.cardId,
              '--revision',
              card.revision,
              '--field',
              'username=ada',
              '--secret',
              'password',
              '--remember',
              '--reply-id',
              'reply-signin',
            ],
            PASSWORD,
          )
          expect(sent.status, sent.stderr).toBe(0)
          const asked = toolResults(await endedRuns(tree, first, 1))
          expect(asked).toHaveLength(3)
          expect(asked[1]).toMatch(/^done Browser signin tab=\S+ steps=3\n/u)
          expect(asked[1]).toContain('typed what the person gave')
          expect(asked[1]).toContain(
            `remembered for ${site.origin}: the next signin there types it`,
          )
          expect(asked[2]).toContain('You are signed in.')

          const second = await tree.startSession(SIGNIN)
          const typed = toolResults(await endedRuns(tree, second, 1))
          expect(typed).toHaveLength(3)
          expect(typed[1]).toMatch(/^done Browser signin tab=\S+ steps=3\n/u)
          expect(typed[1]).toContain(`typed what was remembered for ${site.origin}`)
          expect(typed[2]).toContain('You are signed in.')
          expect(await tree.cards({ sessionRef: second })).toEqual([])
          for (const session of [first, second]) {
            const history = await tree.cli(['read-history', '--session', session])
            expect(history.stdout).not.toContain(PASSWORD)
          }
          const remembered = await browserApi(tree, 'list-remembered', {})
          expect(remembered.outcome).toBe('succeeded')
          expect(
            remembered.body['entries']
              .map((entry: { site: string; name: string }) => [entry.site, entry.name])
              .sort(),
          ).toEqual([
            [site.origin, 'password'],
            [site.origin, 'username'],
          ])
          expect(JSON.stringify(remembered)).not.toContain(PASSWORD)
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )
})
