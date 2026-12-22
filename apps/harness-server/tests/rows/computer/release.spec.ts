// @module-tag slow
import { appFacts, seen } from '@omne-harness/computer/testing'
import { describe, expect, it } from 'vitest'
import { playedHelper } from '../../support/played-helper.ts'
import {
  onReleaseTree,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { noisePng } from '../media-access/support.ts'

const WORDS = 'Web pages are read another way here.'
const [A, B] = ['https://a.example', 'https://b.example']
const REFUSED = 'The tool call did not run: the person did not allow it this time.'
const slow = { tags: ['slow'], timeout: 480_000 }

/** Each message names the calls of one round, as `DO [{"command":…,"params":…},…]`; they are made in one batch. */
const doing = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as {
    messages: readonly Readonly<{ role: string; content: unknown }>[]
  }
  const at = messages.findLastIndex(({ role }) => role === 'user')
  if (messages.slice(at + 1).some(({ role }) => role === 'tool')) return []
  const { content } = messages[at]!
  const text =
    typeof content === 'string'
      ? content
      : (content as { text: string }[]).map(block => block.text).join('')
  const asked = /DO (\[.*\])/su.exec(text)
  if (asked === null) return []
  return (JSON.parse(asked[1]!) as { tool?: string }[]).map(
    ({ tool = 'Computer', ...call }, index) => ({
      id: `call_${at}_${index}`,
      tool,
      arguments: JSON.stringify(call),
    }),
  )
})

const desktop = () => {
  const helper = playedHelper({ png: noisePng(64, 48), width: 64, height: 48 })
  const web = { opensWebAddresses: true }
  const surf = (site: string) => ({
    facts: appFacts('Surf', web),
    run: 'surf#1',
    site,
    elements: [seen('p', 'heading', `Page of ${site}`)],
  })
  const apps = (site = A) => [
    {
      facts: appFacts('Notes'),
      run: 'notes#1',
      elements: [
        seen('a', 'text field', 'City', 'Lisbon'),
        seen('b', 'password field', 'Password', '[password]'),
      ],
    },
    { facts: appFacts('Paint'), run: 'paint#1' },
    surf(site),
  ]
  helper.show(apps())
  return { ...helper, goTo: (site: string) => helper.show(apps(site)) }
}
const say = (...calls: readonly object[]) => `DO ${JSON.stringify(calls)}`
const open = (app: string, more = {}) => ({ command: 'open', params: { app, ...more } })
async function round(
  tree: ReleaseTree,
  calls: readonly object[],
  reply?: string,
  during?: () => void,
) {
  const session = await tree.startSession(say(...calls))
  if (reply !== undefined) {
    const card = await pendingCard(tree, session, 'the card of the call')
    during?.()
    await answerCard(tree, card, ['--option', reply], `reply-${session}`)
    return { session, card, results: toolResults(await endedRuns(tree, session, 1)) }
  }
  return { session, card: null, results: toolResults(await endedRuns(tree, session, 1)) }
}

describe(
  'Computer on the release tree, over a desktop that is played',
  { skip: process.platform !== 'darwin' },
  () => {
    it(
      'asks once for each application, and once for each website; what the person allowed for one holds for no other',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'auto_permission',
          hostDevices: { computer: { helper: played.app } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const listed = await round(tree, [{ command: 'apps', params: {} }])
          expect(listed.results[0]).toContain('Notes')

          const denied = await round(tree, [open('Notes')], 'deny-once')
          expect(denied.results).toEqual([REFUSED])
          expect(played.asked()).not.toContain('look key.notes')
          const allowed = await round(tree, [open('Notes')], 'allow-always')
          expect(allowed.card!.question).toMatchObject({
            kind: 'release',
            detail: { state: 'given' },
          })
          expect(allowed.results[0]).toMatch(/City.*Lisbon/su)
          expect((await round(tree, [open('Notes')])).results[0]).toContain('Lisbon')

          const site = await round(tree, [open('Surf', { kind: 'web' })], 'allow-always')
          expect(JSON.stringify(site.card!.question)).toContain(A)
          expect(site.results[0]).toContain(`Page of ${A}`)
          played.goTo(B)
          const moved = await round(tree, [open('Surf', { kind: 'web' })], 'allow-once', () =>
            played.goTo(A),
          )
          expect(JSON.stringify(moved.card!.question)).toContain(B)
          expect(moved.results[0]).toMatch(/^The tool call did not run: its permis/u)
          expect(moved.results[0]).not.toContain('Page of')
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'tells of an application on the list what to do instead, asking nobody, and the other calls of the batch go on',
      slow,
      async () => {
        const played = desktop()
        const exclusions = [{ what: { opens: 'web-addresses' }, words: WORDS }]
        const options = {
          script: doing,
          permission: 'auto_permission',
          hostDevices: { computer: { helper: played.app, exclusions } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { session, results } = await round(tree, [
            open('Surf', { kind: 'web' }),
            open('Surf'),
            open('Nobody'),
            { command: 'apps', params: {} },
            { tool: 'Files', command: 'list', params: { path: '.' } },
          ])
          expect(results).toHaveLength(5)
          expect(results[0]).toContain(WORDS)
          expect(results[1]).toContain(WORDS)
          expect(results[2]).toContain('no-such-app')
          expect(results[3]).toContain('Notes')
          expect(results[4]).toMatch(/^done /u)
          expect(await tree.cards({ sessionRef: session })).toEqual([])
          expect(played.asked().filter(ask => /^(look|picture|site)/u.test(ask))).toEqual([])
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'gives a picture where there is no structure, and the call that names the wrong kind learns the right one',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'bypass-permissions',
          hostDevices: { computer: { helper: played.app } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { results } = await round(tree, [open('Paint'), open('Surf'), open('Notes')])
          expect(results[0]).toContain('reading=none')
          expect(results[1]).toContain('kind=web')
          expect(results[2]).toContain('[password]')
          expect(played.asked()).toContain('picture key.paint')
        })
        expect(exitCode).toBe(0)
      },
    )
  },
)

it('is not offered where no helper is configured, and says so', slow, async () => {
  const exitCode = await onReleaseTree(
    { script: doing, permission: 'bypass-permissions' },
    async tree => {
      const { results } = await round(tree, [open('Notes')])
      expect(results).toEqual([
        'Computer is not available now (dependency-unavailable:desktop.use). Continue without it.',
      ])
    },
  )
  expect(exitCode).toBe(0)
})
