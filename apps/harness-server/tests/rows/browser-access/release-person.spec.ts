// @module-tag slow
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { BROWSER_HOST, browsable, browserApi, serveTestSite } from '../../support/lab-browser.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  historyOf,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { endedRuns, pendingCard } from '../authorization/release-flow-support.ts'

const TAKE = 'fill the form while I watch'
const LOCK = 'press on until I stop you'
const HELP = 'ask me for the check'
const ALONE = 'ask me while I am away'
const TOOK = 'The person took over browser tab'
const LOCKED = 'The person stopped you on browser tab'
const BACK = 'gave browser tab'

const tabIn = (text: string) => /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u.exec(text)?.[1] ?? ''
const times = (text: string, words: string) => text.split(words).length - 1

/** The agent works in one page of the site; what it does next is read off what it was told last. */
function working(site: string, last: Map<string, string>) {
  return toolCallsByRequest((asked: Asked) => {
    const round = [TAKE, LOCK, HELP, ALONE].find(words => asked.mentions(words))
    if (round === undefined) return []
    const { transcript } = asked
    last.set(round, transcript)
    const call = (id: string, command: string, params: object) =>
      asked.mentions(id)
        ? []
        : [{ id, tool: 'Browser', arguments: JSON.stringify({ command, params }) }]
    const tab = tabIn(transcript)
    if (tab === '') return call('call_open', 'open', { url: `${site}/form` })
    if (round === HELP || round === ALONE)
      return call('call_hand', 'handoff', { tab, reason: 'a check for humans' })
    const waits = Array.from({ length: 6 }, () => ({ do: 'press', key: 'Tab' }))
    const slow = { tab, steps: [...waits, { do: 'wait', text: 'never there', timeoutMs: 30_000 }] }
    const first = call('call_act', 'act', slow)
    if (first.length > 0) return first
    if (transcript.includes(BACK)) return call('call_again', 'read', { tab, what: 'text' })
    if (transcript.includes(TOOK) || transcript.includes(LOCKED))
      return call('call_read', 'read', { tab, what: 'text' })
    return []
  })
}

const only = async (tree: ReleaseTree, session: string) => {
  const listed = await pollUntil(
    'the tab of the session',
    () => browserApi(tree, 'list-tabs', { session }),
    answer => answer.body['tabs']?.length === 1,
  )
  return listed.body['tabs'][0] as Record<string, any>
}
/** The tab the agent opened, once it is pressing its keys there. A tab is called busy for a moment after each step, so one
 * that is so right after the opening may be so for the opening itself; the step that follows takes half a minute. */
async function atWork(tree: ReleaseTree, session: string, heard: () => string) {
  await pollUntil('the opening heard', heard, text => tabIn(text) !== '')
  await sleep(3_000)
  return pollUntil(
    'the agent at work in the page',
    () => only(tree, session),
    tab => tab['busy'] === true,
  )
}

describe('a person beside the agent on the release tree', () => {
  it(
    'stops it at once, tells it once, answers its card by giving the tab back, and closes a card nobody comes for',
    { tags: ['slow'], timeout: 300_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      const last = new Map<string, string>()
      try {
        const options = {
          script: working(site.origin, last),
          permission: 'bypass-permissions',
          hostBrowser: BROWSER_HOST,
          toolSettings: { Browser: { returnAfterMinutes: 1 } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const ask = (operation: string, body: Record<string, unknown>) =>
            browserApi(tree, operation, body)

          // The client writes its own state down with each session it starts, so one starts after another.
          let starting: Promise<unknown> = Promise.resolve()
          const start = (text: string): Promise<string> => {
            const started = starting.then(() => tree.startSession(text))
            starting = started.catch(() => undefined)
            return started
          }

          const taken = async () => {
            const session = await start(TAKE)
            const { tab } = await atWork(tree, session, () => last.get(TAKE) ?? '')
            const input = { tab, by: 'e2e', number: 1, inputs: [{ act: 'key', key: 'a' }] }
            expect(await ask('use-tab', input)).toMatchObject({
              outcome: 'conflict',
              body: { reason: 'not-operating' },
            })
            expect(await ask('take-tab', { tab })).toMatchObject({
              outcome: 'succeeded',
              body: { agent: 'told' },
            })
            expect(await ask('take-tab', { tab })).toMatchObject({ body: { agent: 'not-needed' } })
            expect(await ask('use-tab', input)).toMatchObject({ outcome: 'succeeded' })
            const results = toolResults(await endedRuns(tree, session, 1))
            expect(results[1]).toContain('the person stopped you here')
            expect(results.at(-1)).toMatch(
              /^Browser \w+ did not run: the person took this tab over\./u,
            )
            expect(times(last.get(TAKE) ?? '', TOOK)).toBe(1)
            expect(await ask('return-tab', { tab, did: 'done' })).toMatchObject({
              body: { agent: 'told' },
            })
            const after = toolResults(await endedRuns(tree, session, 2))
            expect(after.at(-1)).toMatch(/^done Browser read/u)
            expect(times(last.get(TAKE) ?? '', BACK)).toBe(1)
          }

          const locked = async () => {
            const session = await start(LOCK)
            const { tab } = await atWork(tree, session, () => last.get(LOCK) ?? '')
            expect(await ask('lock-tab', { tab })).toMatchObject({ body: { agent: 'told' } })
            const results = toolResults(await endedRuns(tree, session, 1))
            expect(results.at(-1)).toMatch(/^Browser \w+ did not run: the person locked this tab,/u)
            expect(times(last.get(LOCK) ?? '', LOCKED)).toBe(1)
            expect(await ask('unlock-tab', { tab })).toMatchObject({ outcome: 'succeeded' })
            expect((await only(tree, session))['hold']).toEqual({ holder: 'agent', locked: false })
          }

          const helped = async () => {
            const session = await start(HELP)
            await pendingCard(tree, session, 'the hand-off')
            const { tab, hold } = await only(tree, session)
            expect(hold).toEqual({ holder: 'person', locked: false, operating: false, why: 'card' })
            expect(await ask('take-tab', { tab })).toMatchObject({ body: { agent: 'not-needed' } })
            expect(await ask('return-tab', { tab, did: 'cannot' })).toMatchObject({
              outcome: 'succeeded',
              body: { agent: 'told' },
            })
            const results = toolResults(await endedRuns(tree, session, 1))
            expect(results.at(-1)).toMatch(/^done Browser handoff .*: the person cannot do it/u)
            expect((await only(tree, session))['hold']).toEqual({ holder: 'agent', locked: false })
          }

          const alone = async () => {
            const session = await start(ALONE)
            await pendingCard(tree, session, 'the hand-off')
            const results = await pollUntil(
              'the hand-off nobody came for',
              async () => toolResults(await historyOf(tree, session)),
              said => said.length === 2,
            )
            expect(results[1]).toContain('nobody came in the time the tenant allows')
            expect((await only(tree, session))['hold']).toEqual({ holder: 'agent', locked: false })
            expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
          }

          const ended = await Promise.allSettled([taken(), locked(), helped(), alone()])
          const failed = ended.flatMap(each => (each.status === 'rejected' ? [each.reason] : []))
          if (failed.length > 0)
            throw new AggregateError(failed, failed.map(String).join('\n---\n'))
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )
})
