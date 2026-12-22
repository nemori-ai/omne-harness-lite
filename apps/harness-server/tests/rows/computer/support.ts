import { appFacts, seen } from '@omne-harness/computer/testing'
import { playedHelper } from '../../support/played-helper.ts'
import { toolCallsByRequest, toolResults, type ReleaseTree } from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { noisePng } from '../media-access/support.ts'

export const [A, B]: readonly [string, string] = ['https://a.example', 'https://b.example']
/** What an assembly with a browser of its own keeps the agent from, and what it says of it. */
export const WEB = {
  what: { opens: 'web-addresses' },
  words: 'Web pages are read another way here.',
} as const

/** Each message names the calls of one round, as `DO [{"command":…,"params":…},…]`; they are made in one batch. */
export const doing = toolCallsByRequest(body => {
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

export const desktop = () => {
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
export const open = (app: string, more = {}) => ({ command: 'open', params: { app, ...more } })
export async function round(
  tree: ReleaseTree,
  calls: readonly object[],
  reply?: string,
  during?: () => void,
) {
  const session = await tree.startSession(say(...calls))
  const card = reply === undefined ? null : await pendingCard(tree, session, 'the card of the call')
  if (card !== null) {
    during?.()
    await answerCard(tree, card, ['--option', reply!], `reply-${session}`)
  }
  return { session, card, results: toolResults(await endedRuns(tree, session, 1)) }
}

/** Another round in the same session, where its windows are still held; every result of the session so far. */
export async function again(tree: ReleaseTree, session: string, calls: readonly object[]) {
  const sent = await tree.cli(['send-input', '--session', session, '--text', say(...calls)])
  if (sent.status !== 0) throw new Error(sent.stderr)
  return toolResults(await endedRuns(tree, session, 2))
}
