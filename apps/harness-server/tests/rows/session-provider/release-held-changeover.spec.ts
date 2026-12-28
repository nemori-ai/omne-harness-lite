// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { BROWSER_HOST, browsable, browserApi, serveTestSite } from '../../support/lab-browser.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { BATON, FIRST, options, outcomesOf, PADDING, reply, settled } from './changeover-support.ts'

const tabIn = (text: string) => /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u.exec(text)?.[1] ?? ''
const terminalIn = (text: string): unknown =>
  JSON.parse(/terminal=(\{[^\n]*?\})(?: |\n|$)/u.exec(text)?.[1] ?? 'null')

/** The agent opens a page and a terminal and leaves a variable in it, fills its context until its session hands off, and
 * uses both in the next session by the references it was given in the first. */
function holding(site: string) {
  const held = { tab: '', terminal: null as unknown }
  const after: Asked[] = []
  let before = 0
  const script: GatewayScript = ({ asked }) => {
    const call = (id: string, tool: string, command: string, params: object) =>
      reply(asked, 'Next.', { id, tool, command, intent: 'keep both open', params })
    if (asked.mentions(BATON)) {
      after.push(asked)
      const at = after.length
      if (at === 1) return call('read', 'Browser', 'read', { tab: held.tab, what: 'text' })
      if (at === 2)
        return call('echo', 'Shell', 'execute', {
          terminal: held.terminal,
          script: 'echo "GOT-$KEPT"',
        })
      return reply(asked, 'Both are still open.')
    }
    before += 1
    if (before > 90) throw new Error('the long conversation did not hand off')
    if (before === 1) return call('open', 'Browser', 'open', { url: `${site}/cookie` })
    if (before === 2) {
      held.tab = tabIn(asked.answerTo('open') ?? '')
      return call('terminal', 'Shell', 'create_session', {})
    }
    if (before === 3) {
      held.terminal = terminalIn(asked.answerTo('terminal') ?? '')
      return call('keep', 'Shell', 'execute', {
        terminal: held.terminal,
        script: 'KEPT=in-this-terminal',
      })
    }
    return reply(asked, `STEP ${String(before)}: ${PADDING}`, {
      id: `step_${String(before)}`,
      tool: 'Ask',
      command: 'unknown-command',
      params: {},
    })
  }
  return { after, held, script }
}

it(
  'a tab and a terminal opened before a handoff are used after it by the same references, and the person still sees the tab (SE-68)',
  { timeout: 480_000 },
  async ({ skip }) => {
    skip(!browsable, 'the browser host is packaged on macOS only')
    const site = await serveTestSite()
    try {
      const { after, held, script } = holding(site.origin)
      await onReleaseTree({ ...options(script), hostBrowser: BROWSER_HOST }, async tree => {
        const session = await tree.startSession(FIRST)
        expect(outcomesOf(await settled(tree, session, 2))).toEqual(['handed-off', 'completed'])
        expect(held.tab).not.toBe('')
        expect(held.terminal).not.toBeNull()
        const last = after.at(-1)
        expect(last?.answerTo('read')).toMatch(/^done Browser read[^]*cookie:/u)
        expect(last?.answerTo('echo')).toContain('GOT-in-this-terminal')
        expect(await browserApi(tree, 'list-tabs', { session })).toMatchObject({
          outcome: 'succeeded',
          body: { tabs: [{ tab: held.tab, url: `${site.origin}/cookie`, session }] },
        })
      })
    } finally {
      await site.close()
    }
  },
)
