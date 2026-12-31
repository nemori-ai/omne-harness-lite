// @module-tag slow
// The person opens a book themselves and looks at it: what they are shown is what the agent is told.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { until } from '../../support/listening.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolResults, type ReleaseTree } from '../../support/release-tree.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  sendInput,
} from '../authorization/release-flow-support.ts'
import { at, toldBy } from '../session-provider/changeover-support.ts'
import { agentThat, FAST, looks, meets, NOTED, OPENS, records } from './journey.ts'

/** The page of one conversation, as the client of the person reads it. */
function pageOf(tree: ReleaseTree, session: string) {
  const { longRun } = tree.clients
  const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
  return {
    where,
    async line() {
      const read = await longRun['read-line'](where)
      if (read.outcome !== 'succeeded') throw new Error(read.outcome)
      return read.body.line
    },
    open: (operation: string) => longRun['open-line']({ ...where, operation }),
    said: () => longRun['list-said']({ ...where, before: null }),
    /** Counts how often the page is told to read again. */
    watch() {
      const controller = new AbortController()
      const heard: unknown[] = []
      const frames = longRun.observe['observe-line'](where, { signal: controller.signal })
      void (async () => {
        for (let next = await frames.next(); next.done !== true; next = await frames.next())
          heard.push(next.value)
      })().catch(() => {})
      return { heard, stop: () => controller.abort() }
    },
  }
}

it(
  'after a no to the agent the person can still open the book; the agent keeps it, the page changes with it, and both read the same',
  { timeout: 240_000 },
  async () => {
    const { requests, script } = agentThat([
      [OPENS],
      [],
      [records('call-record', { words: 'new', asks: [FAST, NOTED] })],
      [looks('call-look')],
      [
        meets('call-met', ['R1'], 'call-look'),
        records('call-later', { words: [], next: [{ ask: 'R2', says: '写完再看' }] }),
      ],
      [],
      [],
      [],
    ])
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const session = await tree.startSession('把首页弄快，要做好几天', 'general-purpose')
      const page = pageOf(tree, session)
      const card = await pendingCard(tree, session, 'the book')
      const detail = JSON.stringify(card.question)
      for (const shown of [FAST, NOTED, '不限交接次数', '开了不能关'])
        expect(detail).toContain(shown)
      expect(await page.line()).toBeNull()
      expect(await page.said()).toEqual({ outcome: 'not-found', body: {} })
      await answerCard(tree, card, ['--option', 'deny-session'], 'reply-no')
      await endedRuns(tree, session, 1)

      const watch = page.watch()
      try {
        await until(() => watch.heard.length > 0, 'the first frame', 10_000)
        expect(await page.open('op-1')).toEqual({
          outcome: 'succeeded',
          body: { handoffs: 'lifted' },
        })
        expect(await page.line()).toMatchObject({
          openedBy: 'person',
          asks: [],
          items: [{ id: 'W1', says: '把首页弄快，要做好几天' }],
        })
        expect(await page.open('op-2')).toEqual({
          outcome: 'succeeded',
          body: { handoffs: 'lifted' },
        })
        await until(() => watch.heard.length > 1, 'the frame of the opening', 10_000)

        const before = watch.heard.length
        await sendInput(tree, session, '接着做')
        const entries = await endedRuns(tree, session, 2)
        expect(toolResults(entries).join('\n')).toContain('R1 met.')
        expect(watch.heard.length).toBeGreaterThan(before)

        const line = await page.line()
        expect(line?.asks).toMatchObject([
          { id: 'R2', says: NOTED, with: 'agent', next: '写完再看' },
          { id: 'R1', says: FAST, with: 'nobody', met: { saw: '打开看过，是这样' } },
        ])
        expect(line?.items).toEqual([])
        await sendInput(tree, session, '到哪了')
        await endedRuns(tree, session, 3)
        expect(toldBy(requests.at(-1), 'long-run.asked')).toMatchObject({ asks: line?.told.asks })
        // Before anything was written down, the agent was told to do that first.
        expect(toldBy(requests[2], 'long-run.open')).toMatchObject({
          do: expect.stringContaining('not written down yet'),
        })
        expect(await page.said()).toMatchObject({
          outcome: 'succeeded',
          body: {
            said: [
              { id: 'W3', says: '到哪了' },
              { id: 'W2', says: '接着做', became: { asks: ['R1', 'R2'] } },
              { id: 'W1', says: '把首页弄快，要做好几天', opening: false },
            ],
          },
        })
      } finally {
        watch.stop()
      }
      expect(await tree.clients.session['list-session-settings'](at(tree, session))).toMatchObject({
        body: { settings: [{ own: { kind: 'set', value: { value: true } } }] },
      })
    })
  },
)

it('nobody of another tenant reads or opens it', { timeout: 120_000 }, async () => {
  const { script } = agentThat([[]])
  await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
    const session = await tree.startSession('把首页弄快', 'general-purpose')
    await endedRuns(tree, session, 1)
    const own = JSON.parse(savedTenant(tree.home)) as { account: string }
    const tenant = tenantOf(JSON.stringify({ ...own, account: `${own.account.slice(0, -4)}0000` }))
    const { longRun } = tree.clients
    const elsewhere = { tenant, session: sessionRef(session) }
    const denied = { outcome: 'denied' }
    expect(await longRun['read-line'](elsewhere)).toMatchObject(denied)
    expect(await longRun['list-said']({ ...elsewhere, before: null })).toMatchObject(denied)
    expect(await longRun['open-line']({ ...elsewhere, operation: 'op-1' })).toMatchObject(denied)
    expect(await pageOf(tree, session).line()).toBeNull()
  })
})
